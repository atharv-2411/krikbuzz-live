import { prisma } from '../config/db.js';
import {
  getMatchLeaderboard,
  getUserPredictions,
  submitPrediction,
} from '../services/predictionService.js';
import { AppError, formatZodError } from '../utils/errors.js';
import { matchIdSchema, predictionSchema } from '../utils/validation.js';

export function createPredictionController(db = prisma) {
  return {
    async createPrediction(req, res, next) {
      try {
        const parsedId = matchIdSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedId.error));
        }

        const parsedBody = predictionSchema.safeParse(req.body);
        if (!parsedBody.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedBody.error));
        }

        const prediction = await submitPrediction(
          {
            matchId: parsedId.data,
            userId: req.user.id,
            innings: parsedBody.data.innings,
            over: parsedBody.data.over,
            bucket: parsedBody.data.bucket,
          },
          db
        );

        return res.status(201).json({ prediction });
      } catch (err) {
        return next(err);
      }
    },

    async getMyPredictions(req, res, next) {
      try {
        const parsedId = matchIdSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedId.error));
        }

        const predictions = await getUserPredictions(parsedId.data, req.user.id, db);
        return res.status(200).json({ predictions });
      } catch (err) {
        return next(err);
      }
    },

    async getLeaderboard(req, res, next) {
      try {
        const parsedId = matchIdSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedId.error));
        }

        const leaderboard = await getMatchLeaderboard(parsedId.data, db);
        return res.status(200).json({
          matchId: parsedId.data,
          leaderboard,
        });
      } catch (err) {
        return next(err);
      }
    },
  };
}
