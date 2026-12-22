import { prisma } from '../config/db.js';
import {
  getBallsSince,
  getMatchWithScoreboard,
  listMatches,
} from '../services/matchService.js';
import { AppError, formatZodError } from '../utils/errors.js';
import { matchIdSchema, sinceQuerySchema } from '../utils/validation.js';

export function createMatchController(db = prisma) {
  return {
    async listMatches(_req, res, next) {
      try {
        const matches = await listMatches(db);
        return res.status(200).json({ matches });
      } catch (err) {
        return next(err);
      }
    },

    async getMatch(req, res, next) {
      try {
        const parsedId = matchIdSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedId.error));
        }

        const match = await getMatchWithScoreboard(parsedId.data, db);
        return res.status(200).json({ match });
      } catch (err) {
        return next(err);
      }
    },

    async getScoreboard(req, res, next) {
      try {
        const parsedId = matchIdSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedId.error));
        }

        const match = await getMatchWithScoreboard(parsedId.data, db);
        return res.status(200).json({ scoreboard: match.scoreboard });
      } catch (err) {
        return next(err);
      }
    },

    async getBalls(req, res, next) {
      try {
        const parsedId = matchIdSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedId.error));
        }

        const parsedSince = sinceQuerySchema.safeParse(req.query.since);
        if (!parsedSince.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedSince.error));
        }

        const balls = await getBallsSince(parsedId.data, parsedSince.data, db);
        return res.status(200).json({ balls });
      } catch (err) {
        return next(err);
      }
    },
  };
}
