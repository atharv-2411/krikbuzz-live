import { GoogleGenAI } from '@google/genai';
import { getGeminiApiKey, getGeminiModel } from '../config/env.js';
import { getMatchWithScoreboard } from './matchService.js';

const ASK_TIMEOUT_MS = 10000;

const SYSTEM_PROMPT = `You are a cricket match assistant for Krikbuzz Live.
Answer questions strictly using the match data provided. Be concise (2-3 sentences max).
Never invent scores, players, events, or statistics not present in the data.
If the requested information is not available in the data, say so clearly.`;

function buildMatchContext(match) {
  const s = match.scoreboard;
  const lines = [
    `Match: ${match.title}`,
    `Status: ${match.status}`,
    `Current innings: ${s.currentInnings}`,
    `Score: ${s.totalRuns}/${s.wickets} (${s.overs} overs)`,
    `Run rate: ${s.runRate}`,
  ];

  if (s.target != null) {
    lines.push(`Target: ${s.target}, Required: ${s.requiredRuns} runs, RRR: ${s.requiredRunRate}`);
  }

  if (s.lastBall) {
    const b = s.lastBall;
    const desc = b.wickets > 0
      ? `WICKET (${b.wicketType}) — ${b.dismissedBatsman} dismissed`
      : b.extras > 0
        ? `${b.extraType} — ${b.extras} extra(s)`
        : `${b.runs} run(s)`;
    lines.push(`Last ball: Over ${b.overNumber}.${b.ballNumber} — ${b.batsman} vs ${b.bowler}: ${desc}`);
  }

  if (Array.isArray(s.innings) && s.innings.length > 0) {
    for (const inn of s.innings) {
      lines.push(
        `Innings ${inn.innings}: ${inn.totalRuns}/${inn.wickets} in ${inn.overs} overs` +
        (inn.innings !== s.currentInnings ? ' (completed)' : '')
      );
    }
  }

  return lines.join('\n');
}

/**
 * Answers a cricket question grounded in live match data from PostgreSQL.
 * Returns a plain string answer. Never throws — returns a safe fallback on any error.
 *
 * @param {string} matchId
 * @param {string} question
 * @param {object} db - Prisma client or mock
 * @param {{ apiKey?: string|null, model?: string }} [overrides] - Test injection
 * @returns {Promise<string>}
 */
export async function askMatch(matchId, question, db, overrides = {}) {
  const match = await getMatchWithScoreboard(matchId, db);

  const apiKey = overrides.apiKey !== undefined ? overrides.apiKey : getGeminiApiKey();

  if (!apiKey) {
    return 'AI answers are not available right now. Please check the live scoreboard for match information.';
  }

  const model = overrides.model ?? getGeminiModel();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS);

  const matchContext = buildMatchContext(match);
  const prompt = `Match data:\n${matchContext}\n\nQuestion: ${question}`;

  try {
    const ai = new GoogleGenAI({ apiKey });

    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        systemInstruction: SYSTEM_PROMPT,
        temperature: 0.2,
        maxOutputTokens: 200,
      },
    });

    clearTimeout(timer);

    const answer = response?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    if (!answer) {
      return 'I could not generate an answer for that question. Please try again.';
    }
    return answer;
  } catch (err) {
    clearTimeout(timer);
    return handleAskError(err);
  }
}

function handleAskError(err) {
  const message = err?.message ?? '';
  const status = err?.status ?? err?.httpStatus ?? err?.code ?? 0;

  if (err?.name === 'AbortError' || message.includes('aborted')) {
    console.warn('[ask] Gemini request timed out');
    return 'The request timed out. Please try again.';
  }

  if (
    status === 429 ||
    message.includes('429') ||
    message.toLowerCase().includes('resource_exhausted') ||
    message.toLowerCase().includes('quota')
  ) {
    console.warn('[ask] Gemini quota exhausted');
    return 'AI answers are temporarily unavailable due to high demand. Please try again shortly.';
  }

  if (status === 401 || status === 403 || message.includes('API_KEY_INVALID')) {
    console.warn('[ask] Gemini authentication error');
    return 'AI answers are not available right now. Please check the live scoreboard for match information.';
  }

  console.warn('[ask] Gemini error:', message);
  return 'AI answers are not available right now. Please check the live scoreboard for match information.';
}
