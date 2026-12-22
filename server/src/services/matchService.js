import { prisma, withTransaction } from '../config/db.js';
import { getDemoMatchId } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import {
  calculateMatchScoreboard,
  getActiveCycleStartInnings,
} from '../utils/scoreboard.js';

export const DEFAULT_DEMO_MATCH_TITLE = 'Krikbuzz XI vs Challengers XI (Live Demo)';
const MAX_SEQ_RETRIES = 3;

export async function ensureDemoMatch(db = prisma, options = {}) {
  const id = options.matchId ?? getDemoMatchId();
  const title = options.title ?? DEFAULT_DEMO_MATCH_TITLE;

  // Empty update preserves existing status, currentInnings, and historical balls on restart.
  return db.match.upsert({
    where: { id },
    update: {},
    create: {
      id,
      title,
      status: 'LIVE',
      currentInnings: 1,
    },
  });
}

async function fetchActiveCycleBallsAndLastSeq(match, db) {
  const cycleStart = getActiveCycleStartInnings(match.currentInnings);
  const cycleBalls = await db.ball.findMany({
    where: {
      matchId: match.id,
      innings: { gte: cycleStart },
    },
    orderBy: { seq: 'asc' },
  });

  if (cycleBalls.length > 0) {
    return {
      cycleBalls,
      lastSeq: cycleBalls[cycleBalls.length - 1].seq,
    };
  }

  // Only query global latest seq when the active cycle has no deliveries yet.
  const latestBall = await db.ball.findFirst({
    where: { matchId: match.id },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  });

  return {
    cycleBalls,
    lastSeq: latestBall?.seq ?? 0,
  };
}

function buildMatchScoreboard(match, cycleBalls, lastSeq, options) {
  const scoreboard = calculateMatchScoreboard(match, cycleBalls, options);
  return {
    ...scoreboard,
    lastSeq: Math.max(scoreboard.lastSeq, lastSeq),
  };
}

export async function listMatches(db = prisma, options = {}) {
  const matches = await db.match.findMany({
    orderBy: { createdAt: 'asc' },
  });

  const enriched = await Promise.all(
    matches.map(async (match) => {
      const { cycleBalls, lastSeq } = await fetchActiveCycleBallsAndLastSeq(match, db);
      const scoreboard = buildMatchScoreboard(match, cycleBalls, lastSeq, options);
      return {
        ...match,
        scoreboard,
      };
    })
  );

  return enriched;
}

export async function getMatchWithScoreboard(matchId, db = prisma, options = {}) {
  const match = await db.match.findUnique({ where: { id: matchId } });
  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const { cycleBalls, lastSeq } = await fetchActiveCycleBallsAndLastSeq(match, db);
  const scoreboard = buildMatchScoreboard(match, cycleBalls, lastSeq, options);

  return {
    ...match,
    scoreboard,
  };
}

export async function getBallsSince(matchId, since = 0, db = prisma) {
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const balls = await db.ball.findMany({
    where: {
      matchId,
      seq: { gt: since },
    },
    orderBy: { seq: 'asc' },
  });

  return balls;
}

/**
 * Fetches a bounded batch of persisted balls strictly after `sinceSeq`, ordered ascending.
 * Used for paginated WebSocket replay without loading unbounded histories into memory.
 */
export async function getBallsBatch(
  matchId,
  sinceSeq = 0,
  limit = 100,
  db = prisma
) {
  return db.ball.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
    take: limit,
  });
}

/**
 * Persists a single delivery inside a concurrency-safe transaction with monotonically
 * increasing per-match sequence number.
 */
export async function appendBall(matchId, ballInput, db = prisma) {
  let attempt = 0;

  while (attempt < MAX_SEQ_RETRIES) {
    attempt += 1;

    try {
      return await withTransaction(
        async (tx) => {
          // Row-level lock on PostgreSQL serializes concurrent appends for the same match.
          if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;
          }

          const match = await tx.match.findUnique({ where: { id: matchId } });
          if (!match) {
            throw new AppError(404, 'Match not found');
          }

          const latest = await tx.ball.findFirst({
            where: { matchId },
            orderBy: { seq: 'desc' },
            select: { seq: true },
          });

          const nextSeq = (latest?.seq ?? 0) + 1;

          const ball = await tx.ball.create({
            data: {
              matchId,
              seq: nextSeq,
              innings: ballInput.innings,
              overNumber: ballInput.overNumber,
              ballNumber: ballInput.ballNumber,
              batsman: ballInput.batsman,
              bowler: ballInput.bowler,
              runs: ballInput.runs ?? 0,
              extras: ballInput.extras ?? 0,
              extraType: ballInput.extraType ?? 'NONE',
              wickets: ballInput.wickets ?? 0,
              wicketType: ballInput.wicketType ?? null,
              dismissedBatsman: ballInput.dismissedBatsman ?? null,
              isLegal: ballInput.isLegal ?? true,
              commentary: ballInput.commentary ?? null,
            },
          });

          let updatedMatch = match;
          const needsMatchUpdate =
            ballInput.matchUpdate &&
            Object.entries(ballInput.matchUpdate).some(
              ([key, value]) => match[key] !== value
            );
          if (needsMatchUpdate) {
            updatedMatch = await tx.match.update({
              where: { id: matchId },
              data: ballInput.matchUpdate,
            });
          }

          return { ball, match: updatedMatch };
        },
        { maxWait: 5000, timeout: 10000 },
        db
      );
    } catch (err) {
      if (err?.code === 'P2002' && attempt < MAX_SEQ_RETRIES) {
        continue;
      }
      throw err;
    }
  }

  throw new AppError(409, 'Failed to allocate unique ball sequence number');
}
