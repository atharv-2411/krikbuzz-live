import { Router } from 'express';
import { prisma } from '../config/db.js';
import { createAskController } from '../controllers/askController.js';
import { createChatController } from '../controllers/chatController.js';
import { createMatchController } from '../controllers/matchController.js';
import { createPredictionController } from '../controllers/predictionController.js';
import { createRequireAuth, requireFan } from '../middleware/auth.js';

/**
 * @param {object} db - Prisma client (or mock)
 * @param {Function} [checkRateLimit] - injected rate-limit checker; defaults to in-memory
 * @param {{ broadcastEvent: Function }|null} [wsHub] - WebSocket hub for chat broadcast
 */
export function createMatchRouter(db = prisma, checkRateLimit, wsHub = null) {
  const router = Router();
  const matchController = createMatchController(db);
  const predictionController = createPredictionController(db);
  const requireAuth = createRequireAuth(db);

  // Resolve rate limiter synchronously — caller must pass an already-resolved fn.
  // createApp() resolves the async factory before calling createMatchRouter.
  const rateLimitFn = checkRateLimit ?? buildDefaultMemoryLimiter();
  const chatController = createChatController(db, rateLimitFn, wsHub);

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

  router.post('/:id/chat', requireAuth, chatController.postMessage);
  router.get('/:id/chat', requireAuth, chatController.getHistory);

  const askController = createAskController(db);
  router.post('/:id/ask', requireAuth, askController.ask);

  return router;
}

// Inline default so matchRoutes has no async top-level dependency.
function buildDefaultMemoryLimiter() {
  const store = new Map();
  const max = 5;
  const windowMs = 10000;

  return function checkRateLimit(userId, matchId) {
    const key = `${matchId}:${userId}`;
    const now = Date.now();
    const entry = store.get(key);
    if (!entry || now >= entry.resetAt) {
      store.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
}
