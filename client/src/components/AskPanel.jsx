import { useState } from 'react';
import { api } from '../api.js';

const MAX_QUESTION_CHARS = 300;

/**
 * Classifies an API error from the ask endpoint into a user-facing message.
 * Exported for unit testing without a DOM.
 */
export function classifyAskError(err) {
  if (err?.status === 401) return 'You must be signed in to ask questions.';
  if (err?.status === 404) return 'Match not found.';
  if (err?.status === 400) return 'Please enter a valid question (1–300 characters).';
  return 'Could not get an answer right now. Please try again.';
}

/**
 * Returns true when a question is submittable.
 * Exported for unit testing without a DOM.
 */
export function canAsk({ token, question, asking }) {
  const trimmed = (question || '').trim();
  return !!token && trimmed.length >= 1 && trimmed.length <= MAX_QUESTION_CHARS && !asking;
}

export default function AskPanel({ matchId, token }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');

  const charsLeft = MAX_QUESTION_CHARS - question.length;
  const overLimit = charsLeft < 0;
  const submittable = canAsk({ token, question, asking });

  async function handleAsk() {
    if (!submittable) return;
    setAsking(true);
    setError('');
    setAnswer('');
    try {
      const data = await api.askMatch(matchId, question.trim(), token);
      setAnswer(data.answer || 'No answer returned.');
    } catch (err) {
      setError(classifyAskError(err));
    } finally {
      setAsking(false);
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleAsk();
    }
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-[#111827] p-5 shadow-lg">
      {/* Header */}
      <div className="mb-4 flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-violet-500/20 text-sm">
          ✦
        </span>
        <h2 className="text-base font-bold text-white">Ask the Match</h2>
        <span className="ml-auto rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-300">
          AI · Gemini
        </span>
      </div>

      {!token ? (
        <p className="rounded-xl border border-dashed border-slate-700 p-4 text-center text-xs text-slate-400">
          Sign in to ask questions about the live match.
        </p>
      ) : (
        <>
          {/* Input */}
          <div className="relative">
            <textarea
              value={question}
              onChange={(e) => { setQuestion(e.target.value); setError(''); setAnswer(''); }}
              onKeyDown={handleKeyDown}
              placeholder="Ask anything about this match… e.g. What is the current run rate?"
              rows={2}
              maxLength={MAX_QUESTION_CHARS + 10}
              disabled={asking}
              className="w-full resize-none rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none disabled:opacity-50"
              style={{ minHeight: '64px', maxHeight: '120px' }}
            />
            {question.length > MAX_QUESTION_CHARS - 60 && (
              <span
                className={`absolute bottom-2.5 right-3 text-[10px] tabular-nums ${
                  overLimit ? 'text-rose-400' : 'text-slate-500'
                }`}
              >
                {charsLeft}
              </span>
            )}
          </div>

          {/* Ask button */}
          <div className="mt-2.5 flex justify-end">
            <button
              type="button"
              onClick={handleAsk}
              disabled={!submittable}
              className="rounded-xl bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {asking ? 'Asking…' : 'Ask'}
            </button>
          </div>

          {/* Error */}
          {error && (
            <p role="alert" className="mt-3 rounded-xl bg-rose-500/15 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          {/* Loading skeleton */}
          {asking && (
            <div className="mt-3 space-y-2 rounded-xl border border-white/10 bg-slate-950/60 p-4">
              <div className="h-3 w-3/4 animate-pulse rounded bg-slate-700" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-slate-700" />
            </div>
          )}

          {/* Answer */}
          {!asking && answer && (
            <div className="mt-3 rounded-xl border border-violet-500/20 bg-violet-500/5 px-4 py-3">
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-violet-400">
                AI Answer
              </p>
              <p className="text-sm leading-relaxed text-slate-200">{answer}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
