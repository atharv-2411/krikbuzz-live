import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import request from 'supertest';
import { WebSocket } from 'ws';
import { createApp } from '../app.js';
import { hashPassword, signAccessToken } from '../services/authService.js';
import { appendBall, ensureDemoMatch } from '../services/matchService.js';
import {
  handleBallPredictionLifecycle,
  settleOverPredictions,
} from '../services/predictionService.js';
import {
  calculateOverRuns,
  calculatePredictionPoints,
  runsToBucket,
  shouldSettleOver,
} from '../utils/predictions.js';
import { attachWebSocketServer } from '../websocket/wsServer.js';
import { createMockMatchDb } from './helpers/mockMatchDb.js';

const TEST_JWT_SECRET = 'phase6-test-jwt-secret-key-at-least-32-chars-long';

async function seedUser(db, { name, email, role = 'FAN' }) {
  const passwordHash = await hashPassword('StrongPass123!');
  const user = await db.user.create({
    data: { name, email, passwordHash, role },
  });
  const token = signAccessToken(user);
  return { user, token };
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
      resolve();
      return;
    }
    ws.once('close', () => resolve());
  });
}

function createCollector(ws) {
  const messages = [];
  const waiters = [];

  ws.on('message', (data) => {
    messages.push(JSON.parse(data.toString()));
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
          reject(new Error(`Timed out waiting for ${count} WS msgs (got ${messages.length})`));
        }, timeoutMs);
        waiters.push({
          count,
          resolve(res) {
            clearTimeout(timer);
            resolve(res);
          },
        });
      });
    },
  };
}

describe('Phase 6: Prediction Scoring Utilities', () => {
  it('maps runs to buckets and scores exact (10), adjacent (3), and incorrect (0)', () => {
    expect(runsToBucket(0)).toBe('0-5');
    expect(runsToBucket(5)).toBe('0-5');
    expect(runsToBucket(6)).toBe('6-10');
    expect(runsToBucket(10)).toBe('6-10');
    expect(runsToBucket(11)).toBe('11+');
    expect(runsToBucket(24)).toBe('11+');

    // Exact bucket: 10
    expect(calculatePredictionPoints('0-5', 3)).toBe(10);
    expect(calculatePredictionPoints('6-10', 8)).toBe(10);
    expect(calculatePredictionPoints('11+', 15)).toBe(10);

    // Adjacent bucket: 3
    expect(calculatePredictionPoints('0-5', 6)).toBe(3);
    expect(calculatePredictionPoints('6-10', 5)).toBe(3);
    expect(calculatePredictionPoints('6-10', 11)).toBe(3);
    expect(calculatePredictionPoints('11+', 10)).toBe(3);

    // Incorrect bucket: 0
    expect(calculatePredictionPoints('0-5', 11)).toBe(0);
    expect(calculatePredictionPoints('11+', 2)).toBe(0);
  });

  it('includes extras in over runs and excludes wides/no-balls from legal-ball count', () => {
    const balls = [
      { runs: 1, extras: 0, isLegal: true },
      { runs: 0, extras: 1, isLegal: false }, // wide
      { runs: 2, extras: 1, isLegal: false }, // no-ball + 2 off bat
      { runs: 0, extras: 1, isLegal: true }, // bye
      { runs: 1, extras: 0, isLegal: true },
      { runs: 0, extras: 0, isLegal: true },
      { runs: 2, extras: 0, isLegal: true },
    ];

    // 5 legal balls + 2 illegal -> NOT yet settled during LIVE play
    expect(shouldSettleOver(balls, 'LIVE')).toBe(false);
    // Partial over settles when innings ends
    expect(shouldSettleOver(balls, 'INNINGS_BREAK')).toBe(true);
    expect(shouldSettleOver(balls, 'COMPLETED')).toBe(true);
    // Total runs include all bat runs + extras: (1+0+2+0+1+0+2) + (0+1+1+1+0+0+0) = 9
    expect(calculateOverRuns(balls)).toBe(9);

    const completed = [...balls, { runs: 4, extras: 0, isLegal: true }];
    expect(shouldSettleOver(completed, 'LIVE')).toBe(true);
    expect(calculateOverRuns(completed)).toBe(13);
  });
});

