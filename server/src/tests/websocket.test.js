import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import { WebSocket } from 'ws';
import { createApp } from '../app.js';
import { appendBall, ensureDemoMatch } from '../services/matchService.js';
import { attachWebSocketServer, WS_CLOSE_CODES } from '../websocket/wsServer.js';
import { createMockMatchDb } from './helpers/mockMatchDb.js';

function startTestServer(db, wsOptions = {}) {
  const app = createApp({ db });
  const server = http.createServer(app);
  const wsHub = attachWebSocketServer(server, {
    db,
    heartbeatIntervalMs: 60000,
    ...wsOptions,
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        wsHub,
        url: `ws://127.0.0.1:${port}/ws`,
        async shutdown() {
          await wsHub.close();
          await new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}

function waitForOpen(ws) {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForClose(ws) {
  return new Promise((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) {
      resolve({ code: null, reason: '' });
      return;
    }
    ws.once('close', (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });
}

function createMessageCollector(ws) {
  const messages = [];
  const waiters = [];

  ws.on('message', (data) => {
    const parsed = JSON.parse(data.toString());
    messages.push(parsed);
    while (waiters.length > 0 && messages.length >= waiters[0].count) {
      const waiter = waiters.shift();
      waiter.resolve(messages.slice(0, waiter.count));
    }
  });

  return {
    messages,
    waitForCount(count, timeoutMs = 2000) {
      if (messages.length >= count) {
        return Promise.resolve(messages.slice(0, count));
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `Timed out waiting for ${count} messages (received ${messages.length})`
            )
          );
        }, timeoutMs);
        waiters.push({
          count,
          resolve: (res) => {
            clearTimeout(timer);
            resolve(res);
          },
        });
      });
    },
  };
}

function makeBallRecord(matchId, seq, runs = 1) {
  return {
    id: `${matchId}-ball-${seq}`,
    matchId,
    seq,
    innings: 1,
    overNumber: Math.floor((seq - 1) / 6) + 1,
    ballNumber: ((seq - 1) % 6) + 1,
    batsman: 'A. Sharma',
    bowler: 'M. Starc',
    runs,
    extras: 0,
    extraType: 'NONE',
    wickets: 0,
    wicketType: null,
    dismissedBatsman: null,
    isLegal: true,
    commentary: null,
    createdAt: new Date(),
  };
}

