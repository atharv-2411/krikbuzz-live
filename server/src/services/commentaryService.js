import { GoogleGenAI } from '@google/genai';
import { getGeminiApiKey, getGeminiModel } from '../config/env.js';

const COMMENTARY_TIMEOUT_MS = 8000;

/**
 * Builds a single-line delivery description from a persisted Ball record.
 * Used as the prompt body — no match context needed for commentary.
 *
 * @param {object} ball
 * @returns {string}
 */
export function buildDeliveryDescription(ball) {
  const over = `Over ${ball.overNumber}.${ball.ballNumber}`;
  const players = `${ball.batsman} faces ${ball.bowler}`;

  if (ball.wickets > 0) {
    const how = ball.wicketType ? ` (${ball.wicketType})` : '';
    const who = ball.dismissedBatsman ? ` — ${ball.dismissedBatsman} dismissed` : '';
    return `${over}: ${players}. WICKET${how}${who}. Extras: ${ball.extras}.`;
  }

  if (ball.extras > 0 && ball.runs === 0) {
    return `${over}: ${players}. ${ball.extraType} — ${ball.extras} extra(s). No bat runs.`;
  }

  const total = ball.runs + ball.extras;
  const extraNote = ball.extras > 0 ? ` (+${ball.extras} ${ball.extraType})` : '';
  return `${over}: ${players}. ${ball.runs} run(s) off the bat${extraNote}. Total: ${total}.`;
}

const SYSTEM_PROMPT =
  'You are a live cricket commentator. Write one short, natural commentary sentence ' +
  '(max 20 words) for the delivery described. Be vivid but factual. No markdown.';

/**
 * Generates a short commentary string for a single delivery using Gemini.
 * Returns null on any error — callers must treat null as "no commentary available".
 *
 * @param {object} ball - Persisted Ball record
 * @param {{ apiKey?: string|null, model?: string }} [overrides] - Test injection
 * @returns {Promise<string|null>}
 */
export async function generateCommentaryText(ball, overrides = {}) {
  const apiKey = overrides.apiKey !== undefined ? overrides.apiKey : getGeminiApiKey();
  if (!apiKey) return null;

  const model = overrides.model ?? getGeminiModel();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COMMENTARY_TIMEOUT_MS);

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: buildDeliveryDescription(ball) }] }],
      config: {
        systemInstruction: SYSTEM_PROMPT,
        temperature: 0.7,
        maxOutputTokens: 60,
      },
    });

    clearTimeout(timer);

    const text = response?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    return text || null;
  } catch (err) {
    clearTimeout(timer);
    logCommentaryError(err);
    return null;
  }
}

function logCommentaryError(err) {
  const message = err?.message ?? '';
  const status = err?.status ?? err?.httpStatus ?? err?.code ?? 0;

  if (err?.name === 'AbortError' || message.includes('aborted')) {
    console.warn('[commentary] Gemini request timed out');
  } else if (
    status === 429 ||
    message.includes('429') ||
    message.toLowerCase().includes('resource_exhausted') ||
    message.toLowerCase().includes('quota')
  ) {
    console.warn('[commentary] Gemini quota exhausted');
  } else if (status === 401 || status === 403 || message.includes('API_KEY_INVALID')) {
    console.warn('[commentary] Gemini authentication error');
  } else {
    console.warn('[commentary] Gemini error:', message);
  }
}

/**
 * Generates commentary for a ball and patches Ball.commentary in the database.
 * Skips if the ball already has commentary or if no API key is configured.
 * Never throws — all errors are logged and swallowed.
 *
 * @param {object} ball - Persisted Ball record (must have id, commentary field)
 * @param {object} db   - Prisma client or mock
 * @param {{ apiKey?: string|null, model?: string }} [overrides] - Test injection
 * @returns {Promise<void>}
 */
export async function generateCommentary(ball, db, overrides = {}) {
  // Skip if commentary already exists (e.g. manually set or from a previous run).
  if (ball.commentary) return;

  try {
    const text = await generateCommentaryText(ball, overrides);
    if (!text) return;

    await db.ball.update({
      where: { id: ball.id },
      data: { commentary: text },
    });
  } catch (err) {
    // DB update failure is non-fatal — ball is already persisted and broadcast.
    console.warn('[commentary] Failed to persist commentary:', err?.message ?? err);
  }
}
