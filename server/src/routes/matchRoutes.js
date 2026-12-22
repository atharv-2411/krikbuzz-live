import { Router } from 'express';
import { prisma } from '../config/db.js';
import { createMatchController } from '../controllers/matchController.js';
import { createPredictionController } from '../controllers/predictionController.js';
import { createRequireAuth, requireFan } from '../middleware/auth.js';

export function createMatchRouter(db = prisma) {
  const router = Router();
  const matchController = createMatchController(db);
  const predictionController = createPredictionController(db);
  const requireAuth = createRequireAuth(db);

  router.get('/', matchController.listMatches);
  router.get('/:id', matchController.getMatch);
  router.get('/:id/scoreboard', matchController.getScoreboard);
  router.get('/:id/balls', matchController.getBalls);

  router.get('/:id/leaderboard', predictionController.getLeaderboard);
  router.get('/:id/predictions/me', requireAuth, predictionController.getMyPredictions);
  router.post(
    '/:id/predictions',
    requireAuth,
    requireFan,
    predictionController.createPrediction
  );

  return router;
}
