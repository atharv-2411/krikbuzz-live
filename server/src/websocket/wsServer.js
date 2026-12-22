import { WebSocket, WebSocketServer } from 'ws';
import { prisma } from '../config/db.js';
import { getBallsBatch } from '../services/matchService.js';
import { matchIdSchema, sinceQuerySchema } from '../utils/validation.js';

export const WS_PATH = '/ws';
export const WS_CLOSE_CODES = {
  POLICY_VIOLATION: 1008,
  GOING_AWAY: 1001,
  TRY_AGAIN_LATER: 1013,
  MATCH_NOT_FOUND: 4404,
};

const DEFAULT_REPLAY_BATCH_SIZE = 100;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30000;
const DEFAULT_MAX_REPLAY_BUFFER_SIZE = 500;
const DEFAULT_MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MB
const DEFAULT_MAX_PAYLOAD_BYTES = 16 * 1024; // 16 KB
const MAX_GAP_CATCHUP_PASSES = 3;

export function formatBallEvent(ball) {
  return {
    type: 'ball',
    seq: ball.seq,
    ball: {
      id: ball.id,
      matchId: ball.matchId,
      seq: ball.seq,
      innings: ball.innings,
      overNumber: ball.overNumber,
      ballNumber: ball.ballNumber,
      batsman: ball.batsman,
      bowler: ball.bowler,
      runs: ball.runs,
      extras: ball.extras,
      extraType: ball.extraType,
      wickets: ball.wickets,
      wicketType: ball.wicketType ?? null,
      dismissedBatsman: ball.dismissedBatsman ?? null,
      isLegal: ball.isLegal,
      commentary: ball.commentary ?? null,
      createdAt: ball.createdAt,
    },
  };
}

function safeClose(ws, code, reason) {
  if (
    ws.readyState === WebSocket.OPEN ||
    ws.readyState === WebSocket.CONNECTING
  ) {
    try {
      ws.close(code, reason);
    } catch {
      ws.terminate();
    }
  }
}

function yieldEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Attaches a native `ws` WebSocket server on `/ws` to an existing Node HTTP server.
 * Supports race-safe paginated `since` replay, deduplication, heartbeats, backpressure
 * protection, and extensible event broadcasting for future phases.
 */
