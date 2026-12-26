import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  buildDeliveryDescription,
  generateCommentary,
  generateCommentaryText,
} from '../services/commentaryService.js';
import { createMockMatchDb } from './helpers/mockMatchDb.js';
import { ensureDemoMatch } from '../services/matchService.js';
import { appendBall } from '../services/matchService.js';

// ---------------------------------------------------------------------------
// Shared ball fixture factory
// ---------------------------------------------------------------------------
function makeBall(overrides = {}) {
  return {
    id: 'ball-1',
    matchId: 'demo',
    seq: 1,
    innings: 1,
    overNumber: 3,
    ballNumber: 4,
    batsman: 'V. Kohli',
    bowler: 'M. Starc',
    runs: 4,
    extras: 0,
    extraType: 'NONE',
    wickets: 0,
    wicketType: null,
    dismissedBatsman: null,
    isLegal: true,
    commentary: null,
    createdAt: new Date(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. buildDeliveryDescription — pure function, no mocks needed
// ---------------------------------------------------------------------------

describe('Phase 8: buildDeliveryDescription', () => {
  it('describes a boundary (4 runs, no extras)', () => {
    const desc = buildDeliveryDescription(makeBall({ runs: 4 }));
    expect(desc).toContain('Over 3.4');
    expect(desc).toContain('V. Kohli');
    expect(desc).toContain('M. Starc');
    expect(desc).toContain('4 run(s) off the bat');
  });

  it('describes a six', () => {
    const desc = buildDeliveryDescription(makeBall({ runs: 6 }));
    expect(desc).toContain('6 run(s) off the bat');
  });

  it('describes a dot ball', () => {
    const desc = buildDeliveryDescription(makeBall({ runs: 0 }));
    expect(desc).toContain('0 run(s) off the bat');
  });

  it('describes a wicket with type and dismissed batsman', () => {
    const desc = buildDeliveryDescription(
      makeBall({ runs: 0, wickets: 1, wicketType: 'BOWLED', dismissedBatsman: 'V. Kohli' })
    );
    expect(desc).toContain('WICKET');
    expect(desc).toContain('BOWLED');
    expect(desc).toContain('V. Kohli dismissed');
  });

  it('describes a wicket without dismissed batsman', () => {
    const desc = buildDeliveryDescription(
      makeBall({ runs: 0, wickets: 1, wicketType: 'RUN_OUT', dismissedBatsman: null })
    );
    expect(desc).toContain('WICKET');
    expect(desc).toContain('RUN_OUT');
  });

  it('describes a wide (extras only, no bat runs)', () => {
    const desc = buildDeliveryDescription(
      makeBall({ runs: 0, extras: 1, extraType: 'WIDE', isLegal: false })
    );
    expect(desc).toContain('WIDE');
    expect(desc).toContain('1 extra(s)');
  });

  it('describes a no-ball with bat runs', () => {
    const desc = buildDeliveryDescription(
      makeBall({ runs: 4, extras: 1, extraType: 'NO_BALL', isLegal: false })
    );
    expect(desc).toContain('4 run(s) off the bat');
    expect(desc).toContain('+1 NO_BALL');
  });

  it('includes total runs in the description', () => {
    const desc = buildDeliveryDescription(makeBall({ runs: 2, extras: 1, extraType: 'LEG_BYE' }));
    expect(desc).toContain('Total: 3');
  });
});

// ---------------------------------------------------------------------------
// 2. generateCommentaryText — mocks GoogleGenAI
// ---------------------------------------------------------------------------

const { mockGenerateContent } = vi.hoisted(() => ({
  mockGenerateContent: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn().mockImplementation(() => ({
    models: { generateContent: mockGenerateContent },
  })),
}));

describe('Phase 8: generateCommentaryText', () => {
  beforeEach(() => {
    mockGenerateContent.mockReset();
  });

  it('returns null when no API key is configured', async () => {
    const result = await generateCommentaryText(makeBall(), { apiKey: null });
    expect(result).toBeNull();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('returns commentary text on a successful Gemini response', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      candidates: [{ content: { parts: [{ text: 'Kohli drives Starc through covers for four!' }] } }],
    });

    const result = await generateCommentaryText(makeBall(), { apiKey: 'test-key' });
    expect(result).toBe('Kohli drives Starc through covers for four!');
  });

  it('passes the correct model to Gemini', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      candidates: [{ content: { parts: [{ text: 'Good delivery.' }] } }],
    });

    await generateCommentaryText(makeBall(), { apiKey: 'test-key', model: 'gemini-test-model' });

    const callArg = mockGenerateContent.mock.calls[0][0];
    expect(callArg.model).toBe('gemini-test-model');
  });

  it('uses maxOutputTokens: 60 to stay within Free Tier limits', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      candidates: [{ content: { parts: [{ text: 'Short.' }] } }],
    });

    await generateCommentaryText(makeBall(), { apiKey: 'test-key' });

    const callArg = mockGenerateContent.mock.calls[0][0];
    expect(callArg.config.maxOutputTokens).toBe(60);
  });

  it('returns null when Gemini returns empty text', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      candidates: [{ content: { parts: [{ text: '' }] } }],
    });

    const result = await generateCommentaryText(makeBall(), { apiKey: 'test-key' });
    expect(result).toBeNull();
  });

  it('returns null when Gemini returns no candidates', async () => {
    mockGenerateContent.mockResolvedValueOnce({ candidates: [] });
    const result = await generateCommentaryText(makeBall(), { apiKey: 'test-key' });
    expect(result).toBeNull();
  });

  it('returns null on AbortError (timeout)', async () => {
    const err = new Error('The operation was aborted');
    err.name = 'AbortError';
    mockGenerateContent.mockRejectedValueOnce(err);

    const result = await generateCommentaryText(makeBall(), { apiKey: 'test-key' });
    expect(result).toBeNull();
  });

  it('returns null on quota exhaustion (429)', async () => {
    const err = new Error('429 RESOURCE_EXHAUSTED');
    err.status = 429;
    mockGenerateContent.mockRejectedValueOnce(err);

    const result = await generateCommentaryText(makeBall(), { apiKey: 'test-key' });
    expect(result).toBeNull();
  });

  it('returns null on auth error (401)', async () => {
    const err = new Error('API_KEY_INVALID');
    err.status = 401;
    mockGenerateContent.mockRejectedValueOnce(err);

    const result = await generateCommentaryText(makeBall(), { apiKey: 'test-key' });
    expect(result).toBeNull();
  });

  it('returns null on any unexpected error', async () => {
    mockGenerateContent.mockRejectedValueOnce(new Error('Something unexpected'));
    const result = await generateCommentaryText(makeBall(), { apiKey: 'test-key' });
    expect(result).toBeNull();
  });

  it('trims whitespace from the Gemini response', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      candidates: [{ content: { parts: [{ text: '  Great shot!  \n' }] } }],
    });

    const result = await generateCommentaryText(makeBall(), { apiKey: 'test-key' });
    expect(result).toBe('Great shot!');
  });
});

