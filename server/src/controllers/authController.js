import { prisma } from '../config/db.js';
import { loginUser, signupUser } from '../services/authService.js';
import { AppError, formatZodError } from '../utils/errors.js';
import { loginSchema, signupSchema } from '../utils/validation.js';

export function createAuthController(db = prisma) {
  return {
    async signup(req, res, next) {
      try {
        const parsed = signupSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsed.error));
        }

        const result = await signupUser(parsed.data, db);
        return res.status(201).json(result);
      } catch (err) {
        return next(err);
      }
    },

    async login(req, res, next) {
      try {
        const parsed = loginSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsed.error));
        }

        const result = await loginUser(parsed.data, db);
        return res.status(200).json(result);
      } catch (err) {
        return next(err);
      }
    },

    async me(req, res) {
      return res.status(200).json({ user: req.user });
    },
  };
}
