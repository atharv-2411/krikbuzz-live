import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { appendBall, ensureDemoMatch } from '../services/matchService.js';
import { createMockMatchDb } from './helpers/mockMatchDb.js';

describe('Phase 4: Matches & Persistent Balls API', () => {
  let db;
  let app;

  beforeEach(() => {
    db = createMockMatchDb();
    app = createApp({ db });
  });

  it('creates the demo match once without duplicates and preserves existing state on restart', async () => {
    const first = await ensureDemoMatch(db, { matchId: 'demo' });
    expect(first.id).toBe('demo');
    expect(first.status).toBe('LIVE');

    await appendBall('demo', {
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      batsman: 'A. Sharma',
      bowler: 'M. Starc',
      runs: 4,
      extras: 0,
      isLegal: true,
    }, db);

    await db.match.update({ where: { id: 'demo' }, data: { currentInnings: 2 } });

    const second = await ensureDemoMatch(db, { matchId: 'demo' });
    expect(second.id).toBe('demo');
    expect(second.currentInnings).toBe(2);
    expect(db._matches.size).toBe(1);
    expect(db._balls.length).toBe(1);
  });

  it('persists balls with strictly increasing unique sequence numbers even under concurrent writes', async () => {
    await ensureDemoMatch(db, { matchId: 'demo' });

    const results = await Promise.all([
      appendBall('demo', { innings: 1, overNumber: 1, ballNumber: 1, batsman: 'A', bowler: 'B', runs: 1, isLegal: true }, db),
      appendBall('demo', { innings: 1, overNumber: 1, ballNumber: 2, batsman: 'A', bowler: 'B', runs: 4, isLegal: true }, db),
      appendBall('demo', { innings: 1, overNumber: 1, ballNumber: 3, batsman: 'A', bowler: 'B', runs: 0, extras: 1, extraType: 'WIDE', isLegal: false }, db),
      appendBall('demo', { innings: 1, overNumber: 1, ballNumber: 3, batsman: 'A', bowler: 'B', runs: 6, isLegal: true }, db),
    ]);

    const seqs = results.map((r) => r.ball.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4]);
  });

  it('GET /api/matches returns the demo match with derived scoreboard', async () => {
    await ensureDemoMatch(db, { matchId: 'demo' });
    await appendBall('demo', {
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      batsman: 'A. Sharma',
      bowler: 'M. Starc',
      runs: 6,
      extras: 0,
      isLegal: true,
    }, db);

    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0].id).toBe('demo');
    expect(res.body.matches[0].scoreboard.totalRuns).toBe(6);
    expect(res.body.matches[0].scoreboard.overs).toBe('0.1');
    expect(res.body.matches[0].scoreboard.lastSeq).toBe(1);
  });

  it('GET /api/matches/:id/balls?since=<seq> returns only newer balls sorted ascending', async () => {
    await ensureDemoMatch(db, { matchId: 'demo' });
    for (const runs of [0, 1, 4, 6]) {
      await appendBall('demo', {
        innings: 1,
        overNumber: 1,
        ballNumber: 1,
        batsman: 'A. Sharma',
        bowler: 'M. Starc',
        runs,
        isLegal: true,
      }, db);
    }

    const allRes = await request(app).get('/api/matches/demo/balls');
    expect(allRes.status).toBe(200);
    expect(allRes.body.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4]);

    const sinceRes = await request(app).get('/api/matches/demo/balls?since=2');
    expect(sinceRes.status).toBe(200);
    expect(sinceRes.body.balls.map((b) => b.seq)).toEqual([3, 4]);

    const emptyRes = await request(app).get('/api/matches/demo/balls?since=4');
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual({ balls: [] });
  });

  it('validates match ID and since query parameter and returns 404 for unknown match', async () => {
    await ensureDemoMatch(db, { matchId: 'demo' });

    const badSinceNegative = await request(app).get('/api/matches/demo/balls?since=-1');
    expect(badSinceNegative.status).toBe(400);

    const badSinceText = await request(app).get('/api/matches/demo/balls?since=abc');
    expect(badSinceText.status).toBe(400);

    const badSinceFloat = await request(app).get('/api/matches/demo/balls?since=1.5');
    expect(badSinceFloat.status).toBe(400);

    const badMatchId = await request(app).get('/api/matches/bad!id/balls');
    expect(badMatchId.status).toBe(400);

    const missingMatch = await request(app).get('/api/matches/unknown-match/balls?since=0');
    expect(missingMatch.status).toBe(404);
    expect(missingMatch.body).toEqual({ error: 'Match not found' });
  });

  it('GET /api/matches/:id and /scoreboard return derived scoreboard or 404', async () => {
    await ensureDemoMatch(db, { matchId: 'demo' });
    await appendBall('demo', {
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      batsman: 'A. Sharma',
      bowler: 'M. Starc',
      runs: 4,
      extras: 1,
      extraType: 'NO_BALL',
      isLegal: false,
    }, db);
    await appendBall('demo', {
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      batsman: 'A. Sharma',
      bowler: 'M. Starc',
      runs: 0,
      wickets: 1,
      wicketType: 'BOWLED',
      isLegal: true,
    }, db);

    const boardRes = await request(app).get('/api/matches/demo/scoreboard');
    expect(boardRes.status).toBe(200);
    expect(boardRes.body.scoreboard.totalRuns).toBe(5);
    expect(boardRes.body.scoreboard.extras).toBe(1);
    expect(boardRes.body.scoreboard.wickets).toBe(1);
    expect(boardRes.body.scoreboard.legalBalls).toBe(1);
    expect(boardRes.body.scoreboard.overs).toBe('0.1');

    const matchRes = await request(app).get('/api/matches/demo');
    expect(matchRes.status).toBe(200);
    expect(matchRes.body.match.id).toBe('demo');
    expect(matchRes.body.match.scoreboard.totalRuns).toBe(5);

    const missingRes = await request(app).get('/api/matches/nope/scoreboard');
    expect(missingRes.status).toBe(404);
  });

  it('preserves Phase 2 health endpoint exact response', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