async function waitForSubscribers(wsHub, matchId, expectedCount, timeoutMs = 2000) {
  const started = Date.now();
  while (wsHub.getSubscriberCount(matchId) !== expectedCount) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(
        `Timed out waiting for ${expectedCount} subscribers (got ${wsHub.getSubscriberCount(matchId)})`
      );
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('Phase 5: Native WebSocket Server & Sequence Replay', () => {
  let db;
  let ctx;

  beforeEach(async () => {
    db = createMockMatchDb();
    await ensureDemoMatch(db, { matchId: 'demo' });
  });

  afterEach(async () => {
    if (ctx) {
      await ctx.shutdown();
      ctx = null;
    }
  });

  it('connects successfully with valid matchId and since parameter', async () => {
    ctx = await startTestServer(db);
    const ws = new WebSocket(`${ctx.url}?matchId=demo&since=0`);
    await waitForOpen(ws);
    await waitForSubscribers(ctx.wsHub, 'demo', 1);

    expect(ctx.wsHub.getSubscriberCount('demo')).toBe(1);
    ws.close();
    await waitForClose(ws);
    await waitForSubscribers(ctx.wsHub, 'demo', 0);
  });

  it('rejects missing or invalid matchId with close code 1008', async () => {
    ctx = await startTestServer(db);

    const missing = new WebSocket(`${ctx.url}?since=0`);
    const missingClose = await waitForClose(missing);
    expect(missingClose.code).toBe(WS_CLOSE_CODES.POLICY_VIOLATION);

    const invalid = new WebSocket(`${ctx.url}?matchId=bad!id&since=0`);
    const invalidClose = await waitForClose(invalid);
    expect(invalidClose.code).toBe(WS_CLOSE_CODES.POLICY_VIOLATION);
  });

  it('rejects invalid since parameter with close code 1008', async () => {
    ctx = await startTestServer(db);

    const negative = new WebSocket(`${ctx.url}?matchId=demo&since=-5`);
    expect((await waitForClose(negative)).code).toBe(WS_CLOSE_CODES.POLICY_VIOLATION);

    const alpha = new WebSocket(`${ctx.url}?matchId=demo&since=abc`);
    expect((await waitForClose(alpha)).code).toBe(WS_CLOSE_CODES.POLICY_VIOLATION);
  });

  it('rejects unknown match with close code 4404', async () => {
    ctx = await startTestServer(db);

    const ws = new WebSocket(`${ctx.url}?matchId=does-not-exist&since=0`);
    const closed = await waitForClose(ws);
    expect(closed.code).toBe(WS_CLOSE_CODES.MATCH_NOT_FOUND);
    expect(ctx.wsHub.getSubscriberCount()).toBe(0);
  });

  it('broadcasts persisted live ball events with exact structure to multiple clients subscribed to that match', async () => {
    await ensureDemoMatch(db, { matchId: 'other-match', title: 'Other Match' });
    ctx = await startTestServer(db);

    const clientA = new WebSocket(`${ctx.url}?matchId=demo&since=0`);
    const clientB = new WebSocket(`${ctx.url}?matchId=demo&since=0`);
    const clientOther = new WebSocket(`${ctx.url}?matchId=other-match&since=0`);

    const colA = createMessageCollector(clientA);
    const colB = createMessageCollector(clientB);
    const colOther = createMessageCollector(clientOther);

    await Promise.all([
      waitForOpen(clientA),
      waitForOpen(clientB),
      waitForOpen(clientOther),
    ]);
    await waitForSubscribers(ctx.wsHub, 'demo', 2);
    await waitForSubscribers(ctx.wsHub, 'other-match', 1);

    const { ball } = await appendBall(
      'demo',
      {
        innings: 1,
        overNumber: 1,
        ballNumber: 1,
        batsman: 'A. Sharma',
        bowler: 'M. Starc',
        runs: 4,
        extras: 0,
        isLegal: true,
      },
      db
    );
    ctx.wsHub.broadcastBall(ball);

    const [msgsA, msgsB] = await Promise.all([
      colA.waitForCount(1),
      colB.waitForCount(1),
    ]);

    for (const msg of [msgsA[0], msgsB[0]]) {
      expect(msg.type).toBe('ball');
      expect(msg.seq).toBe(1);
      expect(msg.ball).toMatchObject({
        matchId: 'demo',
        seq: 1,
        innings: 1,
        overNumber: 1,
        ballNumber: 1,
        batsman: 'A. Sharma',
        bowler: 'M. Starc',
        runs: 4,
        extras: 0,
        isLegal: true,
      });
    }

    await new Promise((r) => setTimeout(r, 50));
    expect(colOther.messages).toHaveLength(0);

    clientA.close();
    clientB.close();
    clientOther.close();
    await Promise.all([
      waitForClose(clientA),
      waitForClose(clientB),
      waitForClose(clientOther),
    ]);
  });

  it('replays every persisted ball with seq > 55 in ascending order with zero duplicates', async () => {
    for (let seq = 1; seq <= 60; seq += 1) {
      db._balls.push(makeBallRecord('demo', seq, seq % 4));
    }

    ctx = await startTestServer(db, { replayBatchSize: 2 });
    const ws = new WebSocket(`${ctx.url}?matchId=demo&since=55`);
    const collector = createMessageCollector(ws);
    await waitForOpen(ws);

    const replayed = await collector.waitForCount(5);
    expect(replayed.map((m) => m.seq)).toEqual([56, 57, 58, 59, 60]);
    expect(replayed.every((m) => m.type === 'ball' && m.ball.matchId === 'demo')).toBe(true);

    // Emit duplicate seq 60 and brand new seq 61 -> client must only receive 61
    ctx.wsHub.broadcastBall(makeBallRecord('demo', 60));
    ctx.wsHub.broadcastBall(makeBallRecord('demo', 61));

    const all = await collector.waitForCount(6);
    expect(all.map((m) => m.seq)).toEqual([56, 57, 58, 59, 60, 61]);

    ws.close();
    await waitForClose(ws);
  });

  it('handles race-safe replay/live handoff without missing, reordering, or duplicating balls', async () => {
    for (let seq = 1; seq <= 57; seq += 1) {
      db._balls.push(makeBallRecord('demo', seq));
    }

    let releaseReplay;
    const replayGate = new Promise((resolve) => {
      releaseReplay = resolve;
    });
    let replayStartedResolve;
    const replayStarted = new Promise((resolve) => {
      replayStartedResolve = resolve;
    });

    ctx = await startTestServer(db, {
      replayBatchSize: 10,
      async fetchReplayBatch(matchId, sinceSeq, limit) {
        if (sinceSeq === 55) {
          replayStartedResolve();
          await replayGate;
        }
        return db.ball.findMany({
          where: { matchId, seq: { gt: sinceSeq } },
          orderBy: { seq: 'asc' },
          take: limit,
        });
      },
    });

    const ws = new WebSocket(`${ctx.url}?matchId=demo&since=55`);
    const collector = createMessageCollector(ws);
    await waitForOpen(ws);
    await replayStarted;

    // While DB replay is paused, persist & broadcast overlapping ball 57 and new balls 58 & 59.
    const b57 = makeBallRecord('demo', 57);
    const b58 = makeBallRecord('demo', 58);
    const b59 = makeBallRecord('demo', 59);
    db._balls.push(b58, b59);

    ctx.wsHub.broadcastBall(b57);
    ctx.wsHub.broadcastBall(b58);
    ctx.wsHub.broadcastBall(b59);

    // No live ball may arrive before replay finishes.
    expect(collector.messages).toHaveLength(0);

    // Release DB replay now.
    releaseReplay();

    const received = await collector.waitForCount(4);
    expect(received.map((m) => m.seq)).toEqual([56, 57, 58, 59]);

    // Confirm no duplicates trailed behind.
    await new Promise((r) => setTimeout(r, 50));
    expect(collector.messages.map((m) => m.seq)).toEqual([56, 57, 58, 59]);

    ws.close();
    await waitForClose(ws);
  });

  it('cleans up disconnected clients and prevents further deliveries', async () => {
    ctx = await startTestServer(db);
    const ws = new WebSocket(`${ctx.url}?matchId=demo&since=0`);
    const collector = createMessageCollector(ws);
    await waitForOpen(ws);
    await waitForSubscribers(ctx.wsHub, 'demo', 1);

    ws.close();
    await waitForClose(ws);
    await waitForSubscribers(ctx.wsHub, 'demo', 0);

    ctx.wsHub.broadcastBall(makeBallRecord('demo', 1));
    await new Promise((r) => setTimeout(r, 40));
    expect(collector.messages).toHaveLength(0);
    expect(ctx.wsHub.getSubscriberCount('demo')).toBe(0);
  });

  it('handles malformed incoming client messages safely', async () => {
    ctx = await startTestServer(db);
    const ws = new WebSocket(`${ctx.url}?matchId=demo&since=0`);
    const collector = createMessageCollector(ws);
    await waitForOpen(ws);

    ws.send('not-valid-json{{{');
    const [errMsg] = await collector.waitForCount(1);
    expect(errMsg).toEqual({
      type: 'error',
      error: 'Invalid JSON message',
    });

    ws.close();
    await waitForClose(ws);
  });

  it('disconnects slow clients whose replay buffer overflows', async () => {
    let releaseReplay;
    const replayGate = new Promise((resolve) => {
      releaseReplay = resolve;
    });
    let replayStartedResolve;
    const replayStarted = new Promise((resolve) => {
      replayStartedResolve = resolve;
    });

    ctx = await startTestServer(db, {
      maxReplayBufferSize: 2,
      async fetchReplayBatch() {
        replayStartedResolve();
        await replayGate;
        return [];
      },
    });

    const ws = new WebSocket(`${ctx.url}?matchId=demo&since=0`);
    const closePromise = waitForClose(ws);
    await waitForOpen(ws);
    await replayStarted;

    // Push 3 live balls while client is stuck replaying with buffer cap 2.
    ctx.wsHub.broadcastBall(makeBallRecord('demo', 1));
    ctx.wsHub.broadcastBall(makeBallRecord('demo', 2));
    ctx.wsHub.broadcastBall(makeBallRecord('demo', 3));

    const closed = await closePromise;
    expect(closed.code).toBe(WS_CLOSE_CODES.TRY_AGAIN_LATER);
    expect(ctx.wsHub.getSubscriberCount('demo')).toBe(0);

    releaseReplay();
  });
});
