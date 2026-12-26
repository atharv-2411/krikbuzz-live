import { describe, it, expect, vi } from 'vitest';
import { classifyAskError, canAsk } from './AskPanel.jsx';

// ---------------------------------------------------------------------------
// classifyAskError
// ---------------------------------------------------------------------------

describe('classifyAskError', () => {
  it('returns auth message for 401', () => {
    const err = Object.assign(new Error('Unauthorized'), { status: 401 });
    expect(classifyAskError(err)).toMatch(/signed in/i);
  });

  it('returns not-found message for 404', () => {
    const err = Object.assign(new Error('Not Found'), { status: 404 });
    expect(classifyAskError(err)).toMatch(/match not found/i);
  });

  it('returns validation message for 400', () => {
    const err = Object.assign(new Error('Bad Request'), { status: 400 });
    expect(classifyAskError(err)).toMatch(/valid question/i);
  });

  it('returns generic message for 500', () => {
    const err = Object.assign(new Error('Server Error'), { status: 500 });
    expect(classifyAskError(err)).toMatch(/could not get an answer/i);
  });

  it('returns generic message for network errors with no status', () => {
    expect(classifyAskError(new Error('fetch failed'))).toMatch(/could not get an answer/i);
  });

  it('handles null/undefined gracefully', () => {
    expect(classifyAskError(null)).toMatch(/could not get an answer/i);
    expect(classifyAskError(undefined)).toMatch(/could not get an answer/i);
  });
});

// ---------------------------------------------------------------------------
// canAsk
// ---------------------------------------------------------------------------

describe('canAsk', () => {
  it('returns false when token is absent', () => {
    expect(canAsk({ token: '', question: 'What is the score?', asking: false })).toBe(false);
    expect(canAsk({ token: null, question: 'What is the score?', asking: false })).toBe(false);
  });

  it('returns false when question is empty', () => {
    expect(canAsk({ token: 'tok', question: '', asking: false })).toBe(false);
  });

  it('returns false when question is whitespace only', () => {
    expect(canAsk({ token: 'tok', question: '   ', asking: false })).toBe(false);
  });

  it('returns false when question exceeds 300 characters', () => {
    expect(canAsk({ token: 'tok', question: 'x'.repeat(301), asking: false })).toBe(false);
  });

  it('returns false while a request is in flight', () => {
    expect(canAsk({ token: 'tok', question: 'Who is batting?', asking: true })).toBe(false);
  });

  it('returns true when all conditions are met', () => {
    expect(canAsk({ token: 'tok', question: 'What is the score?', asking: false })).toBe(true);
  });

  it('returns true for a question of exactly 300 characters', () => {
    expect(canAsk({ token: 'tok', question: 'x'.repeat(300), asking: false })).toBe(true);
  });

  it('returns true for a single-character question', () => {
    expect(canAsk({ token: 'tok', question: '?', asking: false })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// api shape — verify askMatch and getBalls are exported
// ---------------------------------------------------------------------------

describe('api ask/balls methods', () => {
  it('api.js exports askMatch and getBalls', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ answer: 'Test answer', balls: [] }),
    });

    const { api } = await import('../api.js');
    expect(typeof api.askMatch).toBe('function');
    expect(typeof api.getBalls).toBe('function');

    globalThis.fetch = originalFetch;
  });

  it('askMatch calls POST /matches/:id/ask with question and token', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ answer: 'Score is 120/3.' }),
    });
    globalThis.fetch = mockFetch;

    const { api } = await import('../api.js');
    await api.askMatch('demo', 'What is the score?', 'test-token');

    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toContain('/matches/demo/ask');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ question: 'What is the score?' });
    expect(opts.headers.Authorization).toBe('Bearer test-token');
  });

  it('getBalls calls GET /matches/:id/balls with since param', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ balls: [] }),
    });
    globalThis.fetch = mockFetch;

    const { api } = await import('../api.js');
    await api.getBalls('demo', 42);

    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toContain('/matches/demo/balls');
    expect(url).toContain('since=42');
    expect(opts.method).toBe('GET');
  });
});
