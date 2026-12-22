import { Router } from 'express';
import { prisma } from '../config/db.js';
import { createAuthController } from '../controllers/authController.js';
import { createRequireAuth } from '../middleware/auth.js';

export function createAuthRouter(db = prisma) {
  const router = Router();
  const controller = createAuthController(db);
  const requireAuth = createRequireAuth(db);

  router.post('/signup', controller.signup);
  router.post('/login', controller.login);
  router.get('/me', requireAuth, controller.me);

  return router;
}
