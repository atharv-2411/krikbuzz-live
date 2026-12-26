import { GoogleGenAI } from '@google/genai';
import { getGeminiApiKey, getGeminiModel } from '../config/env.js';

// ---------------------------------------------------------------------------
// Local fallback moderation — runs only when Gemini is unavailable.
// Catches only unambiguous abuse: explicit threats, slurs, and obvious spam.
// Intentionally minimal — normal cricket discussion must never be blocked.
// ---------------------------------------------------------------------------

// Patterns that are unambiguously abusive regardless of context.
// Each entry is a RegExp tested against the lower-cased message.
const BLOCK_PATTERNS = [
  // Explicit death/violence threats
  /\bkill\s+you\b/,
  /\bi(?:'ll|\s+will)\s+kill\b/,
  /\bi(?:'ll|\s+will)\s+hurt\b/,
  /\bi(?:'ll|\s+will)\s+murder\b/,
  /\bdie\s+you\b/,
  /\bgo\s+kill\s+yourself\b/,
  // Unambiguous slurs (exact word-boundary matches only)
  /\bn[i1][g9]{2}(?:er|a)\b/,
  /\bf[a@]g{1,2}(?:ot)?\b/,
  /\bc[u*]nt\b/,
];

// Spam: same word (3+ chars) repeated 5+ times in a row with optional spaces.
const SPAM_PATTERN = /\b(\w{3,})(?:\s+\1){4,}\b/;

/**
 * Deterministic local moderation check.
 * Returns { allowed: false, reason } only for clear-cut abuse or spam.
 * Returns { allowed: true } for everything else.
 *
 * @param {string} text
 * @returns {{ allowed: boolean, reason?: string }}
 */
export function localModerate(text) {
  const lower = text.toLowerCase();

  for (const pattern of BLOCK_PATTERNS) {
    if (pattern.test(lower)) {
      return { allowed: false, reason: 'Message contains abusive or threatening content' };
    }
  }

  if (SPAM_PATTERN.test(lower)) {
    return { allowed: false, reason: 'Message appears to be spam' };
  }

  return { allowed: true };
}

const MODERATION_TIMEOUT_MS = 5000;

// Prompt instructs Gemini to return strict JSON only — no markdown fences.
const SYSTEM_PROMPT = `You are a content moderation assistant for a live cricket fan chat.
Evaluate the user message for: abusive language, hate speech, threats, sexually explicit content, and dangerous content.
Respond with ONLY a JSON object on a single line. No markdown, no code fences, no explanation.
Format: {"allowed":true} or {"allowed":false,"reason":"<short reason under 100 chars>"}`;

/**
 * Classifies a chat message using Gemini.
 * Returns { allowed: true } on any infrastructure error so chat is never blocked
 * by Gemini unavailability.
 * Returns { allowed: false, reason } only when Gemini explicitly rejects the content.
 *
 * @param {string} text - The raw message text to evaluate.
 * @param {{ apiKey?: string|null, model?: string }} [overrides] - Test injection point.
 * @returns {Promise<{ allowed: boolean, reason?: string }>}
 */
export async function moderateMessage(text, overrides = {}) {
  const apiKey = overrides.apiKey !== undefined ? overrides.apiKey : getGeminiApiKey();

  if (!apiKey) {
    return localModerate(text);
  }

  const model = overrides.model ?? getGeminiModel();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODERATION_TIMEOUT_MS);

  try {
    const ai = new GoogleGenAI({ apiKey });

    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text }] }],
      config: {
        systemInstruction: SYSTEM_PROMPT,
        // Keep output deterministic and short.
        temperature: 0,
        maxOutputTokens: 60,
      },
    });

    clearTimeout(timer);

    const raw = response?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return parseGeminiResponse(raw);
  } catch (err) {
    clearTimeout(timer);
    return handleGeminiError(err, text);
  }
}

/**
 * Parses the raw Gemini text response into a moderation result.
 * Falls back to allowed:true on any parse failure.
 */
function parseGeminiResponse(raw) {
  const trimmed = raw.trim();
  if (!trimmed) {
    console.warn('[moderation] Empty response from Gemini — allowing message');
    return { allowed: true };
  }

  try {
    // Strip accidental markdown fences if the model ignores the instruction.
    const cleaned = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(cleaned);

    if (typeof parsed.allowed !== 'boolean') {
      console.warn('[moderation] Gemini response missing allowed field — allowing message');
      return { allowed: true };
    }

    if (parsed.allowed === false) {
      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim().slice(0, 200)
          : 'Message violates community guidelines';
      return { allowed: false, reason };
    }

    return { allowed: true };
  } catch {
    console.warn('[moderation] Could not parse Gemini JSON response — allowing message');
    return { allowed: true };
  }
}

/**
 * Maps Gemini SDK errors to safe fallback results.
 * Never exposes the API key or raw message content in logs.
 */
function handleGeminiError(err, text) {
  const message = err?.message ?? '';
  const status = err?.status ?? err?.httpStatus ?? err?.code ?? 0;

  // AbortController timeout
  if (err?.name === 'AbortError' || message.includes('aborted')) {
    console.warn('[moderation] Gemini request timed out — applying local fallback');
    return localModerate(text);
  }

  // HTTP 429 — quota exhausted (Free Tier rate limit)
  if (
    status === 429 ||
    message.includes('429') ||
    message.toLowerCase().includes('resource_exhausted') ||
    message.toLowerCase().includes('quota')
  ) {
    console.warn('[moderation] Gemini quota exhausted — applying local fallback');
    return localModerate(text);
  }

  // HTTP 400 — bad request (e.g. invalid model name, malformed prompt)
  if (status === 400 || message.includes('400')) {
    console.warn('[moderation] Gemini bad request (400) — applying local fallback');
    return localModerate(text);
  }

  // HTTP 401 / 403 — invalid or revoked API key
  if (status === 401 || status === 403 || message.includes('API_KEY_INVALID')) {
    console.warn('[moderation] Gemini authentication error — applying local fallback');
    return localModerate(text);
  }

  // HTTP 404 — model not found
  if (status === 404 || message.includes('404') || message.toLowerCase().includes('not found')) {
    console.warn('[moderation] Gemini model not found — applying local fallback');
    return localModerate(text);
  }

  // HTTP 500 / 503 — Gemini service outage
  if (status === 500 || status === 503 || message.includes('500') || message.includes('503')) {
    console.warn('[moderation] Gemini service error — applying local fallback');
    return localModerate(text);
  }

  // Network / DNS / fetch errors
  if (
    err?.name === 'FetchError' ||
    message.toLowerCase().includes('fetch') ||
    message.toLowerCase().includes('network') ||
    message.toLowerCase().includes('econnrefused') ||
    message.toLowerCase().includes('enotfound')
  ) {
    console.warn('[moderation] Gemini network error — applying local fallback');
    return localModerate(text);
  }

  // Unknown error — apply local fallback
  console.warn('[moderation] Unexpected Gemini error — applying local fallback:', message);
  return localModerate(text);
}
