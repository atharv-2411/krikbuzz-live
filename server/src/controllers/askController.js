import { prisma } from '../config/db.js';
import { askMatch } from '../services/askService.js';
import { AppError, formatZodError } from '../utils/errors.js';
import { askQuestionSchema, matchIdSchema } from '../utils/validation.js';

export function createAskController(db = prisma) {
  return {
    async ask(req, res, next) {
      try {
        const parsedId = matchIdSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedId.error));
        }

        const parsedBody = askQuestionSchema.safeParse(req.body);
        if (!parsedBody.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedBody.error));
        }

        const answer = await askMatch(parsedId.data, parsedBody.data.question, db);
        return res.status(200).json({ answer });
      } catch (err) {
        return next(err);
      }
    },
  };
}
