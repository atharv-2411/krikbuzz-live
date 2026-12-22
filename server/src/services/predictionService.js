import { prisma, withTransaction } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import {
  apiBucketToDb,
  calculateOverRuns,
  calculatePredictionPoints,
  dbBucketToApi,
  PREDICTION_POINTS,
  runsToBucket,
  shouldSettleOver,
} from '../utils/predictions.js';
import {
  DEFAULT_MAX_OVERS,
  getActiveCycleStartInnings,
} from '../utils/scoreboard.js';

function formatPrediction(record) {
  return {
    id: record.id,
    userId: record.userId,
    matchId: record.matchId,
    innings: record.innings,
    over: record.overNumber,
    overNumber: record.overNumber,
    bucket: dbBucketToApi(record.bucket),
    points: record.points,
    status: record.points === null ? 'pending' : 'settled',
    createdAt: record.createdAt,
  };
}

/**
 * Computes deterministic match leaderboard strictly from settled predictions.
 * Never exposes passwordHash, email, role, or token data.
 */
export async function computeLeaderboardFromDb(matchId, db = prisma) {
  const predictions = await db.prediction.findMany({
    where: { matchId },
    select: {
      userId: true,
      points: true,
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  const statsByUser = new Map();

  for (const pred of predictions) {
    let entry = statsByUser.get(pred.userId);
    if (!entry) {
      entry = {
        userId: pred.userId,
        name: pred.user?.name || 'Fan',
        totalPoints: 0,
        predictionsSubmitted: 0,
        settledPredictions: 0,
        correctPredictions: 0,
      };
      statsByUser.set(pred.userId, entry);
    }

    entry.predictionsSubmitted += 1;

    if (pred.points !== null && pred.points !== undefined) {
      entry.settledPredictions += 1;
      entry.totalPoints += pred.points;
      if (pred.points === PREDICTION_POINTS.EXACT) {
        entry.correctPredictions += 1;
      }
    }
  }

  // Only include users with at least one settled prediction; empty when none settled.
  const ranked = [...statsByUser.values()]
    .filter((entry) => entry.settledPredictions > 0)
    .sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.correctPredictions !== a.correctPredictions) {
        return b.correctPredictions - a.correctPredictions;
      }
      if (a.predictionsSubmitted !== b.predictionsSubmitted) {
        return a.predictionsSubmitted - b.predictionsSubmitted;
      }
      const nameCompare = a.name.localeCompare(b.name);
      if (nameCompare !== 0) return nameCompare;
      return a.userId.localeCompare(b.userId);
    })
    .map((entry, idx) => ({
      rank: idx + 1,
      userId: entry.userId,
      name: entry.name,
      totalPoints: entry.totalPoints,
      predictionsSubmitted: entry.predictionsSubmitted,
      correctPredictions: entry.correctPredictions,
    }));

  return ranked;
}

export async function getMatchLeaderboard(matchId, db = prisma) {
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  return computeLeaderboardFromDb(matchId, db);
}

export async function getUserPredictions(matchId, userId, db = prisma) {
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const rows = await db.prediction.findMany({
    where: { matchId, userId },
    orderBy: [{ innings: 'desc' }, { overNumber: 'desc' }],
  });

  return rows.map(formatPrediction);
}

/**
 * Submits a fan prediction inside a row-locked transaction so locking against the
 * first persisted delivery of the over is concurrency-safe.
 */
export async function submitPrediction(
  { matchId, userId, innings, over, bucket, maxOvers = DEFAULT_MAX_OVERS },
  db = prisma
) {
  const dbBucket = apiBucketToDb(bucket);
  if (!dbBucket) {
    throw new AppError(400, 'bucket must be one of: 0-5, 6-10, 11+');
  }

  if (!Number.isInteger(over) || over < 1 || over > maxOvers) {
    throw new AppError(400, `over must be between 1 and ${maxOvers}`);
  }

  try {
    return await withTransaction(
      async (tx) => {
        // Lock the Match row identically to appendBall() to prevent race with first ball of over.
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;
        }

        const match = await tx.match.findUnique({ where: { id: matchId } });
        if (!match) {
          throw new AppError(404, 'Match not found');
        }

        const cycleStart = getActiveCycleStartInnings(match.currentInnings);
        const maxAllowedInnings = cycleStart + 1;

        if (innings > maxAllowedInnings) {
          throw new AppError(400, 'Invalid innings for the current match cycle');
        }

        if (innings < match.currentInnings) {
          throw new AppError(409, 'This innings has already ended');
        }

        if (
          innings === match.currentInnings &&
          (match.status === 'INNINGS_BREAK' || match.status === 'COMPLETED')
        ) {
          throw new AppError(409, 'Predictions are closed for this completed innings');
        }

        // Persisted deliveries are the authoritative lock signal.
        const firstBallOfOver = await tx.ball.findFirst({
          where: {
            matchId,
            innings,
            overNumber: over,
          },
          select: { id: true },
        });

        if (firstBallOfOver) {
          throw new AppError(
            409,
            'Predictions are locked because this over has already started'
          );
        }

        const existing = await tx.prediction.findUnique({
          where: {
            userId_matchId_innings_overNumber: {
              userId,
              matchId,
              innings,
              overNumber: over,
            },
          },
          select: { id: true },
        });

        if (existing) {
          throw new AppError(
            409,
            'You have already submitted a prediction for this over'
          );
        }

        const created = await tx.prediction.create({
          data: {
            userId,
            matchId,
            innings,
            overNumber: over,
            bucket: dbBucket,
            // Server always initializes points to null; client cannot supply points.
            points: null,
          },
        });

        return formatPrediction(created);
      },
      { maxWait: 5000, timeout: 10000 },
      db
    );
  } catch (err) {
    if (err?.code === 'P2002') {
      throw new AppError(
        409,
        'You have already submitted a prediction for this over'
      );
    }
    throw err;
  }
}

