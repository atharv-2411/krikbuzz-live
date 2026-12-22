import { useCallback, useEffect, useRef, useState } from 'react';
import { api, buildWsUrl } from './api.js';
import AuthBar from './components/AuthBar.jsx';
import LeaderboardPanel from './components/LeaderboardPanel.jsx';
import PredictionPanel from './components/PredictionPanel.jsx';

const MATCH_ID = 'demo';
const TOKEN_STORAGE_KEY = 'krikbuzz_auth_token';

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_STORAGE_KEY) || '');
  const [user, setUser] = useState(null);
  const [scoreboard, setScoreboard] = useState(null);
  const [leaderboard, setLeaderboard] = useState([]);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(true);
  const [myPredictions, setMyPredictions] = useState([]);
  const [lockedOvers, setLockedOvers] = useState(() => new Set());
  const [wsStatus, setWsStatus] = useState('connecting');
  const [scoreboardReady, setScoreboardReady] = useState(false);
  const [error, setError] = useState('');
  const lastSeqRef = useRef(0);

  const loadScoreboard = useCallback(async () => {
    try {
      const data = await api.getScoreboard(MATCH_ID);
      setScoreboard(data.scoreboard);
      lastSeqRef.current = Math.max(lastSeqRef.current, data.scoreboard?.lastSeq ?? 0);
      setError('');
    } catch (err) {
      setError(err.message || 'Unable to load scoreboard');
    } finally {
      setScoreboardReady(true);
    }
  }, []);

  const loadLeaderboard = useCallback(async () => {
    try {
      const data = await api.getLeaderboard(MATCH_ID);
      setLeaderboard(data.leaderboard || []);
    } catch {
      // Keep prior leaderboard visible during transient network blips.
    } finally {
      setLoadingLeaderboard(false);
    }
  }, []);

  const loadMyPredictions = useCallback(async (authToken) => {
    if (!authToken) {
      setMyPredictions([]);
      return;
    }
    try {
      const data = await api.getMyPredictions(MATCH_ID, authToken);
      setMyPredictions(data.predictions || []);
    } catch {
      setMyPredictions([]);
    }
  }, []);

  // Restore auth session when a stored JWT exists.
  useEffect(() => {
    if (!token) {
      setUser(null);
      setMyPredictions([]);
      return;
    }

    api
      .me(token)
      .then((data) => {
        setUser(data.user);
        return loadMyPredictions(token);
      })
      .catch(() => {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        setToken('');
        setUser(null);
        setMyPredictions([]);
      });
  }, [token, loadMyPredictions]);

  // Initial scoreboard & leaderboard load.
  useEffect(() => {
    loadScoreboard();
    loadLeaderboard();
  }, [loadScoreboard, loadLeaderboard]);

  // Native WebSocket connection with sequence replay and live prediction events.
  useEffect(() => {
    if (!scoreboardReady) return undefined;

    let ws;
    let reconnectTimer;
    let scoreboardTimer;
    let cancelled = false;

    function scheduleScoreboardRefresh() {
      if (scoreboardTimer) return;
      scoreboardTimer = setTimeout(() => {
        scoreboardTimer = null;
        loadScoreboard();
      }, 150);
    }

    function connect() {
      if (cancelled) return;
      setWsStatus('connecting');
      const since = lastSeqRef.current;
      ws = new WebSocket(buildWsUrl(MATCH_ID, since));

      ws.onopen = () => {
        if (!cancelled) setWsStatus('connected');
      };

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          if (msg.seq > lastSeqRef.current) {
            lastSeqRef.current = msg.seq;
            scheduleScoreboardRefresh();
          }
          if (msg.ball) {
            setLockedOvers((prev) => {
              const key = `${msg.ball.innings}:${msg.ball.overNumber}`;
              if (prev.has(key)) return prev;
              const next = new Set(prev);
              next.add(key);
              return next;
            });
          }
        } else if (msg.type === 'prediction_locked') {
          const key = `${msg.innings}:${msg.overNumber ?? msg.over}`;
          setLockedOvers((prev) => {
            if (prev.has(key)) return prev;
            const next = new Set(prev);
            next.add(key);
            return next;
          });
        } else if (msg.type === 'prediction_settled') {
          if (Array.isArray(msg.results) && msg.results.length > 0) {
            setMyPredictions((prev) =>
              prev.map((pred) => {
                const match = msg.results.find((r) => r.predictionId === pred.id);
                return match
                  ? { ...pred, points: match.points, status: 'settled' }
                  : pred;
              })
            );
          }
        } else if (msg.type === 'leaderboard_updated' && Array.isArray(msg.leaderboard)) {
          setLeaderboard(msg.leaderboard);
          setLoadingLeaderboard(false);
        }
      };

      ws.onclose = () => {
        if (!cancelled) {
          setWsStatus('reconnecting');
          reconnectTimer = setTimeout(connect, 2000);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    return () => {
      cancelled = true;
      clearTimeout(reconnectTimer);
      clearTimeout(scoreboardTimer);
      ws?.close();
    };
  }, [scoreboardReady, loadScoreboard]);

  function handleAuthSuccess({ user: nextUser, token: nextToken }) {
    localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
    setToken(nextToken);
    setUser(nextUser);
    loadMyPredictions(nextToken);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken('');
    setUser(null);
    setMyPredictions([]);
  }

  function handlePredictionCreated(prediction) {
    setMyPredictions((prev) => [prediction, ...prev]);
  }

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-6 text-slate-100 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Krikbuzz Live
            </h1>
            <p className="text-xs text-slate-400">
              {scoreboard?.title || 'Live Match Centre'} · Predictions &amp; Leaderboard
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
              wsStatus === 'connected'
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-amber-500/15 text-amber-200'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                wsStatus === 'connected' ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            {wsStatus === 'connected' ? 'Live' : 'Reconnecting'}
          </span>
        </header>

        <AuthBar user={user} onAuthSuccess={handleAuthSuccess} onLogout={handleLogout} />

        {error && (
          <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </p>
        )}

        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg">
          {scoreboard ? (
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div>
                <div className="text-xs uppercase tracking-wider text-slate-400">
                  Innings {scoreboard.currentInnings} · {scoreboard.status}
                </div>
                <div className="mt-1 text-4xl font-extrabold text-white">
                  {scoreboard.totalRuns}/{scoreboard.wickets}
                  <span className="ml-3 text-lg font-medium text-slate-400">
                    ({scoreboard.overs} ov)
                  </span>
                </div>
              </div>
              <div className="flex gap-5 text-sm">
                <div>
                  <div className="text-xs text-slate-400">Run Rate</div>
                  <div className="font-bold text-white">{scoreboard.runRate}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Extras</div>
                  <div className="font-bold text-white">{scoreboard.extras}</div>
                </div>
                {scoreboard.target !== null && (
                  <div>
                    <div className="text-xs text-slate-400">Target</div>
                    <div className="font-bold text-emerald-400">{scoreboard.target}</div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-400">Loading live scoreboard...</p>
          )}
        </section>

        <div className="grid gap-5 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <PredictionPanel
              matchId={MATCH_ID}
              scoreboard={scoreboard}
              user={user}
              token={token}
              myPredictions={myPredictions}
              lockedOvers={lockedOvers}
              onPredictionCreated={handlePredictionCreated}
            />
          </div>
          <div>
            <LeaderboardPanel leaderboard={leaderboard} loading={loadingLeaderboard} />
          </div>
        </div>
      </div>
    </main>
  );
}
