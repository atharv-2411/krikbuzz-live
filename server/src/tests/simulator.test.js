import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildNextDelivery,
  MatchSimulator,
  pickDeliveryOutcome,
  startDemoSimulator,
  stopDemoSimulator,
} from '../simulator/matchSimulator.js';
import { ensureDemoMatch } from '../services/matchService.js';
import { createMockMatchDb } from './helpers/mockMatchDb.js';

describe('Phase 4: Always-Live Demo Simulator', () => {
  let db;

  beforeEach(() => {
    db = createMockMatchDb();
  });

  afterEach(async () => {
    await stopDemoSimulator();
    vi.useRealTimers();
  });

  it('maps controlled rolls to realistic cricket outcomes', () => {
    expect(pickDeliveryOutcome(0.1)).toMatchObject({ runs: 0, extras: 0, isLegal: true, wickets: 0 });
    expect(pickDeliveryOutcome(0.4)).toMatchObject({ runs: 1, extras: 0, isLegal: true });
    expect(pickDeliveryOutcome(0.6)).toMatchObject({ runs: 2, extras: 0, isLegal: true });
    expect(pickDeliveryOutcome(0.75)).toMatchObject({ runs: 4, extras: 0, isLegal: true });
    expect(pickDeliveryOutcome(0.85)).toMatchObject({ runs: 6, extras: 0, isLegal: true });
    expect(pickDeliveryOutcome(0.91)).toMatchObject({ extras: 1, extraType: 'WIDE', isLegal: false });
    expect(pickDeliveryOutcome(0.935, 0.9)).toMatchObject({ runs: 4, extras: 1, extraType: 'NO_BALL', isLegal: false });
    expect(pickDeliveryOutcome(0.955, 0.2)).toMatchObject({ extras: 1, extraType: 'LEG_BYE', isLegal: true });
    expect(pickDeliveryOutcome(0.98, 0.0)).toMatchObject({ wickets: 1, wicketType: 'BOWLED', isLegal: true });
  });

  it('does not advance legal ball count on illegal deliveries and completes overs after 6 legal balls', () => {
    const match = { id: 'demo', status: 'LIVE', currentInnings: 1 };
    const fiveLegalBalls = Array.from({ length: 5 }, (_, i) => ({
      seq: i + 1,
      innings: 1,
      runs: 1,
      extras: 0,
      extraType: 'NONE',
      wickets: 0,
      wicketType: null,
      isLegal: true,
    }));

    const wideDelivery = buildNextDelivery(
      match,
      fiveLegalBalls,
      0,
      { runs: 0, extras: 1, extraType: 'WIDE', wickets: 0, wicketType: null, isLegal: false },
      { maxOvers: 2 }
    );
    expect(wideDelivery.overNumber).toBe(1);
    expect(wideDelivery.ballNumber).toBe(5);
    expect(wideDelivery.isLegal).toBe(false);

    const sixthLegal = buildNextDelivery(
      match,
      fiveLegalBalls,
      0,
      { runs: 4, extras: 0, extraType: 'NONE', wickets: 0, wicketType: null, isLegal: true },
      { maxOvers: 2 }
    );
    expect(sixthLegal.overNumber).toBe(1);
    expect(sixthLegal.ballNumber).toBe(6);

    const sixLegalBalls = [...fiveLegalBalls, { ...sixthLegal, seq: 6 }];
    const nextOverFirstBall = buildNextDelivery(
      match,
      sixLegalBalls,
      0,
      { runs: 1, extras: 0, extraType: 'NONE', wickets: 0, wicketType: null, isLegal: true },
      { maxOvers: 2 }
    );
    expect(nextOverFirstBall.overNumber).toBe(2);
    expect(nextOverFirstBall.ballNumber).toBe(1);
  });

  it('progresses cleanly through innings break and match completion without deleting historical balls', async () => {
    await ensureDemoMatch(db, { matchId: 'demo' });
    // Roll sequence: every ball is a 4 (0.75), secondary 0.
    const sim = new MatchSimulator({
      db,
      matchId: 'demo',
      maxOvers: 1, // 6 legal balls per innings for concise test
      intervalMs: 2500,
      rng: () => 0.75,
    });

    // Innings 1: 6 legal balls -> sets INNINGS_BREAK
    for (let i = 0; i < 6; i += 1) {
      await sim.tick();
    }
    let match = await db.match.findUnique({ where: { id: 'demo' } });
    expect(match.status).toBe('INNINGS_BREAK');
    expect(db._balls.length).toBe(6);

    // Next tick transitions to innings 2 LIVE without deleting balls
    const breakTransition = await sim.tick();
    expect(breakTransition.transitioned).toBe(true);
    expect(breakTransition.match.currentInnings).toBe(2);
    expect(breakTransition.match.status).toBe('LIVE');
    expect(db._balls.length).toBe(6);

    // Innings 2: 6 balls of 4 (24 runs vs target 25) -> completes on 6th ball
    for (let i = 0; i < 6; i += 1) {
      await sim.tick();
    }
    match = await db.match.findUnique({ where: { id: 'demo' } });
    expect(match.status).toBe('COMPLETED');
    expect(db._balls.length).toBe(12);

    // Next tick starts a fresh innings cycle (innings 3) while keeping ALL 12 prior balls
    const nextCycle = await sim.tick();
    expect(nextCycle.transitioned).toBe(true);
    expect(nextCycle.match.currentInnings).toBe(3);
    expect(nextCycle.match.status).toBe('LIVE');
    expect(db._balls.length).toBe(12);

    // First ball of new cycle gets monotonic seq 13
    const freshBall = await sim.tick();
    expect(freshBall.ball.seq).toBe(13);
    expect(freshBall.ball.innings).toBe(3);
    expect(freshBall.ball.overNumber).toBe(1);
    expect(freshBall.ball.ballNumber).toBe(1);
  });

  it('produces at least one delivery every 3 seconds and stops cleanly', async () => {
    vi.useFakeTimers();
    await ensureDemoMatch(db, { matchId: 'demo' });

    const sim = new MatchSimulator({
      db,
      matchId: 'demo',
      intervalMs: 2500,
      rng: () => 0.4,
    });

    expect(sim.start()).toBe(true);
    // Starting again must not create a duplicate loop.
    expect(sim.start()).toBe(false);

    await vi.advanceTimersByTimeAsync(9000);
    expect(db._balls.length).toBeGreaterThanOrEqual(3);
    expect(db._balls.map((b) => b.seq)).toEqual(
      Array.from({ length: db._balls.length }, (_, i) => i + 1)
    );

    const countBeforeStop = db._balls.length;
    await sim.stop();
    await vi.advanceTimersByTimeAsync(10000);
    expect(db._balls.length).toBe(countBeforeStop);
  });

  it('prevents duplicate process-wide demo simulator instances', async () => {
    vi.useFakeTimers();
    const first = startDemoSimulator({
      db,
      matchId: 'demo',
      intervalMs: 2500,
      rng: () => 0.4,
    });
    const second = startDemoSimulator({
      db,
      matchId: 'demo',
      intervalMs: 1000,
      rng: () => 0.4,
    });

    expect(second).toBe(first);
    expect(first.isRunning()).toBe(true);
    await stopDemoSimulator();
    expect(first.isRunning()).toBe(false);
  });
});
