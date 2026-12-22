import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';

const BUCKETS = [
  { value: '0-5', label: '0–5 runs', hint: 'Quiet over' },
  { value: '6-10', label: '6–10 runs', hint: 'Balanced over' },
  { value: '11+', label: '11+ runs', hint: 'Big over' },
];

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
    if (
      lastBall &&
      lastBall.innings === currentInnings &&
      lastBall.overNumber === activeOverNumber
    ) {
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
        {
          innings: currentInnings,
          over: selectedOver,
          bucket: selectedBucket,
        },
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

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-white">Over Prediction</h2>
          <p className="text-xs text-slate-400">
            Innings {currentInnings} · Current Over {activeOverNumber} · Exact: 10 pts · Adjacent: 3 pts
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-300">
          <span>Target over</span>
          <select
            value={selectedOver}
            onChange={(e) => {
              setSelectedOver(Number(e.target.value));
              setFeedback(null);
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-semibold text-white"
          >
            {Array.from({ length: maxOvers }, (_, i) => i + 1).map((over) => (
              <option key={over} value={over} disabled={over < defaultTargetOver}>
                Over {over}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {BUCKETS.map((bucket) => {
          const active = (existingPrediction?.bucket ?? selectedBucket) === bucket.value;
          return (
            <button
              key={bucket.value}
              type="button"
              disabled={controlsDisabled}
              onClick={() => setSelectedBucket(bucket.value)}
              className={`rounded-xl border p-4 text-left transition ${
                active
                  ? 'border-emerald-400 bg-emerald-500/15 text-white'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500'
              } disabled:cursor-not-allowed disabled:opacity-55`}
            >
              <div className="text-base font-bold">{bucket.label}</div>
              <div className="mt-1 text-xs text-slate-400">{bucket.hint}</div>
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs">
          {!user && (
            <span className="text-slate-400">Sign in as a fan to submit predictions.</span>
          )}
          {user && !isFan && (
            <span className="text-amber-300">
              Admin accounts cannot submit predictions.
            </span>
          )}
          {user && isFan && existingPrediction && (
            <span className="text-emerald-300">
              Submitted <strong>{existingPrediction.bucket}</strong> for Over {selectedOver}
              {existingPrediction.points !== null
                ? ` · Settled: ${existingPrediction.points} pts`
                : ' · Waiting for over completion'}
            </span>
          )}
          {user && isFan && !existingPrediction && isOverLocked && (
            <span className="text-amber-300">
              Predictions are locked for Over {selectedOver}.
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={handleSubmit}
          disabled={controlsDisabled}
          className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {submitting
            ? 'Submitting...'
            : existingPrediction
            ? 'Prediction Submitted'
            : isOverLocked
            ? 'Over Locked'
            : `Predict ${selectedBucket}`}
        </button>
      </div>

      {feedback && (
        <p
          role="status"
          className={`mt-3 rounded-lg px-3 py-2 text-xs ${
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
