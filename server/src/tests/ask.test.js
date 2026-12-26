import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { hashPassword, signAccessToken } from '../services/authService.js';
import { ensureDemoMatch } from '../services/matchService.js';
import { createMockMatchDb } from './helpers/mockMatchDb.js';

// ---------------------------------------------------------------------------
// Mock askService so tests never hit the real Gemini API.
// vi.hoisted ensures the variable exists when the vi.mock factory runs.
// ---------------------------------------------------------------------------
const { mockAskMatch } = vi.hoisted(() => ({ mockAskMatch: vi.fn() }));

vi.mock('../services/askService.js', () => ({
  askMatch: (...args) => mockAskMatch(...args),
}));

const TEST_JWT_SECRET = 'phase8-ask-test-jwt-secret-key-at-least-32-chars!!';

async function seedUser(db, { name, email, role = 'FAN' }) {
  const passwordHash = await hashPassword('StrongPass123!');
  const user = await db.user.create({ data: { name, email, passwordHash, role } });
  const token = signAccessToken(user);
  return { user, token };
}

describe('Phase 8: Ask Match API', () => {
  let db;
  let app;
  let fan;
  const savedEnv = {};

  beforeEach(async () => {
    savedEnv.JWT_SECRET = process.env.JWT_SECRET;
    savedEnv.BCRYPT_SALT_ROUNDS = process.env.BCRYPT_SALT_ROUNDS;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.BCRYPT_SALT_ROUNDS = '4';

    mockAskMatch.mockReset();
    mockAskMatch.mockResolvedValue('The current score is 120/3 after 15 overs.');

    db = createMockMatchDb();
    await ensureDemoMatch(db, { matchId: 'demo' });

    app = createApp({ db });
    fan = await seedUser(db, { name: 'Cricket Fan', email: 'fan@example.com' });
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  // ── 1. Successful ask ─────────────────────────────────────────────────────

  it('returns 200 with an answer for a valid question', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'What is the current score?' });

    expect(res.status).toBe(200);
    expect(res.body.answer).toBe('The current score is 120/3 after 15 overs.');
    expect(mockAskMatch).toHaveBeenCalledOnce();
    expect(mockAskMatch).toHaveBeenCalledWith('demo', 'What is the current score?', db);
  });

  it('passes the correct matchId and question to askMatch', async () => {
    await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'Who is bowling?' });

    const [calledMatchId, calledQuestion] = mockAskMatch.mock.calls[0];
    expect(calledMatchId).toBe('demo');
    expect(calledQuestion).toBe('Who is bowling?');
  });

  // ── 2. Authentication ─────────────────────────────────────────────────────

  it('returns 401 without a token', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the score?' });

    expect(res.status).toBe(401);
    expect(mockAskMatch).not.toHaveBeenCalled();
  });

  it('returns 401 with an invalid token', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', 'Bearer not-a-real-token')
      .send({ question: 'What is the score?' });

    expect(res.status).toBe(401);
    expect(mockAskMatch).not.toHaveBeenCalled();
  });

  // ── 3. Match not found ────────────────────────────────────────────────────

  it('returns 404 for an unknown match', async () => {
    // Simulate the AppError(404) that askService throws when the match is absent.
    const { AppError } = await import('../utils/errors.js');
    mockAskMatch.mockRejectedValueOnce(new AppError(404, 'Match not found'));

    const res = await request(app)
      .post('/api/matches/no-such-match/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'What is the score?' });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/match not found/i);
  });

  // ── 4. Validation ─────────────────────────────────────────────────────────

  it('returns 400 when question is missing', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(mockAskMatch).not.toHaveBeenCalled();
  });

  it('returns 400 when question is empty string', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: '' });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(mockAskMatch).not.toHaveBeenCalled();
  });

  it('returns 400 when question exceeds 300 characters', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'x'.repeat(301) });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(mockAskMatch).not.toHaveBeenCalled();
  });

  it('accepts a question of exactly 300 characters', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'x'.repeat(300) });

    expect(res.status).toBe(200);
    expect(typeof res.body.answer).toBe('string');
  });

  it('accepts a question of exactly 1 character', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: '?' });

    expect(res.status).toBe(200);
  });

  it('returns 400 for an invalid matchId', async () => {
    const res = await request(app)
      .post('/api/matches/bad id!/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'What is the score?' });

    expect(res.status).toBe(400);
    expect(mockAskMatch).not.toHaveBeenCalled();
  });

  it('strips unknown fields from the request body', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'Who is batting?', extra: 'ignored' });

    expect(res.status).toBe(200);
    const [, calledQuestion] = mockAskMatch.mock.calls[0];
    expect(calledQuestion).toBe('Who is batting?');
  });

  // ── 5. Gemini fallback answers ────────────────────────────────────────────

  it('returns 200 with a fallback answer when Gemini is unavailable', async () => {
    mockAskMatch.mockResolvedValueOnce(
      'AI answers are not available right now. Please check the live scoreboard for match information.'
    );

    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'What is the score?' });

    expect(res.status).toBe(200);
    expect(typeof res.body.answer).toBe('string');
    expect(res.body.answer.length).toBeGreaterThan(0);
  });

  it('returns 200 with a timeout fallback answer', async () => {
    mockAskMatch.mockResolvedValueOnce('The request timed out. Please try again.');

    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'What is the score?' });

    expect(res.status).toBe(200);
    expect(res.body.answer).toBe('The request timed out. Please try again.');
  });

  // ── 6. Response shape ─────────────────────────────────────────────────────

  it('response body contains only the answer field', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ question: 'What is the score?' });

    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['answer']);
  });
});
