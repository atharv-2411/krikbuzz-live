export const DEFAULT_MAX_OVERS = 20;

const NON_BOWLER_WICKET_TYPES = new Set([
  'RUN_OUT',
  'RETIRED_OUT',
  'OBSTRUCTING_FIELD',
]);

/**
 * Formats a count of legal deliveries as standard cricket overs notation (e.g. 6 -> "1.0", 14 -> "2.2").
 */
export function formatOvers(legalBalls) {
  const safeBalls = Math.max(0, Number(legalBalls) || 0);
  const completedOvers = Math.floor(safeBalls / 6);
  const remainder = safeBalls % 6;
  return `${completedOvers}.${remainder}`;
}

/**
 * Calculates run rate (runs per 6 legal deliveries) rounded to 2 decimals.
 */
export function calculateRunRate(totalRuns, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((totalRuns * 6) / legalBalls).toFixed(2));
}

/**
 * Returns the starting innings number for the active 2-innings match cycle.
 * Cycles keep historical balls intact: (1,2), (3,4), (5,6), ...
 */
export function getActiveCycleStartInnings(currentInnings) {
  const innings = Math.max(1, Number(currentInnings) || 1);
  return innings % 2 === 1 ? innings : innings - 1;
}

/**
 * Derives an exact innings scoreboard strictly from persisted Ball records.
 */
export function calculateInningsScoreboard(balls, inningsNumber) {
  const inningsBalls = balls
    .filter((ball) => ball.innings === inningsNumber)
    .sort((a, b) => a.seq - b.seq);

  let batRuns = 0;
  let extras = 0;
  let wickets = 0;
  let bowlerWickets = 0;
  let legalBalls = 0;
  const extrasBreakdown = {
    wide: 0,
    noBall: 0,
    bye: 0,
    legBye: 0,
    penalty: 0,
  };

  for (const ball of inningsBalls) {
    const ballRuns = Number(ball.runs) || 0;
    const ballExtras = Number(ball.extras) || 0;
    const ballWickets = Number(ball.wickets) || 0;

    batRuns += ballRuns;
    extras += ballExtras;
    wickets += ballWickets;

    if (ballWickets > 0 && !NON_BOWLER_WICKET_TYPES.has(ball.wicketType)) {
      bowlerWickets += ballWickets;
    }

    if (ball.isLegal === true) {
      legalBalls += 1;
    }

    if (ballExtras > 0) {
      switch (ball.extraType) {
        case 'WIDE':
          extrasBreakdown.wide += ballExtras;
          break;
        case 'NO_BALL':
          extrasBreakdown.noBall += ballExtras;
          break;
        case 'BYE':
          extrasBreakdown.bye += ballExtras;
          break;
        case 'LEG_BYE':
          extrasBreakdown.legBye += ballExtras;
          break;
        case 'PENALTY':
          extrasBreakdown.penalty += ballExtras;
          break;
        default:
          break;
      }
    }
  }

  const totalRuns = batRuns + extras;
  const lastBall = inningsBalls.length > 0 ? inningsBalls[inningsBalls.length - 1] : null;

  return {
    innings: inningsNumber,
    batRuns,
    extras,
    extrasBreakdown,
    totalRuns,
    wickets,
    bowlerWickets,
    legalBalls,
    totalDeliveries: inningsBalls.length,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
    currentOver: Math.floor(legalBalls / 6) + 1,
    ballsInOver: legalBalls % 6,
    lastSeq: lastBall ? lastBall.seq : 0,
    lastBall,
  };
}

/**
 * Derives a full match scoreboard from persisted Ball records for the active innings cycle.
 */
export function calculateMatchScoreboard(match, balls, options = {}) {
  const maxOvers = options.maxOvers ?? DEFAULT_MAX_OVERS;
  const maxLegalBalls = maxOvers * 6;
  const currentInnings = Math.max(1, Number(match?.currentInnings) || 1);
  const cycleStart = getActiveCycleStartInnings(currentInnings);

  const cycleInningsSet = new Set([cycleStart, currentInnings]);
  for (const ball of balls) {
    if (ball.innings >= cycleStart) {
      cycleInningsSet.add(ball.innings);
    }
  }

  const sortedInningsNumbers = [...cycleInningsSet].sort((a, b) => a - b);
  const innings = sortedInningsNumbers.map((inningsNumber) =>
    calculateInningsScoreboard(balls, inningsNumber)
  );

  const currentScore =
    innings.find((item) => item.innings === currentInnings) ??
    innings[innings.length - 1];

  const firstInningsInCycle = innings.find((item) => item.innings === cycleStart);
  const isSecondInningsOfCycle = currentInnings === cycleStart + 1;

  let target = null;
  let requiredRuns = null;
  let requiredRunRate = null;

  if (isSecondInningsOfCycle && firstInningsInCycle) {
    target = firstInningsInCycle.totalRuns + 1;
    requiredRuns = Math.max(0, target - currentScore.totalRuns);
    const remainingBalls = Math.max(0, maxLegalBalls - currentScore.legalBalls);
    requiredRunRate =
      requiredRuns > 0 && remainingBalls > 0
        ? calculateRunRate(requiredRuns, remainingBalls)
        : 0;
  }

  const overallLastSeq = balls.reduce(
    (max, ball) => (ball.seq > max ? ball.seq : max),
    0
  );

  return {
    matchId: match.id,
    title: match.title,
    status: match.status,
    currentInnings,
    cycleStartInnings: cycleStart,
    maxOvers,
    lastSeq: overallLastSeq,
    totalRuns: currentScore.totalRuns,
    batRuns: currentScore.batRuns,
    extras: currentScore.extras,
    extrasBreakdown: currentScore.extrasBreakdown,
    wickets: currentScore.wickets,
    bowlerWickets: currentScore.bowlerWickets,
    legalBalls: currentScore.legalBalls,
    totalDeliveries: currentScore.totalDeliveries,
    overs: currentScore.overs,
    runRate: currentScore.runRate,
    target,
    requiredRuns,
    requiredRunRate,
    lastBall: currentScore.lastBall,
    innings,
  };
}
