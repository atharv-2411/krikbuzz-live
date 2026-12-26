import { prisma } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import { moderateMessage } from './moderationService.js';

const CHAT_HISTORY_LIMIT = 50;

/**
 * Formats a ChatMessage record for API responses.
 * Never exposes passwordHash, email, or role.
 */
function formatMessage(record) {
  return {
    id: record.id,
    matchId: record.matchId,
    userId: record.userId,
    text: record.text,
    createdAt: record.createdAt,
  };
}

/**
 * Moderates and persists a chat message.
 * Returns the saved message or throws AppError(422) if moderation rejects it.
 */
export async function postChatMessage(matchId, userId, text, db = prisma) {
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const modResult = await moderateMessage(text);

  if (!modResult.allowed) {
    throw new AppError(
      422,
      modResult.reason ?? 'Message violates community guidelines'
    );
  }

  const record = await db.chatMessage.create({
    data: { userId, matchId, text },
  });

  return formatMessage(record);
}

/**
 * Returns the latest CHAT_HISTORY_LIMIT messages for a match in chronological order.
 */
export async function getChatHistory(matchId, db = prisma) {
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  // Fetch newest N then reverse so the response is oldest-first (chronological).
  const rows = await db.chatMessage.findMany({
    where: { matchId },
    orderBy: { createdAt: 'desc' },
    take: CHAT_HISTORY_LIMIT,
  });

  return rows.reverse().map(formatMessage);
}
