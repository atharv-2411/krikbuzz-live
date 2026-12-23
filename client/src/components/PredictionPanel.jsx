import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';

const BUCKETS = [
  { value: '0-5', label: '0–5', hint: 'Quiet over', range: 'Low scoring' },
  { value: '6-10', label: '6–10', hint: 'Balanced over', range: 'Average scoring' },
  { value: '11+', label: '11+', hint: 'Big over', range: 'High scoring' },
];

function LockIcon() {
  return (
    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
    </svg>
  );
}

export default function PredictionPanel({
  matchId,
  scoreboard,
  user,
  token,
  myPredictions,
  lockedOvers,
  onPredictionCreated,
}) {
  const maxOvers = scoreboard?.maxOvers ?? 20;
  const currentInnings = scoreboard?.currentInnings ?? 1;
  const activeOverNumber = useMemo(() => {
    const legalBalls = scoreboard?.legalBalls ?? 0;
    return Math.min(maxOvers, Math.floor(legalBalls / 6) + 1);
  }, [scoreboard, maxOvers]);

  const currentOverStarted = useMemo(() => {
    const key = `${currentInnings}:${activeOverNumber}`;
    if (lockedOvers.has(key)) return true;
    const ballsInOver = (scoreboard?.legalBalls ?? 0) % 6;
    const lastBall = scoreboard?.lastBall;
    if (lastBall && lastBall.innings === currentInnings && lastBall.overNumber === activeOverNumber) {
      return true;
    }
    return ballsInOver > 0;
  }, [scoreboard, currentInnings, activeOverNumber, lockedOvers]);

  const defaultTargetOver = currentOverStarted
    ? Math.min(maxOvers, activeOverNumber + 1)
    : activeOverNumber;

  const [selectedOver, setSelectedOver] = useState(defaultTargetOver);
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    setSelectedOver((prev) =>
      prev < defaultTargetOver || prev > maxOvers ? defaultTargetOver : prev
    );
  }, [defaultTargetOver, maxOvers]);

  const targetKey = `${currentInnings}:${selectedOver}`;
  const existingPrediction = myPredictions.find(
    (p) => p.innings === currentInnings && p.overNumber === selectedOver
  );
  const isOverLocked =
    lockedOvers.has(targetKey) ||
    selectedOver < activeOverNumber ||
    (selectedOver === activeOverNumber && currentOverStarted) ||
    scoreboard?.status === 'INNINGS_BREAK' ||
    scoreboard?.status === 'COMPLETED';

  const isFan = user?.role === 'FAN';
  const controlsDisabled =
    !user || !isFan || Boolean(existingPrediction) || isOverLocked || submitting;

  async function handleSubmit() {
    if (controlsDisabled) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const data = await api.submitPrediction(
        matchId,
        { innings: currentInnings, over: selectedOver, bucket: selectedBucket },
        token
      );
      onPredictionCreated(data.prediction);
      setFeedback({
        type: 'success',
        text: `Prediction submitted for Innings ${currentInnings}, Over ${selectedOver}: ${selectedBucket} runs.`,
      });
    } catch (err) {
      setFeedback({
        type: err.status === 409 ? 'locked' : 'error',
        text: err.message || 'Could not submit prediction',
      });
    } finally {
      setSubmitting(false);
    }
  }

  const activeBucket = existingPrediction?.bucket ?? selectedBucket;

  return (
    <section className="rounded-2xl border border-white/10 bg-[#111827] p-5 shadow-lg">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white">Over Prediction</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Innings {currentInnings} · Current Over {activeOverNumber}
          </p>
          <div className="mt-1.5 flex gap-1.5">
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
              Exact: 10 pts
            </span>
            <span className="rounded-full bg-slate-700/60 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
              Adjacent: 3 pts
            </span>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-400">
          <span>Target over</span>
          <select
            value={selectedOver}
            onChange={(e) => { setSelectedOver(Number(e.target.value)); setFeedback(null); }}
            className="rounded-xl border border-white/10 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-white focus:border-emerald-500 focus:outline-none"
          >
            {Array.from({ length: maxOvers }, (_, i) => i + 1).map((over) => (
              <option key={over} value={over} disabled={over < defaultTargetOver}>
                Over {over}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Lock banner */}
      {isOverLocked && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-slate-700/60 bg-slate-800/50 px-3 py-2.5 text-xs text-slate-400">
          <LockIcon />
          <span>Predictions are locked for Over {selectedOver}.</span>
        </div>
      )}

      {/* Bucket cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        {BUCKETS.map((bucket) => {
          const active = activeBucket === bucket.value;
          return (
            <button
              key={bucket.value}
              type="button"
              disabled={controlsDisabled}
              onClick={() => setSelectedBucket(bucket.value)}
              className={`group relative rounded-xl border p-4 text-left transition-all duration-150 ${
                active
                  ? 'border-emerald-400/70 bg-emerald-500/10 shadow-[0_0_16px_rgba(16,185,129,0.15)]'
                  : 'border-white/10 bg-slate-950/60 hover:border-emerald-500/40 hover:shadow-[0_0_12px_rgba(16,185,129,0.08)]'
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {active && (
                <span className="absolute right-3 top-3 h-2 w-2 rounded-full bg-emerald-400" />
              )}
              <div className="text-sm font-bold text-white">{bucket.label} runs</div>
              <div className="mt-0.5 text-xs font-medium text-emerald-400">{bucket.hint}</div>
              <div className="mt-1.5 inline-block rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                {bucket.range}
              </div>
            </button>
          );
        })}
      </div>

      {/* Footer */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs">
          {!user && (
            <span className="text-slate-400">Sign in as a fan to submit predictions.</span>
          )}
          {user && !isFan && (
            <span className="text-amber-300">Admin accounts cannot submit predictions.</span>
          )}
          {user && isFan && existingPrediction && (
            <span className="text-emerald-300">
              Submitted <strong>{existingPrediction.bucket}</strong> for Over {selectedOver}
              {existingPrediction.points !== null
                ? ` · Settled: ${existingPrediction.points} pts`
                : ' · Waiting for over completion'}
            </span>
          )}
        </div>

        {isOverLocked || existingPrediction ? (
          <button
            type="button"
            disabled
            className="flex cursor-not-allowed items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-500"
          >
            <LockIcon />
            {existingPrediction ? 'Prediction Submitted' : 'Over Locked'}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSubmit}
            disabled={controlsDisabled}
            className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting ? 'Submitting…' : `Predict ${selectedBucket}`}
          </button>
        )}
      </div>

      {feedback && (
        <p
          role="status"
          className={`mt-3 rounded-xl px-3 py-2 text-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-500/15 text-emerald-300'
              : feedback.type === 'locked'
              ? 'bg-amber-500/15 text-amber-200'
              : 'bg-rose-500/15 text-rose-300'
          }`}
        >
          {feedback.text}
        </p>
      )}
    </section>
  );
}