export function attachWebSocketServer(httpServer, options = {}) {
  const db = options.db ?? prisma;
  const replayBatchSize = options.replayBatchSize ?? DEFAULT_REPLAY_BATCH_SIZE;
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const maxReplayBufferSize =
    options.maxReplayBufferSize ?? DEFAULT_MAX_REPLAY_BUFFER_SIZE;
  const maxBufferedBytes = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
  const maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
  const fetchReplayBatch =
    options.fetchReplayBatch ??
    ((matchId, sinceSeq, limit) => getBallsBatch(matchId, sinceSeq, limit, db));

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes,
  });

  // Map<matchId, Set<clientContext>>
  const matchSubscribers = new Map();
  let shuttingDown = false;

  function addSubscriber(matchId, client) {
    let group = matchSubscribers.get(matchId);
    if (!group) {
      group = new Set();
      matchSubscribers.set(matchId, group);
    }
    group.add(client);
  }

  function removeSubscriber(client) {
    if (client.state === 'closed') return;
    client.state = 'closed';
    client.liveBuffer = [];

    const group = matchSubscribers.get(client.matchId);
    if (group) {
      group.delete(client);
      if (group.size === 0) {
        matchSubscribers.delete(client.matchId);
      }
    }
  }

  function sendJson(client, payload) {
    const { ws } = client;
    if (client.state === 'closed' || ws.readyState !== WebSocket.OPEN) {
      return false;
    }

    if (ws.bufferedAmount > maxBufferedBytes) {
      safeClose(ws, WS_CLOSE_CODES.TRY_AGAIN_LATER, 'Slow client disconnected');
      removeSubscriber(client);
      return false;
    }

    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      ws.terminate();
      removeSubscriber(client);
      return false;
    }
  }

  function deliverBallToClient(client, event) {
    if (client.state === 'closed' || client.ws.readyState !== WebSocket.OPEN) {
      removeSubscriber(client);
      return;
    }

    if (client.state === 'replaying') {
      if (client.liveBuffer.length >= maxReplayBufferSize) {
        safeClose(
          client.ws,
          WS_CLOSE_CODES.TRY_AGAIN_LATER,
          'Replay buffer overflow'
        );
        removeSubscriber(client);
        return;
      }
      client.liveBuffer.push(event);
      return;
    }

    if (event.seq <= client.lastSentSeq) {
      return;
    }

    if (sendJson(client, event)) {
      client.lastSentSeq = event.seq;
    }
  }

  async function runReplayAndHandoff(client, initialSince) {
    let cursor = initialSince;

    try {
      // Phase A: paginated replay from PostgreSQL while live broadcasts buffer.
      while (
        client.state === 'replaying' &&
        client.ws.readyState === WebSocket.OPEN
      ) {
        const batch = await fetchReplayBatch(
          client.matchId,
          cursor,
          replayBatchSize
        );

        if (
          client.state !== 'replaying' ||
          client.ws.readyState !== WebSocket.OPEN
        ) {
          return;
        }

        if (batch.length === 0) {
          break;
        }

        for (const ball of batch) {
          if (ball.seq > client.lastSentSeq) {
            const sent = sendJson(client, formatBallEvent(ball));
            if (!sent) return;
            client.lastSentSeq = ball.seq;
          }
          if (ball.seq > cursor) {
            cursor = ball.seq;
          }
        }

        if (batch.length < replayBatchSize) {
          break;
        }

        await yieldEventLoop();
      }

      // Phase B: catch up if buffered live events jumped ahead of DB snapshot.
      let gapPass = 0;
      while (
        gapPass < MAX_GAP_CATCHUP_PASSES &&
        client.state === 'replaying' &&
        client.ws.readyState === WebSocket.OPEN &&
        client.liveBuffer.length > 0
      ) {
        client.liveBuffer.sort((a, b) => a.seq - b.seq);
        const minBufferedSeq = client.liveBuffer[0].seq;
        if (minBufferedSeq <= client.lastSentSeq + 1) {
          break;
        }

        gapPass += 1;
        const missingBatch = await fetchReplayBatch(
          client.matchId,
          client.lastSentSeq,
          replayBatchSize
        );

        if (
          client.state !== 'replaying' ||
          client.ws.readyState !== WebSocket.OPEN
        ) {
          return;
        }

        if (missingBatch.length === 0) {
          break;
        }

        for (const ball of missingBatch) {
          if (ball.seq > client.lastSentSeq) {
            const sent = sendJson(client, formatBallEvent(ball));
            if (!sent) return;
            client.lastSentSeq = ball.seq;
          }
        }
      }

      // Phase C: atomic synchronous flush & switch to normal live delivery.
      if (
        client.state !== 'replaying' ||
        client.ws.readyState !== WebSocket.OPEN
      ) {
        return;
      }

      if (client.liveBuffer.length > 0) {
        const pending = client.liveBuffer.sort((a, b) => a.seq - b.seq);
        client.liveBuffer = [];

        for (const event of pending) {
          if (event.seq > client.lastSentSeq) {
            const sent = sendJson(client, event);
            if (!sent) return;
            client.lastSentSeq = event.seq;
          }
        }
      }

      client.state = 'live';
    } catch {
      safeClose(client.ws, 1011, 'Replay failed');
      removeSubscriber(client);
    }
  }

  function handleUpgrade(req, socket, head) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }

    if (url.pathname !== WS_PATH) {
      socket.destroy();
      return;
    }

    if (shuttingDown) {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, url);
    });
  }

  wss.on('connection', async (ws, _req, url) => {
    const rawMatchId = url.searchParams.get('matchId');
    const parsedMatchId = matchIdSchema.safeParse(rawMatchId);
    if (!parsedMatchId.success) {
      safeClose(ws, WS_CLOSE_CODES.POLICY_VIOLATION, 'Invalid matchId');
      return;
    }

    const rawSince = url.searchParams.get('since') ?? undefined;
    const parsedSince = sinceQuerySchema.safeParse(rawSince);
    if (!parsedSince.success) {
      safeClose(ws, WS_CLOSE_CODES.POLICY_VIOLATION, 'Invalid since parameter');
      return;
    }

    const matchId = parsedMatchId.data;
    const since = parsedSince.data;

    let match;
    try {
      match = await db.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
    } catch {
      safeClose(ws, 1011, 'Database error');
      return;
    }

    if (!match) {
      safeClose(ws, WS_CLOSE_CODES.MATCH_NOT_FOUND, 'Match not found');
      return;
    }

    if (shuttingDown || ws.readyState !== WebSocket.OPEN) {
      safeClose(ws, WS_CLOSE_CODES.GOING_AWAY, 'Server shutting down');
      return;
    }

    const client = {
      ws,
      matchId,
      state: 'replaying',
      lastSentSeq: since,
      liveBuffer: [],
      isAlive: true,
    };

    // Register BEFORE replay queries so no live event persisted during replay is missed.
    addSubscriber(matchId, client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        JSON.parse(data.toString());
        sendJson(client, {
          type: 'error',
          error: 'Unsupported message type',
        });
      } catch {
        sendJson(client, {
          type: 'error',
          error: 'Invalid JSON message',
        });
      }
    });

    ws.on('close', () => {
      removeSubscriber(client);
    });

    ws.on('error', () => {
      removeSubscriber(client);
    });

    await runReplayAndHandoff(client, since);
  });

  const heartbeatTimer = setInterval(() => {
    for (const group of matchSubscribers.values()) {
      for (const client of [...group]) {
        if (!client.isAlive) {
          client.ws.terminate();
          removeSubscriber(client);
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          try {
            client.ws.ping();
          } catch {
            client.ws.terminate();
            removeSubscriber(client);
          }
        }
      }
    }
  }, heartbeatIntervalMs);

  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }

  httpServer.on('upgrade', handleUpgrade);

  function broadcastBall(ball) {
    if (!ball || !ball.matchId || typeof ball.seq !== 'number') return;
    const group = matchSubscribers.get(ball.matchId);
    if (!group || group.size === 0) return;

    const event = formatBallEvent(ball);
    for (const client of [...group]) {
      deliverBallToClient(client, event);
    }
  }

  /**
   * Extensible event fan-out for future phases (e.g. commentary, chat, wicket).
   * Non-ball events are delivered only to clients already caught up in live mode.
   */
  function broadcastEvent(matchId, event) {
    if (!matchId || !event || typeof event.type !== 'string') return;
    const group = matchSubscribers.get(matchId);
    if (!group || group.size === 0) return;

    for (const client of [...group]) {
      if (client.state === 'live') {
        sendJson(client, event);
      }
    }
  }

  function getSubscriberCount(matchId) {
    if (matchId) {
      return matchSubscribers.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const group of matchSubscribers.values()) {
      total += group.size;
    }
    return total;
  }

  async function close() {
    if (shuttingDown) return;
    shuttingDown = true;

    clearInterval(heartbeatTimer);
    httpServer.off('upgrade', handleUpgrade);

    for (const group of [...matchSubscribers.values()]) {
      for (const client of [...group]) {
        safeClose(client.ws, WS_CLOSE_CODES.GOING_AWAY, 'Server shutting down');
        removeSubscriber(client);
      }
    }
    matchSubscribers.clear();

    await new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }

  return {
    wss,
    broadcastBall,
    broadcastEvent,
    getSubscriberCount,
    close,
  };
}
