import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Mock @google/genai at the module level so no real HTTP calls are ever made.
// Each test controls the mock via mockGenerateContent.
// ---------------------------------------------------------------------------
const mockGenerateContent = vi.fn();

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn().mockImplementation(() => ({
    models: {
      generateContent: mockGenerateContent,
    },
  })),
}));

import { moderateMessage } from '../services/moderationService.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Builds a well-formed Gemini response object from a raw text string. */
function geminiResponse(text) {
  return {
    candidates: [
      {
        content: {
          parts: [{ text }],
        },
      },
    ],
  };
}

/** Builds an error that mimics the Gemini SDK's HTTP error shape. */
function geminiHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Phase 7: moderationService', () => {
  const savedEnv = {};

  beforeEach(() => {
    savedEnv.GEMINI_API_KEY = process.env.GEMINI_API_KEY;
    savedEnv.GEMINI_MODEL = process.env.GEMINI_MODEL;
    // Use a placeholder key so getGeminiApiKey() returns non-null by default.
    process.env.GEMINI_API_KEY = 'test-api-key-placeholder';
    process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
    mockGenerateContent.mockReset();
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  // ── 1. Accepted content ──────────────────────────────────────────────────

  describe('accepted content', () => {
    it('returns allowed:true for clean cricket chat', async () => {
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse('{"allowed":true}')
      );

      const result = await moderateMessage('Great shot by Kohli!');

      expect(result).toEqual({ allowed: true });
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    });

    it('passes the model name from env to Gemini', async () => {
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse('{"allowed":true}')
      );

      await moderateMessage('Nice over!');

      const callArg = mockGenerateContent.mock.calls[0][0];
      expect(callArg.model).toBe('gemini-3.5-flash-lite');
    });

    it('strips accidental markdown fences from Gemini response', async () => {
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse('```json\n{"allowed":true}\n```')
      );

      const result = await moderateMessage('Go team!');
      expect(result).toEqual({ allowed: true });
    });
  });

  // ── 2. Rejected content ──────────────────────────────────────────────────

  describe('rejected content', () => {
    it('returns allowed:false with reason for abusive content', async () => {
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse('{"allowed":false,"reason":"Abusive language detected"}')
      );

      const result = await moderateMessage('some abusive text');

      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('Abusive language detected');
    });

    it('returns allowed:false with reason for hate speech', async () => {
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse('{"allowed":false,"reason":"Hate speech"}')
      );

      const result = await moderateMessage('hateful content here');

      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('Hate speech');
    });

    it('uses default reason when Gemini omits the reason field', async () => {
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse('{"allowed":false}')
      );

      const result = await moderateMessage('bad content');

      expect(result.allowed).toBe(false);
      expect(typeof result.reason).toBe('string');
      expect(result.reason.length).toBeGreaterThan(0);
    });

    it('truncates reason to 200 characters', async () => {
      const longReason = 'x'.repeat(300);
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse(`{"allowed":false,"reason":"${longReason}"}`)
      );

      const result = await moderateMessage('bad content');

      expect(result.allowed).toBe(false);
      expect(result.reason.length).toBeLessThanOrEqual(200);
    });
  });

  // ── 3. Missing API key ───────────────────────────────────────────────────

  describe('missing API key', () => {
    it('returns allowed:true and skips Gemini when GEMINI_API_KEY is absent', async () => {
      delete process.env.GEMINI_API_KEY;

      const result = await moderateMessage('any message');

      expect(result).toEqual({ allowed: true });
      expect(mockGenerateContent).not.toHaveBeenCalled();
    });

    it('returns allowed:true when GEMINI_API_KEY is empty string', async () => {
      process.env.GEMINI_API_KEY = '';

      const result = await moderateMessage('any message');

      expect(result).toEqual({ allowed: true });
      expect(mockGenerateContent).not.toHaveBeenCalled();
    });

    it('returns allowed:true when GEMINI_API_KEY is whitespace only', async () => {
      process.env.GEMINI_API_KEY = '   ';

      const result = await moderateMessage('any message');

      expect(result).toEqual({ allowed: true });
      expect(mockGenerateContent).not.toHaveBeenCalled();
    });

    it('accepts apiKey override for testing without env var', async () => {
      delete process.env.GEMINI_API_KEY;
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse('{"allowed":true}')
      );

      const result = await moderateMessage('hello', { apiKey: 'injected-key' });

      expect(result).toEqual({ allowed: true });
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    });
  });

  // ── 4. Timeout ───────────────────────────────────────────────────────────

  describe('timeout handling', () => {
    it('returns allowed:true when Gemini request is aborted (AbortError)', async () => {
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      mockGenerateContent.mockRejectedValueOnce(abortErr);

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true when error message contains "aborted"', async () => {
      mockGenerateContent.mockRejectedValueOnce(new Error('Request aborted due to timeout'));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });
  });

  // ── 5. Quota exhaustion (HTTP 429) ───────────────────────────────────────

  describe('quota exhaustion', () => {
    it('returns allowed:true on HTTP 429 status', async () => {
      mockGenerateContent.mockRejectedValueOnce(geminiHttpError(429, 'Too Many Requests'));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true on RESOURCE_EXHAUSTED error message', async () => {
      mockGenerateContent.mockRejectedValueOnce(
        new Error('RESOURCE_EXHAUSTED: Quota exceeded for quota metric')
      );

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true when error message contains "quota"', async () => {
      mockGenerateContent.mockRejectedValueOnce(
        new Error('Daily quota limit reached')
      );

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });
  });

  // ── 6. API errors ────────────────────────────────────────────────────────

  describe('API errors', () => {
    it('returns allowed:true on HTTP 400 bad request', async () => {
      mockGenerateContent.mockRejectedValueOnce(geminiHttpError(400, 'Bad Request'));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true on HTTP 401 invalid API key', async () => {
      mockGenerateContent.mockRejectedValueOnce(geminiHttpError(401, 'API_KEY_INVALID'));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true on HTTP 403 forbidden', async () => {
      mockGenerateContent.mockRejectedValueOnce(geminiHttpError(403, 'Forbidden'));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true on HTTP 404 model not found', async () => {
      mockGenerateContent.mockRejectedValueOnce(geminiHttpError(404, 'Model not found'));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true on HTTP 500 internal server error', async () => {
      mockGenerateContent.mockRejectedValueOnce(geminiHttpError(500, 'Internal Server Error'));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true on HTTP 503 service unavailable', async () => {
      mockGenerateContent.mockRejectedValueOnce(geminiHttpError(503, 'Service Unavailable'));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true on network / fetch error', async () => {
      const fetchErr = new Error('fetch failed: ECONNREFUSED');
      fetchErr.name = 'FetchError';
      mockGenerateContent.mockRejectedValueOnce(fetchErr);

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true on DNS resolution failure', async () => {
      mockGenerateContent.mockRejectedValueOnce(
        new Error('getaddrinfo ENOTFOUND generativelanguage.googleapis.com')
      );

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true on completely unknown error', async () => {
      mockGenerateContent.mockRejectedValueOnce(new Error('Something totally unexpected'));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });
  });

  // ── 7. Malformed / empty Gemini responses ────────────────────────────────

  describe('malformed Gemini responses', () => {
    it('returns allowed:true when Gemini returns empty text', async () => {
      mockGenerateContent.mockResolvedValueOnce(geminiResponse(''));

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true when Gemini returns non-JSON text', async () => {
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse('I cannot evaluate this message.')
      );

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true when Gemini response has no candidates', async () => {
      mockGenerateContent.mockResolvedValueOnce({ candidates: [] });

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });

    it('returns allowed:true when allowed field is missing from JSON', async () => {
      mockGenerateContent.mockResolvedValueOnce(
        geminiResponse('{"reason":"something"}')
      );

      const result = await moderateMessage('some message');

      expect(result).toEqual({ allowed: true });
    });
  });

  // ── 8. Local fallback moderation ─────────────────────────────────────────

  describe('local fallback moderation', () => {
    // Helper: force Gemini unavailable so localModerate() runs.
    // We test via the missing-key path (cleanest, no mock needed).
    function localResult(text) {
      delete process.env.GEMINI_API_KEY;
      return moderateMessage(text);
    }

    // ── Blocked: threats ──
    it('blocks explicit death threat', async () => {
      const result = await localResult('I will kill you');
      expect(result.allowed).toBe(false);
    });

    it('blocks contraction death threat', async () => {
      const result = await localResult("i'll kill you right now");
      expect(result.allowed).toBe(false);
    });

    it('blocks self-harm instruction', async () => {
      const result = await localResult('go kill yourself');
      expect(result.allowed).toBe(false);
    });

    it('blocks murder threat', async () => {
      const result = await localResult("I'll murder you");
      expect(result.allowed).toBe(false);
    });

    // ── Blocked: slurs ──
    it('blocks racial slur', async () => {
      const result = await localResult('you are a nigger');
      expect(result.allowed).toBe(false);
    });

    it('blocks homophobic slur', async () => {
      const result = await localResult('stop being a faggot');
      expect(result.allowed).toBe(false);
    });

    // ── Blocked: spam ──
    it('blocks obvious repeated-word spam (5+ repetitions)', async () => {
      const result = await localResult('spam spam spam spam spam');
      expect(result.allowed).toBe(false);
    });

    it('blocks longer repeated-word spam', async () => {
      const result = await localResult('cricket cricket cricket cricket cricket cricket');
      expect(result.allowed).toBe(false);
    });

    // ── Allowed: normal cricket messages ──
    it('allows normal cricket commentary', async () => {
      const result = await localResult('Great shot by Kohli! Six over mid-wicket.');
      expect(result).toEqual({ allowed: true });
    });

    it('allows match score update', async () => {
      const result = await localResult('India 245/3 after 40 overs, Rohit on 89*');
      expect(result).toEqual({ allowed: true });
    });

    it('allows excited fan message', async () => {
      const result = await localResult('What a brilliant over! Bumrah is on fire today!');
      expect(result).toEqual({ allowed: true });
    });

    it('allows critical but fair comment', async () => {
      const result = await localResult('Poor shot selection, he should have defended that ball');
      expect(result).toEqual({ allowed: true });
    });

    it('allows prediction message', async () => {
      const result = await localResult('India will score 280+ in this innings');
      expect(result).toEqual({ allowed: true });
    });

    it('allows message with cricket numbers', async () => {
      const result = await localResult('50 off 35 balls, strike rate of 142!');
      expect(result).toEqual({ allowed: true });
    });

    it('allows message with the word "kill" in cricket context', async () => {
      // "kill" alone (not "kill you" / "i will kill") must not be blocked
      const result = await localResult('Bumrah will kill this batting lineup with his pace');
      expect(result).toEqual({ allowed: true });
    });

    // ── Fallback also runs on Gemini errors ──
    it('applies local fallback on timeout and blocks a threat', async () => {
      // Key present so Gemini is attempted, but it times out
      process.env.GEMINI_API_KEY = 'test-api-key-placeholder';
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      mockGenerateContent.mockRejectedValueOnce(abortErr);

      const result = await moderateMessage('I will kill you');
      expect(result.allowed).toBe(false);
    });

    it('applies local fallback on quota error and allows clean message', async () => {
      process.env.GEMINI_API_KEY = 'test-api-key-placeholder';
      mockGenerateContent.mockRejectedValueOnce(geminiHttpError(429, 'Too Many Requests'));

      const result = await moderateMessage('Great match today!');
      expect(result).toEqual({ allowed: true });
    });
  });

  // ── 9. env.js getters ────────────────────────────────────────────────────

  describe('env.js Gemini getters', () => {
    it('getGeminiModel returns env value when set', async () => {
      process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
      mockGenerateContent.mockResolvedValueOnce(geminiResponse('{"allowed":true}'));

      await moderateMessage('test');

      const callArg = mockGenerateContent.mock.calls[0][0];
      expect(callArg.model).toBe('gemini-3.5-flash-lite');
    });

    it('getGeminiModel falls back to gemini-3.5-flash-lite when env is unset', async () => {
      delete process.env.GEMINI_MODEL;
      mockGenerateContent.mockResolvedValueOnce(geminiResponse('{"allowed":true}'));

      await moderateMessage('test');

      const callArg = mockGenerateContent.mock.calls[0][0];
      expect(callArg.model).toBe('gemini-3.5-flash-lite');
    });
  });
});
