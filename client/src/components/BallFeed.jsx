import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const DISPLAY_COUNT = 12;
const COMMENTARY_REFRESH_DELAY_MS = 4000;

/**
 * Merges a new ball into the existing list, deduplicating by seq.
 * Keeps the list sorted ascending by seq and capped at DISPLAY_COUNT.
 * Exported for unit testing without a DOM.
 */
export function mergeBall(balls, incoming) {
  if (balls.some((b) => b.seq === incoming.seq)) {
    // Update commentary if it has arrived on a refresh.
    return balls.map((b) =>
      b.seq === incoming.seq && incoming.commentary && !b.commentary
        ? { ...b, commentary: incoming.commentary }
        : b
    );
  }
  const next = [...balls, incoming].sort((a, b) => a.seq - b.seq);
  return next.length > DISPLAY_COUNT ? next.slice(next.length - DISPLAY_COUNT) : next;
}

/**
 * Formats a ball outcome into a short human-readable label.
 * Exported for unit testing without a DOM.
 */
export function formatOutcome(ball) {
  if (ball.wickets > 0) return 'W';
  if (ball.extras > 0 && ball.runs === 0) {
    if (ball.extraType === 'WIDE') return 'Wd';
    if (ball.extraType === 'NO_BALL') return 'Nb';
    return 'Ex';
  }
  if (ball.runs === 6) return '6';
  if (ball.runs === 4) return '4';
  return String(ball.runs + ball.extras);
}

/**
 * Returns Tailwind classes for the outcome badge based on the ball result.
 * Exported for unit testing without a DOM.
 */
export function outcomeStyle(ball) {
  if (ball.wickets > 0) return 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40';
  if (ball.runs === 6) return 'bg-violet-500/20 text-violet-300 ring-1 ring-violet-500/40';
  if (ball.runs === 4) return 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40';
  if (ball.extras > 0) return 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30';
  if (ball.runs === 0) return 'bg-slate-800 text-slate-400';
  return 'bg-slate-700/60 text-slate-200';
}

export default function BallFeed({ matchId, newBallSeq }) {
  const [balls, setBalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const refreshTimerRef = useRef(null);

  const fetchBalls = useCallback(async (since = 0) => {
    try {
      const data = await api.getBalls(matchId, since);
      if (Array.isArray(data.balls)) {
        setBalls((prev) => {
          let next = prev;
          for (const b of data.balls) {
            next = mergeBall(next, b);
          }
          return next;
        });
      }
    } catch {
      // Non-fatal — keep existing balls visible.
    }
  }, [matchId]);

  // Initial load.
  useEffect(() => {
    fetchBalls(0).finally(() => setLoading(false));
  }, [fetchBalls]);

  // When a new ball arrives via WS, schedule a delayed refresh to pick up
  // AI commentary that Gemini writes asynchronously after the ball is persisted.
  useEffect(() => {
    if (!newBallSeq) return;
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      // Refresh from the beginning of the last few balls so commentary patches land.
      setBalls((prev) => {
        const since = prev.length > 0 ? prev[Math.max(0, prev.length - DISPLAY_COUNT)].seq - 1 : 0;
        fetchBalls(since);
        return prev;
      });
    }, COMMENTARY_REFRESH_DELAY_MS);

    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [newBallSeq, fetchBalls]);

  if (loading) {
    return (
      <section className="rounded-2xl border border-white/10 bg-[#111827] p-5 shadow-lg">
        <h2 className="mb-3 text-base font-bold text-white">Ball by Ball</h2>
        <p className="text-xs text-slate-400">Loading…</p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-[#111827] p-5 shadow-lg">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-bold text-white">Ball by Ball</h2>
        <span className="text-[10px] text-slate-500">Last {DISPLAY_COUNT} deliveries</span>
      </div>

      {balls.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-700 p-4 text-center text-xs text-slate-400">
          Waiting for the first delivery…
        </p>
      ) : (
        <ul className="space-y-2">
          {[...balls].reverse().map((ball) => (
            <li
              key={ball.seq}
              className="flex items-start gap-3 rounded-xl border border-white/5 bg-slate-950/50 px-3 py-2.5"
            >
              {/* Outcome badge */}
              <span
                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold tabular-nums ${outcomeStyle(ball)}`}
              >
                {formatOutcome(ball)}
              </span>

              {/* Ball detail */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-[11px] font-semibold tabular-nums text-slate-400">
                    {ball.overNumber}.{ball.ballNumber}
                  </span>
                  <span className="text-xs font-medium text-white">{ball.batsman}</span>
                  <span className="text-[10px] text-slate-500">vs</span>
                  <span className="text-xs text-slate-400">{ball.bowler}</span>
                  {ball.wickets > 0 && ball.dismissedBatsman && (
                    <span className="rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                      OUT · {ball.wicketType}
                    </span>
                  )}
                </div>
                {ball.commentary ? (
                  <p className="mt-1 text-xs leading-snug text-slate-300">{ball.commentary}</p>
                ) : (
                  <p className="mt-1 text-[10px] italic text-slate-600">Commentary loading…</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