/**
 * Transactionally settles all unsettled predictions for an over.
 * Uses Match row locking + conditional `points: null` update to prevent double-awarding.
 */
export async function settleOverPredictions(
  matchId,
  innings,
  overNumber,
  db = prisma
) {
  return withTransaction(
    async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;
      }

      const overBalls = await tx.ball.findMany({
        where: {
          matchId,
          innings,
          overNumber,
        },
        orderBy: { seq: 'asc' },
      });

      const actualRuns = calculateOverRuns(overBalls);
      const actualBucket = runsToBucket(actualRuns);

      const pending = await tx.prediction.findMany({
        where: {
          matchId,
          innings,
          overNumber,
          points: null,
        },
      });

      if (pending.length === 0) {
        return {
          settled: false,
          matchId,
          innings,
          overNumber,
          actualRuns,
          actualBucket,
          results: [],
          leaderboard: null,
        };
      }

      const results = [];
      for (const pred of pending) {
        const apiBucket = dbBucketToApi(pred.bucket);
        const points = calculatePredictionPoints(apiBucket, actualRuns);

        const updated = await tx.prediction.updateMany({
          where: {
            id: pred.id,
            points: null,
          },
          data: { points },
        });

        if (updated.count === 1) {
          results.push({
            predictionId: pred.id,
            userId: pred.userId,
            bucket: apiBucket,
            points,
          });
        }
      }

      if (results.length === 0) {
        return {
          settled: false,
          matchId,
          innings,
          overNumber,
          actualRuns,
          actualBucket,
          results: [],
          leaderboard: null,
        };
      }

      const leaderboard = await computeLeaderboardFromDb(matchId, tx);

      return {
        settled: true,
        matchId,
        innings,
        overNumber,
        actualRuns,
        actualBucket,
        results,
        leaderboard,
      };
    },
    { maxWait: 5000, timeout: 10000 },
    db
  );
}

/**
 * Post-persistence hook invoked strictly after a delivery transaction commits.
 * Emits prediction_locked on the first ball of an over, and settles/broadcasts
 * prediction_settled + leaderboard_updated when an over completes or innings ends.
 */
export async function handleBallPredictionLifecycle(
  { ball, match },
  { db = prisma, wsHub = null } = {}
) {
  const events = [];
  if (!ball || !match) return events;

  const maybeFirstBall = ball.ballNumber <= 1;
  const maybeSettlement =
    (ball.isLegal === true && ball.ballNumber >= 6) ||
    match.status === 'INNINGS_BREAK' ||
    match.status === 'COMPLETED';

  if (!maybeFirstBall && !maybeSettlement) {
    return events;
  }

  const overBalls = await db.ball.findMany({
    where: {
      matchId: ball.matchId,
      innings: ball.innings,
      overNumber: ball.overNumber,
    },
    orderBy: { seq: 'asc' },
  });

  if (overBalls.length === 1) {
    const lockedEvent = {
      type: 'prediction_locked',
      matchId: ball.matchId,
      innings: ball.innings,
      over: ball.overNumber,
      overNumber: ball.overNumber,
    };
    events.push(lockedEvent);
    wsHub?.broadcastEvent(ball.matchId, lockedEvent);
  }

  if (shouldSettleOver(overBalls, match.status)) {
    const settlement = await settleOverPredictions(
      ball.matchId,
      ball.innings,
      ball.overNumber,
      db
    );

    if (settlement.settled) {
      const settledEvent = {
        type: 'prediction_settled',
        matchId: settlement.matchId,
        innings: settlement.innings,
        over: settlement.overNumber,
        overNumber: settlement.overNumber,
        actualRuns: settlement.actualRuns,
        actualBucket: settlement.actualBucket,
        settledCount: settlement.results.length,
        results: settlement.results,
      };
      const leaderboardEvent = {
        type: 'leaderboard_updated',
        matchId: settlement.matchId,
        leaderboard: settlement.leaderboard,
      };
      events.push(settledEvent, leaderboardEvent);
      wsHub?.broadcastEvent(settlement.matchId, settledEvent);
      wsHub?.broadcastEvent(settlement.matchId, leaderboardEvent);
    }
  }

  return events;
}
