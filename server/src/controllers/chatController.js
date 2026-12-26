import { prisma } from '../config/db.js';
import { getChatHistory, postChatMessage } from '../services/chatService.js';
import { AppError, formatZodError } from '../utils/errors.js';
import { chatMessageSchema, matchIdSchema } from '../utils/validation.js';

/**
 * @param {object} db - Prisma client (or mock)
 * @param {Function} checkRateLimit - (userId, matchId) => boolean|Promise<boolean>
 * @param {{ broadcastEvent: Function }|null} [wsHub] - WebSocket hub for chat broadcast
 */
export function createChatController(db = prisma, checkRateLimit, wsHub = null) {
  return {
    async postMessage(req, res, next) {
      try {
        const parsedId = matchIdSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedId.error));
        }

        const parsedBody = chatMessageSchema.safeParse(req.body);
        if (!parsedBody.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedBody.error));
        }

        // Always use the server-authenticated user ID — never trust req.body.userId.
        const userId = req.user.id;
        const matchId = parsedId.data;

        const allowed = await checkRateLimit(userId, matchId);
        if (!allowed) {
          throw new AppError(429, 'Too many messages. Please wait before sending again.');
        }

        const message = await postChatMessage(matchId, userId, parsedBody.data.text, db);

        // Broadcast only after successful DB persistence. Never broadcast on any error path.
        // If broadcast throws, the message is already saved — do not undo it.
        try {
          wsHub?.broadcastEvent(matchId, { type: 'chat', message });
        } catch {
          // Broadcast failure is non-fatal.
        }

        return res.status(201).json({ message });
      } catch (err) {
        return next(err);
      }
    },

    async getHistory(req, res, next) {
      try {
        const parsedId = matchIdSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, 'Validation failed', formatZodError(parsedId.error));
        }

        const messages = await getChatHistory(parsedId.data, db);
        return res.status(200).json({ messages });
      } catch (err) {
        return next(err);
      }
    },
  };
}
