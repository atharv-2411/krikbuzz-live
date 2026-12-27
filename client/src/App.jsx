import { useCallback, useEffect, useRef, useState } from 'react';
import { api, buildWsUrl } from './api.js';
import AuthModal from './components/AuthModal.jsx';
import AskPanel from './components/AskPanel.jsx';
import BallFeed from './components/BallFeed.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import LeaderboardPanel from './components/LeaderboardPanel.jsx';
import PredictionPanel from './components/PredictionPanel.jsx';

const MATCH_ID = 'demo';
const TOKEN_STORAGE_KEY = 'krikbuzz_auth_token';

const TABS = [
  { id: 'feed', label: 'Live Commentary' },
  { id: 'predict', label: 'Predictions' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask AI' },
];

function StatPill({ label, value, accent }) {
  return (
    <div className="rounded-xl border border-white/10 bg-black/25 px-3.5 py-2 text-center">
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`mt-0.5 text-sm font-bold tabular-nums sm:text-base ${accent ? 'text-emerald-400' : 'text-white'}`}>
        {value}
      </div>
    </div>
  );
}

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
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState('login');
  const [activeTab, setActiveTab] = useState('feed');
  const [unreadChat, setUnreadChat] = useState(false);
  const [incomingChatMessage, setIncomingChatMessage] = useState(null);
  const [latestBallSeq, setLatestBallSeq] = useState(0);
  const lastSeqRef = useRef(0);
  const activeTabRef = useRef('feed');

  useEffect(() => {
    activeTabRef.current = activeTab;
    if (activeTab === 'chat') {
      setUnreadChat(false);
    }
  }, [activeTab]);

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
    if (!authToken) { setMyPredictions([]); return; }
    try {
      const data = await api.getMyPredictions(MATCH_ID, authToken);
      setMyPredictions(data.predictions || []);
    } catch {
      setMyPredictions([]);
    }
  }, []);

  useEffect(() => {
    if (!token) { setUser(null); setMyPredictions([]); return; }
    api.me(token)
      .then((data) => { setUser(data.user); return loadMyPredictions(token); })
      .catch(() => {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        setToken(''); setUser(null); setMyPredictions([]);
      });
  }, [token, loadMyPredictions]);

  useEffect(() => {
    loadScoreboard();
    loadLeaderboard();
  }, [loadScoreboard, loadLeaderboard]);

  useEffect(() => {
    if (!scoreboardReady) return undefined;
    let ws, reconnectTimer, scoreboardTimer, cancelled = false;

    function scheduleScoreboardRefresh() {
      if (scoreboardTimer) return;
      scoreboardTimer = setTimeout(() => { scoreboardTimer = null; loadScoreboard(); }, 150);
    }

    function connect() {
      if (cancelled) return;
      setWsStatus('connecting');
      ws = new WebSocket(buildWsUrl(MATCH_ID, lastSeqRef.current));

      ws.onopen = () => { if (!cancelled) setWsStatus('connected'); };

      ws.onmessage = (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }

        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          if (msg.seq > lastSeqRef.current) {
            lastSeqRef.current = msg.seq;
            setLatestBallSeq(msg.seq);
            scheduleScoreboardRefresh();
          }
          if (msg.ball) {
            setLockedOvers((prev) => {
              const key = `${msg.ball.innings}:${msg.ball.overNumber}`;
              if (prev.has(key)) return prev;
              const next = new Set(prev); next.add(key); return next;
            });
          }
        } else if (msg.type === 'prediction_locked') {
          const key = `${msg.innings}:${msg.overNumber ?? msg.over}`;
          setLockedOvers((prev) => {
            if (prev.has(key)) return prev;
            const next = new Set(prev); next.add(key); return next;
          });
        } else if (msg.type === 'prediction_settled') {
          if (Array.isArray(msg.results) && msg.results.length > 0) {
            setMyPredictions((prev) =>
              prev.map((pred) => {
                const match = msg.results.find((r) => r.predictionId === pred.id);
                return match ? { ...pred, points: match.points, status: 'settled' } : pred;
              })
            );
          }
        } else if (msg.type === 'leaderboard_updated' && Array.isArray(msg.leaderboard)) {
          setLeaderboard(msg.leaderboard);
          setLoadingLeaderboard(false);
        } else if (msg.type === 'chat' && msg.message) {
          setIncomingChatMessage(msg.message);
          if (activeTabRef.current !== 'chat') {
            setUnreadChat(true);
          }
        }
      };

      ws.onclose = () => {
        if (!cancelled) { setWsStatus('reconnecting'); reconnectTimer = setTimeout(connect, 2000); }
      };
      ws.onerror = () => ws.close();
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
    setToken(nextToken); setUser(nextUser);
    loadMyPredictions(nextToken);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(''); setUser(null); setMyPredictions([]);
  }

  function handlePredictionCreated(prediction) {
    setMyPredictions((prev) => [prediction, ...prev]);
  }

  const matchTitle = scoreboard?.title || 'Live Match Centre';

  return (
    <div className="min-h-screen bg-[#0b0f17] text-slate-100">
      {/* ── Navbar ── */}
      <nav className="sticky top-0 z-40 border-b border-white/10 bg-[#0b0f17]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
          {/* Brand */}
          <div className="flex shrink-0 items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500 text-sm font-black text-slate-950">
              K
            </span>
            <span className="text-sm font-bold tracking-tight text-white">Krikbuzz Live</span>
          </div>

          {/* Match title — center */}
          <div className="hidden flex-1 text-center text-xs font-medium text-slate-400 sm:block">
            {matchTitle}
          </div>

          {/* Right side */}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {/* Live / Reconnecting badge */}
            <span
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                wsStatus === 'connected'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-200'
              }`}
            >
              <span className="relative flex h-2 w-2">
                {wsStatus === 'connected' && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                )}
                <span className={`relative inline-flex h-2 w-2 rounded-full ${wsStatus === 'connected' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              </span>
              {wsStatus === 'connected' ? 'LIVE' : 'Reconnecting'}
            </span>

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden text-xs font-semibold text-white sm:inline">{user.name}</span>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                  {user.role}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
                >
                  Log out
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setModalTab('login'); setModalOpen(true); }}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
                >
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => { setModalTab('signup'); setModalOpen(true); }}
                  className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
                >
                  Sign up
                </button>
              </div>
            )}
          </div>
        </div>
      </nav>

      {/* ── Main content ── */}
      <main className="mx-auto max-w-6xl px-4 py-6">
        {error && (
          <p className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </p>
        )}

        {/* ── Hero Scorecard ── */}
        <section className="mb-6 overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-slate-900 via-[#111827] to-emerald-950/35 shadow-xl">
          <div className="p-5 sm:p-6">
            {scoreboard ? (
              <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <div className="mb-3 flex flex-wrap items-center gap-2.5">
                    <h1 className="text-base font-bold text-white sm:text-lg">
                      Krikbuzz XI <span className="text-slate-500">vs</span> Challengers XI
                    </h1>
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                      Innings {scoreboard.currentInnings} · {scoreboard.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <span className="text-5xl font-extrabold tabular-nums leading-none text-white sm:text-6xl">
                      {scoreboard.totalRuns}/{scoreboard.wickets}
                    </span>
                    <span className="mb-1 text-xl font-semibold tabular-nums text-slate-400">
                      ({scoreboard.overs} ov)
                    </span>
                  </div>

                  {scoreboard.lastBall && (
                    <p className="mt-3 text-xs text-slate-300">
                      <span className="font-semibold text-slate-400">Last ball:</span>{' '}
                      Over {scoreboard.lastBall.overNumber}.{scoreboard.lastBall.ballNumber} ·{' '}
                      <span className="font-medium text-white">{scoreboard.lastBall.batsman}</span>{' '}
                      vs {scoreboard.lastBall.bowler} —{' '}
                      <span className="font-semibold text-emerald-300">
                        {scoreboard.lastBall.wickets > 0
                          ? `WICKET (${scoreboard.lastBall.wicketType})`
                          : scoreboard.lastBall.extras > 0
                          ? `${scoreboard.lastBall.extraType} (+${scoreboard.lastBall.extras + scoreboard.lastBall.runs})`
                          : `${scoreboard.lastBall.runs} run${scoreboard.lastBall.runs === 1 ? '' : 's'}`}
                      </span>
                    </p>
                  )}
                </div>

                {/* Stat pills */}
                <div className="flex flex-wrap gap-2.5 lg:justify-end">
                  <StatPill label="Run Rate" value={scoreboard.runRate} />
                  <StatPill label="Extras" value={scoreboard.extras} />
                  {scoreboard.target !== null && (
                    <>
                      <StatPill label="Target" value={scoreboard.target} accent />
                      <StatPill label="Need" value={`${scoreboard.requiredRuns} runs`} />
                      <StatPill label="Req. RR" value={scoreboard.requiredRunRate} />
                    </>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-400">Loading live scoreboard…</p>
            )}
          </div>
        </section>

        {/* ── Dashboard grid ── */}
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Standard tabbed match centre (keeps all panels mounted so no state is lost) */}
          <div className="lg:col-span-8">
            <div
              role="tablist"
              aria-label="Match Centre Sections"
              className="mb-4 flex gap-1.5 overflow-x-auto rounded-2xl border border-white/10 bg-[#111827] p-1.5"
            >
              {TABS.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative flex shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition sm:flex-1 sm:justify-center sm:text-sm ${
                      isActive
                        ? 'bg-emerald-500 text-slate-950 shadow'
                        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.id === 'chat' && unreadChat && !isActive && (
                      <span
                        aria-label="New chat messages"
                        className="h-2 w-2 rounded-full bg-emerald-400"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className={activeTab === 'feed' ? 'block' : 'hidden'}>
              <BallFeed matchId={MATCH_ID} newBallSeq={latestBallSeq} />
            </div>
            <div className={activeTab === 'predict' ? 'block' : 'hidden'}>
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
            <div className={activeTab === 'chat' ? 'block' : 'hidden'}>
              <ChatPanel
                matchId={MATCH_ID}
                token={token}
                user={user}
                incomingMessage={incomingChatMessage}
              />
            </div>
            <div className={activeTab === 'ask' ? 'block' : 'hidden'}>
              <AskPanel matchId={MATCH_ID} token={token} />
            </div>
          </div>

          {/* Right: Sticky leaderboard */}
          <div className="lg:col-span-4">
            <div className="lg:sticky lg:top-20">
              <LeaderboardPanel leaderboard={leaderboard} loading={loadingLeaderboard} />
            </div>
          </div>
        </div>
      </main>

      {/* ── Auth Modal ── */}
      <AuthModal
        open={modalOpen}
        defaultTab={modalTab}
        onClose={() => setModalOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
}