describe('Phase 6: Predictions API, Locking, Settlement, Leaderboard & WS Events', () => {
  let db;
  let app;
  const savedEnv = {};

  beforeEach(async () => {
    savedEnv.JWT_SECRET = process.env.JWT_SECRET;
    savedEnv.BCRYPT_SALT_ROUNDS = process.env.BCRYPT_SALT_ROUNDS;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.BCRYPT_SALT_ROUNDS = '4';

    db = createMockMatchDb();
    await ensureDemoMatch(db, { matchId: 'demo' });
    app = createApp({ db });
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('allows an authenticated FAN to submit a valid prediction before the over starts and ignores client-supplied points', async () => {
    const fan = await seedUser(db, { name: 'Aarav', email: 'aarav@example.com' });

    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({
        innings: 1,
        over: 5,
        bucket: '6-10',
        points: 999,
      });

    expect(res.status).toBe(201);
    expect(res.body.prediction).toMatchObject({
      userId: fan.user.id,
      matchId: 'demo',
      innings: 1,
      over: 5,
      overNumber: 5,
      bucket: '6-10',
      points: null,
      status: 'pending',
    });
  });

  it('rejects unauthenticated requests (401), ADMIN users (403), and invalid buckets (400)', async () => {
    const fan = await seedUser(db, { name: 'Fan', email: 'fan@example.com' });
    const admin = await seedUser(db, { name: 'Admin', email: 'admin@example.com', role: 'ADMIN' });

    const unauth = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(unauth.status).toBe(401);

    const adminRes = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(adminRes.status).toBe(403);

    const badBucket = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '16-20' });
    expect(badBucket.status).toBe(400);

    const badOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 25, bucket: '0-5' });
    expect(badOver.status).toBe(400);

    const missingMatch = await request(app)
      .post('/api/matches/unknown-match/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(missingMatch.status).toBe(404);
  });

  it('rejects duplicate prediction for the same user, match, innings, and over with 409', async () => {
    const fan = await seedUser(db, { name: 'Dup Fan', email: 'dup@example.com' });

    const first = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 3, bucket: '0-5' });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 3, bucket: '11+' });
    expect(second.status).toBe(409);
  });

  it('locks predictions with 409 once the first delivery (even a wide) of the over is persisted', async () => {
    const fan = await seedUser(db, { name: 'Late Fan', email: 'late@example.com' });

    await appendBall(
      'demo',
      {
        innings: 1,
        overNumber: 2,
        ballNumber: 0,
        batsman: 'A. Sharma',
        bowler: 'M. Starc',
        runs: 0,
        extras: 1,
        extraType: 'WIDE',
        isLegal: false,
      },
      db
    );

    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/locked/i);
  });

  it('settles after 6 legal deliveries (including extras), prevents duplicate settlement, and ranks leaderboard deterministically', async () => {
    const fanA = await seedUser(db, { name: 'Zara', email: 'zara@example.com' });
    const fanB = await seedUser(db, { name: 'Amit', email: 'amit@example.com' });
    const fanC = await seedUser(db, { name: 'Neha', email: 'neha@example.com' });
    const fanD = await seedUser(db, { name: 'Riya', email: 'riya@example.com' });

    // Before settlement, leaderboard MUST be empty.
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' }); // exact -> 10
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanB.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' }); // exact -> 10 (alphabetically before Zara!)
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanC.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' }); // adjacent -> 3
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanD.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' }); // adjacent -> 3

    // FanA submits a pending future prediction too (counts in submitted, NOT in points!)
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });

    const emptyBoard = await request(app).get('/api/matches/demo/leaderboard');
    expect(emptyBoard.status).toBe(200);
    expect(emptyBoard.body.leaderboard).toEqual([]);

    // 5 legal balls + 1 wide + 1 no-ball = 7 deliveries, 7 runs total (NOT settled yet)
    const deliveries = [
      { runs: 1, extras: 0, extraType: 'NONE', isLegal: true, ballNumber: 1 },
      { runs: 0, extras: 1, extraType: 'WIDE', isLegal: false, ballNumber: 1 },
      { runs: 1, extras: 1, extraType: 'NO_BALL', isLegal: false, ballNumber: 1 },
      { runs: 1, extras: 0, extraType: 'NONE', isLegal: true, ballNumber: 2 },
      { runs: 0, extras: 1, extraType: 'BYE', isLegal: true, ballNumber: 3 },
      { runs: 1, extras: 0, extraType: 'NONE', isLegal: true, ballNumber: 4 },
      { runs: 0, extras: 0, extraType: 'NONE', isLegal: true, ballNumber: 5 },
    ];

    for (const d of deliveries) {
      const persisted = await appendBall(
        'demo',
        { innings: 1, overNumber: 1, batsman: 'A. Sharma', bowler: 'M. Starc', ...d },
        db
      );
      await handleBallPredictionLifecycle(persisted, { db });
    }

    // Still only 5 legal balls -> no settlement yet!
    const stillEmpty = await request(app).get('/api/matches/demo/leaderboard');
    expect(stillEmpty.body.leaderboard).toEqual([]);

    // 6th legal delivery adds 2 runs -> total 9 runs => bucket "6-10"
    const sixth = await appendBall(
      'demo',
      {
        innings: 1,
        overNumber: 1,
        ballNumber: 6,
        batsman: 'A. Sharma',
        bowler: 'M. Starc',
        runs: 2,
        extras: 0,
        extraType: 'NONE',
        isLegal: true,
      },
      db
    );
    const events = await handleBallPredictionLifecycle(sixth, { db });
    expect(events.map((e) => e.type)).toEqual([
      'prediction_settled',
      'leaderboard_updated',
    ]);
    expect(events[0].actualRuns).toBe(9);
    expect(events[0].actualBucket).toBe('6-10');

    // Calling settlement again MUST NOT double-award points.
    const repeat = await settleOverPredictions('demo', 1, 1, db);
    expect(repeat.settled).toBe(false);
    expect(repeat.results).toEqual([]);

    const boardRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(boardRes.status).toBe(200);
    expect(boardRes.body.leaderboard).toEqual([
      {
        rank: 1,
        userId: fanB.user.id,
        name: 'Amit',
        totalPoints: 10,
        predictionsSubmitted: 1,
        correctPredictions: 1,
      },
      {
        rank: 2,
        userId: fanA.user.id,
        name: 'Zara',
        totalPoints: 10,
        predictionsSubmitted: 2,
        correctPredictions: 1,
      },
      {
        rank: 3,
        userId: fanC.user.id,
        name: 'Neha',
        totalPoints: 3,
        predictionsSubmitted: 1,
        correctPredictions: 0,
      },
      {
        rank: 4,
        userId: fanD.user.id,
        name: 'Riya',
        totalPoints: 3,
        predictionsSubmitted: 1,
        correctPredictions: 0,
      },
    ]);

    // Ensure no private user data leaked.
    for (const row of boardRes.body.leaderboard) {
      expect(row.passwordHash).toBeUndefined();
      expect(row.email).toBeUndefined();
      expect(row.role).toBeUndefined();
    }
  });

  it('settles partial overs when an innings ends early (INNINGS_BREAK)', async () => {
    const fan = await seedUser(db, { name: 'Partial Fan', email: 'partial@example.com' });

    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 4, bucket: '0-5' });

    // Only 2 legal balls in over 4, innings ends due to 10th wicket -> INNINGS_BREAK
    const b1 = await appendBall(
      'demo',
      {
        innings: 1,
        overNumber: 4,
        ballNumber: 1,
        batsman: 'A. Sharma',
        bowler: 'M. Starc',
        runs: 2,
        isLegal: true,
      },
      db
    );
    await handleBallPredictionLifecycle(b1, { db });

    const b2 = await appendBall(
      'demo',
      {
        innings: 1,
        overNumber: 4,
        ballNumber: 2,
        batsman: 'A. Sharma',
        bowler: 'M. Starc',
        runs: 0,
        wickets: 1,
        wicketType: 'BOWLED',
        isLegal: true,
        matchUpdate: { status: 'INNINGS_BREAK' },
      },
      db
    );
    const events = await handleBallPredictionLifecycle(b2, { db });
    expect(events[0].type).toBe('prediction_settled');
    expect(events[0].actualRuns).toBe(2);
    expect(events[0].actualBucket).toBe('0-5');
    expect(events[0].results[0].points).toBe(10);
  });

  it('broadcasts prediction_locked, prediction_settled, and leaderboard_updated over native /ws without breaking ball events', async () => {
    const fan = await seedUser(db, { name: 'WS Fan', email: 'wsfan@example.com' });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });

    const server = http.createServer(app);
    const wsHub = attachWebSocketServer(server, { db, heartbeatIntervalMs: 60000 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    const demoClient = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    const collector = createCollector(demoClient);
    await waitForOpen(demoClient);

    // Give replay handoff a tick so client enters live mode.
    await new Promise((r) => setTimeout(r, 30));

    // Deliver 6 balls of 2 runs (total 12 -> bucket "11+").
    for (let ballNum = 1; ballNum <= 6; ballNum += 1) {
      const persisted = await appendBall(
        'demo',
        {
          innings: 1,
          overNumber: 1,
          ballNumber: ballNum,
          batsman: 'A. Sharma',
          bowler: 'M. Starc',
          runs: 2,
          isLegal: true,
        },
        db
      );
      wsHub.broadcastBall(persisted.ball);
      await handleBallPredictionLifecycle(persisted, { db, wsHub });
    }

    // Expect: 6 ball events + 1 prediction_locked + 1 prediction_settled + 1 leaderboard_updated = 9
    const msgs = await collector.waitForCount(9);
    const types = msgs.map((m) => m.type);

    expect(types.filter((t) => t === 'ball')).toHaveLength(6);
    expect(types).toContain('prediction_locked');
    expect(types).toContain('prediction_settled');
    expect(types).toContain('leaderboard_updated');

    const ballSeqs = msgs.filter((m) => m.type === 'ball').map((m) => m.seq);
    expect(ballSeqs).toEqual([1, 2, 3, 4, 5, 6]);

    const settled = msgs.find((m) => m.type === 'prediction_settled');
    expect(settled.actualBucket).toBe('11+');
    expect(settled.results[0].points).toBe(10);

    const lb = msgs.find((m) => m.type === 'leaderboard_updated');
    expect(lb.leaderboard[0].totalPoints).toBe(10);

    demoClient.close();
    await waitForClose(demoClient);
    await wsHub.close();
    await new Promise((resolve) => server.close(resolve));
  });
});
