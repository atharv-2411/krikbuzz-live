import { describe, it, expect } from 'vitest';
import {
  calculateInningsScoreboard,
  calculateMatchScoreboard,
  calculateRunRate,
  formatOvers,
} from '../utils/scoreboard.js';

function makeBall(overrides) {
  return {
    seq: 1,
    innings: 1,
    overNumber: 1,
    ballNumber: 1,
    batsman: 'A. Sharma',
    bowler: 'M. Starc',
    runs: 0,
    extras: 0,
    extraType: 'NONE',
    wickets: 0,
    wicketType: null,
    isLegal: true,
    ...overrides,
  };
}

describe('scoreboard calculations', () => {
  it('formats legal ball counts as cricket overs', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(14)).toBe('2.2');
  });

  it('calculates run rate safely including zero legal balls', () => {
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(12, 6)).toBe(12);
    expect(calculateRunRate(10, 8)).toBe(7.5);
    expect(calculateRunRate(10, 7)).toBe(8.57);
  });

  it('counts bat runs plus all extra types accurately without advancing legal balls for wides/no-balls', () => {
    const balls = [
      makeBall({ seq: 1, runs: 4, isLegal: true }),
      makeBall({ seq: 2, runs: 0, extras: 1, extraType: 'WIDE', isLegal: false }),
      makeBall({ seq: 3, runs: 2, extras: 1, extraType: 'NO_BALL', isLegal: false }),
      makeBall({ seq: 4, runs: 0, extras: 1, extraType: 'BYE', isLegal: true }),
      makeBall({ seq: 5, runs: 0, extras: 2, extraType: 'LEG_BYE', isLegal: true }),
      makeBall({ seq: 6, runs: 0, extras: 5, extraType: 'PENALTY', isLegal: true }),
      makeBall({ seq: 7, runs: 6, isLegal: true }),
      makeBall({ seq: 8, runs: 1, isLegal: true }),
    ];

    const score = calculateInningsScoreboard(balls, 1);

    expect(score.batRuns).toBe(13);
    expect(score.extras).toBe(10);
    expect(score.extrasBreakdown).toEqual({
      wide: 1,
      noBall: 1,
      bye: 1,
      legBye: 2,
      penalty: 5,
    });
    expect(score.totalRuns).toBe(23);
    expect(score.legalBalls).toBe(6);
    expect(score.totalDeliveries).toBe(8);
    expect(score.overs).toBe('1.0');
    expect(score.runRate).toBe(23);
  });

  it('separates team wickets from bowler wickets (run-out is not a bowler wicket)', () => {
    const balls = [
      makeBall({ seq: 1, wickets: 1, wicketType: 'BOWLED' }),
      makeBall({ seq: 2, wickets: 1, wicketType: 'CAUGHT' }),
      makeBall({ seq: 3, wickets: 1, wicketType: 'RUN_OUT' }),
    ];

    const score = calculateInningsScoreboard(balls, 1);
    expect(score.wickets).toBe(3);
    expect(score.bowlerWickets).toBe(2);
  });

  it('computes target and required run rate in the second innings', () => {
    const match = {
      id: 'demo',
      title: 'Demo',
      status: 'LIVE',
      currentInnings: 2,
    };
    const balls = [
      makeBall({ seq: 1, innings: 1, runs: 6 }),
      makeBall({ seq: 2, innings: 1, runs: 4 }),
      makeBall({ seq: 3, innings: 2, runs: 4 }),
      makeBall({ seq: 4, innings: 2, runs: 1 }),
    ];

    const board = calculateMatchScoreboard(match, balls, { maxOvers: 1 });
    expect(board.target).toBe(11);
    expect(board.totalRuns).toBe(5);
    expect(board.requiredRuns).toBe(6);
    expect(board.legalBalls).toBe(2);
    expect(board.overs).toBe('0.2');
    // 6 runs needed from 4 remaining balls => (6 * 6) / 4 = 9.0
    expect(board.requiredRunRate).toBe(9);
  });

  it('isolates the active innings cycle without losing historical innings data', () => {
    const match = {
      id: 'demo',
      title: 'Demo',
      status: 'LIVE',
      currentInnings: 3,
    };
    const balls = [
      makeBall({ seq: 1, innings: 1, runs: 6 }),
      makeBall({ seq: 2, innings: 2, runs: 4 }),
      makeBall({ seq: 3, innings: 3, runs: 2 }),
    ];

    const board = calculateMatchScoreboard(match, balls);
    expect(board.cycleStartInnings).toBe(3);
    expect(board.totalRuns).toBe(2);
    expect(board.legalBalls).toBe(1);
    expect(board.overs).toBe('0.1');
    expect(board.target).toBeNull();
    expect(board.lastSeq).toBe(3);
  });
});
