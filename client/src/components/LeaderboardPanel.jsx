export default function LeaderboardPanel({ leaderboard, loading }) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-bold text-white">Leaderboard</h2>
        <span className="text-xs text-slate-400">Live updates</span>
      </div>

      {loading ? (
        <p className="text-sm text-slate-400">Loading leaderboard...</p>
      ) : leaderboard.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-700 p-4 text-center text-sm text-slate-400">
          No settled predictions yet. Submit a prediction before the next over starts!
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-3">Rank</th>
                <th className="py-2 pr-3">Fan</th>
                <th className="py-2 pr-3 text-right">Points</th>
                <th className="py-2 pr-3 text-right">Submitted</th>
                <th className="py-2 text-right">Exact</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((entry) => (
                <tr
                  key={entry.userId}
                  className="border-b border-slate-800/60 text-slate-200 last:border-b-0"
                >
                  <td className="py-2.5 pr-3 font-bold text-emerald-400">#{entry.rank}</td>
                  <td className="py-2.5 pr-3 font-medium text-white">{entry.name}</td>
                  <td className="py-2.5 pr-3 text-right font-bold">{entry.totalPoints}</td>
                  <td className="py-2.5 pr-3 text-right text-slate-400">
                    {entry.predictionsSubmitted}
                  </td>
                  <td className="py-2.5 text-right text-slate-300">
                    {entry.correctPredictions}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
