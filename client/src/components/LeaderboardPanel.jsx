const RANK_STYLES = [
  { badge: 'bg-yellow-400/20 text-yellow-300 ring-1 ring-yellow-400/40', label: '🥇' },
  { badge: 'bg-slate-400/20 text-slate-300 ring-1 ring-slate-400/40', label: '🥈' },
  { badge: 'bg-amber-700/20 text-amber-400 ring-1 ring-amber-600/40', label: '🥉' },
];

export default function LeaderboardPanel({ leaderboard, loading }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-[#111827] p-5 shadow-lg lg:sticky lg:top-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-base font-bold text-white">Leaderboard</h2>
        <span className="flex items-center gap-1.5 text-xs text-slate-400">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          Live updates
        </span>
      </div>

      {loading ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : leaderboard.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-700 p-4 text-center text-xs text-slate-400">
          No settled predictions yet. Submit before the next over starts!
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs uppercase tracking-wider text-slate-500">
                <th className="pb-2 pr-3">Rank</th>
                <th className="pb-2 pr-3">Fan</th>
                <th className="pb-2 pr-3 text-right tabular-nums">Pts</th>
                <th className="pb-2 pr-3 text-right tabular-nums">Sub</th>
                <th className="pb-2 text-right tabular-nums">✓</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((entry, idx) => {
                const rankStyle = RANK_STYLES[idx];
                return (
                  <tr
                    key={entry.userId}
                    className={`border-b border-white/5 last:border-b-0 transition-colors hover:bg-white/5 ${
                      idx % 2 === 0 ? '' : 'bg-white/[0.02]'
                    }`}
                  >
                    <td className="py-2.5 pr-3">
                      {rankStyle ? (
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold ${rankStyle.badge}`}>
                          {rankStyle.label}
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-slate-400">#{entry.rank}</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-white">{entry.name}</td>
                    <td className="py-2.5 pr-3 text-right font-bold tabular-nums text-emerald-400">
                      {entry.totalPoints}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-slate-400">
                      {entry.predictionsSubmitted}
                    </td>
                    <td className="py-2.5 text-right tabular-nums text-slate-300">
                      {entry.correctPredictions}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