// ---------------------------------------------------------------------------
// 3. generateCommentary — integration with mock DB
// ---------------------------------------------------------------------------

describe('Phase 8: generateCommentary', () => {
  let db;

  beforeEach(async () => {
    mockGenerateContent.mockReset();
    db = createMockMatchDb();
    await ensureDemoMatch(db, { matchId: 'demo' });
  });

  async function seedBall(overrides = {}) {
    const { ball } = await appendBall('demo', {
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      batsman: 'V. Kohli',
      bowler: 'M. Starc',
      runs: 4,
      extras: 0,
      extraType: 'NONE',
      wickets: 0,
      wicketType: null,
      dismissedBatsman: null,
      isLegal: true,
      commentary: null,
      matchUpdate: { status: 'LIVE' },
      ...overrides,
    }, db);
    return ball;
  }

  it('patches Ball.commentary in the DB after successful generation', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      candidates: [{ content: { parts: [{ text: 'Kohli smashes it to the boundary!' }] } }],
    });

    const ball = await seedBall();
    await generateCommentary(ball, db, { apiKey: 'test-key' });

    const updated = db._balls.find((b) => b.id === ball.id);
    expect(updated.commentary).toBe('Kohli smashes it to the boundary!');
  });

  it('does not overwrite an existing non-empty commentary', async () => {
    const ball = await seedBall();
    // Manually set existing commentary
    await db.ball.update({ where: { id: ball.id }, data: { commentary: 'Already set.' } });
    const ballWithCommentary = { ...ball, commentary: 'Already set.' };

    await generateCommentary(ballWithCommentary, db, { apiKey: 'test-key' });

    expect(mockGenerateContent).not.toHaveBeenCalled();
    const stored = db._balls.find((b) => b.id === ball.id);
    expect(stored.commentary).toBe('Already set.');
  });

  it('does nothing when no API key is configured', async () => {
    const ball = await seedBall();
    await generateCommentary(ball, db, { apiKey: null });

    expect(mockGenerateContent).not.toHaveBeenCalled();
    const stored = db._balls.find((b) => b.id === ball.id);
    expect(stored.commentary).toBeNull();
  });

  it('does not throw when Gemini returns null (quota/timeout)', async () => {
    const err = new Error('429 quota');
    err.status = 429;
    mockGenerateContent.mockRejectedValueOnce(err);

    const ball = await seedBall();
    await expect(generateCommentary(ball, db, { apiKey: 'test-key' })).resolves.toBeUndefined();

    const stored = db._balls.find((b) => b.id === ball.id);
    expect(stored.commentary).toBeNull();
  });

  it('does not throw when the DB update fails', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      candidates: [{ content: { parts: [{ text: 'Great delivery!' }] } }],
    });

    const ball = await seedBall();
    // Patch ball.update to throw
    const origUpdate = db.ball.update.bind(db.ball);
    db.ball.update = async () => { throw new Error('DB write failed'); };

    await expect(generateCommentary(ball, db, { apiKey: 'test-key' })).resolves.toBeUndefined();

    db.ball.update = origUpdate;
  });

  it('leaves commentary null when Gemini returns empty text', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      candidates: [{ content: { parts: [{ text: '' }] } }],
    });

    const ball = await seedBall();
    await generateCommentary(ball, db, { apiKey: 'test-key' });

    const stored = db._balls.find((b) => b.id === ball.id);
    expect(stored.commentary).toBeNull();
  });
});
