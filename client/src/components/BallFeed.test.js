import { describe, it, expect } from 'vitest';
import { mergeBall, formatOutcome, outcomeStyle } from './BallFeed.jsx';

function makeBall(overrides = {}) {
  return {
    seq: 1,
    innings: 1,
    overNumber: 1,
    ballNumber: 1,
    batsman: 'V. Kohli',
    bowler: 'M. Starc',
    runs: 0,
    extras: 0,
    extraType: 'NONE',
    wickets: 0,
    wicketType: null,
    dismissedBatsman: null,
    isLegal: true,
    commentary: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// mergeBall
// ---------------------------------------------------------------------------

describe('mergeBall', () => {
  it('appends a new ball to an empty list', () => {
    const result = mergeBall([], makeBall({ seq: 1 }));
    expect(result).toHaveLength(1);
    expect(result[0].seq).toBe(1);
  });

  it('appends a new ball with a unique seq', () => {
    const existing = [makeBall({ seq: 1 }), makeBall({ seq: 2 })];
    const result = mergeBall(existing, makeBall({ seq: 3 }));
    expect(result).toHaveLength(3);
    expect(result[2].seq).toBe(3);
  });

  it('deduplicates a ball with an existing seq', () => {
    const existing = [makeBall({ seq: 1 }), makeBall({ seq: 2 })];
    const result = mergeBall(existing, makeBall({ seq: 1 }));
    expect(result).toHaveLength(2);
  });

  it('patches commentary when a refresh brings it in for an existing ball', () => {
    const existing = [makeBall({ seq: 1, commentary: null })];
    const withCommentary = makeBall({ seq: 1, commentary: 'Great shot!' });
    const result = mergeBall(existing, withCommentary);
    expect(result).toHaveLength(1);
    expect(result[0].commentary).toBe('Great shot!');
  });

  it('does not overwrite existing commentary with null', () => {
    const existing = [makeBall({ seq: 1, commentary: 'Already set.' })];
    const withNull = makeBall({ seq: 1, commentary: null });
    const result = mergeBall(existing, withNull);
    expect(result[0].commentary).toBe('Already set.');
  });

  it('keeps list sorted ascending by seq', () => {
    const existing = [makeBall({ seq: 1 }), makeBall({ seq: 3 })];
    const result = mergeBall(existing, makeBall({ seq: 2 }));
    expect(result.map((b) => b.seq)).toEqual([1, 2, 3]);
  });

  it('caps the list at 12 entries, keeping the most recent', () => {
    const existing = Array.from({ length: 12 }, (_, i) => makeBall({ seq: i + 1 }));
    const result = mergeBall(existing, makeBall({ seq: 13 }));
    expect(result).toHaveLength(12);
    expect(result[0].seq).toBe(2);
    expect(result[11].seq).toBe(13);
  });

  it('does not mutate the original array', () => {
    const existing = [makeBall({ seq: 1 })];
    const copy = [...existing];
    mergeBall(existing, makeBall({ seq: 2 }));
    expect(existing).toEqual(copy);
  });
});

// ---------------------------------------------------------------------------
// formatOutcome
// ---------------------------------------------------------------------------

describe('formatOutcome', () => {
  it('returns "W" for a wicket', () => {
    expect(formatOutcome(makeBall({ wickets: 1, wicketType: 'BOWLED' }))).toBe('W');
  });

  it('returns "6" for a six', () => {
    expect(formatOutcome(makeBall({ runs: 6 }))).toBe('6');
  });

  it('returns "4" for a boundary', () => {
    expect(formatOutcome(makeBall({ runs: 4 }))).toBe('4');
  });

  it('returns "0" for a dot ball', () => {
    expect(formatOutcome(makeBall({ runs: 0 }))).toBe('0');
  });

  it('returns "1" for a single', () => {
    expect(formatOutcome(makeBall({ runs: 1 }))).toBe('1');
  });

  it('returns "Wd" for a wide', () => {
    expect(formatOutcome(makeBall({ runs: 0, extras: 1, extraType: 'WIDE', isLegal: false }))).toBe('Wd');
  });

  it('returns "Nb" for a no-ball with no bat runs', () => {
    expect(formatOutcome(makeBall({ runs: 0, extras: 1, extraType: 'NO_BALL', isLegal: false }))).toBe('Nb');
  });

  it('returns "Ex" for a bye/leg-bye', () => {
    expect(formatOutcome(makeBall({ runs: 0, extras: 1, extraType: 'BYE' }))).toBe('Ex');
  });

  it('returns the run count for a no-ball with bat runs (boundary label takes priority)', () => {
    // runs=4 on a no-ball → formatOutcome returns '4' (boundary label)
    expect(formatOutcome(makeBall({ runs: 4, extras: 1, extraType: 'NO_BALL', isLegal: false }))).toBe('4');
  });

  it('returns total for a no-ball with non-boundary bat runs', () => {
    // runs=2, extras=1 → total=3, no special label
    expect(formatOutcome(makeBall({ runs: 2, extras: 1, extraType: 'NO_BALL', isLegal: false }))).toBe('3');
  });
});

// ---------------------------------------------------------------------------
// outcomeStyle
// ---------------------------------------------------------------------------

describe('outcomeStyle', () => {
  it('returns rose classes for a wicket', () => {
    expect(outcomeStyle(makeBall({ wickets: 1 }))).toContain('rose');
  });

  it('returns violet classes for a six', () => {
    expect(outcomeStyle(makeBall({ runs: 6 }))).toContain('violet');
  });

  it('returns emerald classes for a four', () => {
    expect(outcomeStyle(makeBall({ runs: 4 }))).toContain('emerald');
  });

  it('returns amber classes for extras', () => {
    expect(outcomeStyle(makeBall({ runs: 0, extras: 1, extraType: 'WIDE' }))).toContain('amber');
  });

  it('returns slate classes for a dot ball', () => {
    expect(outcomeStyle(makeBall({ runs: 0 }))).toContain('slate');
  });

  it('returns slate classes for a single', () => {
    expect(outcomeStyle(makeBall({ runs: 1 }))).toContain('slate');
  });
});
