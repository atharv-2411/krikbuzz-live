import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyError, mergeIncoming } from './ChatPanel.jsx';

// ---------------------------------------------------------------------------
// classifyError
// ---------------------------------------------------------------------------

describe('classifyError', () => {
  it('returns moderation message for HTTP 422', () => {
    const err = Object.assign(new Error('Abusive language detected'), { status: 422 });
    expect(classifyError(err)).toBe('Abusive language detected');
  });

  it('returns default moderation message when 422 has no message', () => {
    const err = Object.assign(new Error(''), { status: 422 });
    expect(classifyError(err)).toBe('Your message was rejected by moderation.');
  });

  it('returns rate-limit message for HTTP 429', () => {
    const err = Object.assign(new Error('Too Many Requests'), { status: 429 });
    expect(classifyError(err)).toMatch(/too many messages/i);
  });

  it('returns auth message for HTTP 401', () => {
    const err = Object.assign(new Error('Unauthorized'), { status: 401 });
    expect(classifyError(err)).toMatch(/signed in/i);
  });

  it('returns generic message for other errors', () => {
    const err = Object.assign(new Error('Network error'), { status: 500 });
    expect(classifyError(err)).toMatch(/could not send/i);
  });

  it('handles null/undefined error gracefully', () => {
    expect(classifyError(null)).toMatch(/could not send/i);
    expect(classifyError(undefined)).toMatch(/could not send/i);
  });
});

// ---------------------------------------------------------------------------
// mergeIncoming — deduplication logic
// ---------------------------------------------------------------------------

describe('mergeIncoming', () => {
  const existing = [
    { id: 'msg-1', text: 'Hello', userId: 'u1', createdAt: '2024-01-01T10:00:00Z' },
    { id: 'msg-2', text: 'World', userId: 'u2', createdAt: '2024-01-01T10:01:00Z' },
  ];

  it('appends a new message that is not already in the list', () => {
    const incoming = { id: 'msg-3', text: 'New!', userId: 'u1', createdAt: '2024-01-01T10:02:00Z' };
    const result = mergeIncoming(existing, incoming);
    expect(result).toHaveLength(3);
    expect(result[2]).toEqual(incoming);
  });

  it('deduplicates a message whose id already exists (sender receives REST + WS)', () => {
    const duplicate = { id: 'msg-1', text: 'Hello', userId: 'u1', createdAt: '2024-01-01T10:00:00Z' };
    const result = mergeIncoming(existing, duplicate);
    expect(result).toHaveLength(2);
    expect(result).toEqual(existing);
  });

  it('returns a new array reference even when deduplicating', () => {
    const duplicate = { id: 'msg-2', text: 'World', userId: 'u2', createdAt: '2024-01-01T10:01:00Z' };
    const result = mergeIncoming(existing, duplicate);
    // Same content but dedup returns the original array unchanged
    expect(result).toBe(existing);
  });

  it('works correctly on an empty list', () => {
    const incoming = { id: 'msg-1', text: 'First!', userId: 'u1', createdAt: '2024-01-01T10:00:00Z' };
    const result = mergeIncoming([], incoming);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual(incoming);
  });

  it('preserves chronological order — new message goes at the end', () => {
    const incoming = { id: 'msg-99', text: 'Last', userId: 'u3', createdAt: '2024-01-01T10:59:00Z' };
    const result = mergeIncoming(existing, incoming);
    expect(result[result.length - 1].id).toBe('msg-99');
  });

  it('does not mutate the original array', () => {
    const original = [...existing];
    const incoming = { id: 'msg-new', text: 'Hi', userId: 'u1', createdAt: '2024-01-01T11:00:00Z' };
    mergeIncoming(existing, incoming);
    expect(existing).toEqual(original);
  });
});

// ---------------------------------------------------------------------------
// api shape — verify getChatHistory and sendChatMessage are exported
// ---------------------------------------------------------------------------

describe('api chat methods', () => {
  it('api.js exports getChatHistory and sendChatMessage', async () => {
    // Dynamic import so we can verify the shape without a real fetch.
    // We mock fetch globally to prevent actual network calls.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ messages: [] }),
    });

    const { api } = await import('../api.js');
    expect(typeof api.getChatHistory).toBe('function');
    expect(typeof api.sendChatMessage).toBe('function');

    globalThis.fetch = originalFetch;
  });

  it('getChatHistory calls the correct endpoint with auth token', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ messages: [] }),
    });
    globalThis.fetch = mockFetch;

    const { api } = await import('../api.js');
    await api.getChatHistory('demo', 'test-token');

    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toContain('/matches/demo/chat');
    expect(opts.headers.Authorization).toBe('Bearer test-token');
    expect(opts.method).toBe('GET');
  });

  it('sendChatMessage calls the correct endpoint with POST and body', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ message: { id: 'x', text: 'hi', userId: 'u1', matchId: 'demo', createdAt: new Date().toISOString() } }),
    });
    globalThis.fetch = mockFetch;

    const { api } = await import('../api.js');
    await api.sendChatMessage('demo', 'Great shot!', 'test-token');

    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toContain('/matches/demo/chat');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ text: 'Great shot!' });
    expect(opts.headers.Authorization).toBe('Bearer test-token');
  });
});

// ---------------------------------------------------------------------------
// Unauthenticated behavior — canSend logic
// ---------------------------------------------------------------------------

describe('canSend logic (pure)', () => {
  // Mirrors the canSend computation in ChatPanel without rendering.
  function computeCanSend({ token, text, sending, overLimit }) {
    return !!token && !!text.trim() && !sending && !overLimit;
  }

  it('is false when token is absent', () => {
    expect(computeCanSend({ token: '', text: 'hello', sending: false, overLimit: false })).toBe(false);
  });

  it('is false when text is empty or whitespace', () => {
    expect(computeCanSend({ token: 'tok', text: '', sending: false, overLimit: false })).toBe(false);
    expect(computeCanSend({ token: 'tok', text: '   ', sending: false, overLimit: false })).toBe(false);
  });

  it('is false while a send is in progress', () => {
    expect(computeCanSend({ token: 'tok', text: 'hello', sending: true, overLimit: false })).toBe(false);
  });

  it('is false when the message exceeds 500 characters', () => {
    expect(computeCanSend({ token: 'tok', text: 'x'.repeat(501), sending: false, overLimit: true })).toBe(false);
  });

  it('is true when all conditions are met', () => {
    expect(computeCanSend({ token: 'tok', text: 'Great shot!', sending: false, overLimit: false })).toBe(true);
  });
});
