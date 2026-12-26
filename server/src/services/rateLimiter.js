import { getChatRateLimitMax, getChatRateLimitWindowMs } from '../config/env.js';

// ---------------------------------------------------------------------------
// Upstash Redis rate limiter
// ---------------------------------------------------------------------------

function buildRedisLimiter(redis, max, windowMs) {
  const windowSec = Math.ceil(windowMs / 1000);

  return async function checkRateLimit(userId, matchId) {
    const key = `rl:chat:${matchId}:${userId}`;
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, windowSec);
    }
    return count <= max;
  };
}

// ---------------------------------------------------------------------------
// In-memory fallback rate limiter
// ---------------------------------------------------------------------------

function buildMemoryLimiter(max, windowMs) {
  // Map<key, { count: number, resetAt: number }>
  const store = new Map();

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

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Creates a rate-limit checker for chat message posting.
 *
 * @param {{ max?: number, windowMs?: number, redis?: object|null }} [options]
 *   - `redis`: inject a Redis client directly (pass null to force in-memory).
 *     When omitted the factory reads UPSTASH_REDIS_REST_URL/TOKEN from env.
 * @returns {Promise<(userId: string, matchId: string) => Promise<boolean>|boolean>}
 */
export async function createRateLimiter(options = {}) {
  const max = options.max ?? getChatRateLimitMax();
  const windowMs = options.windowMs ?? getChatRateLimitWindowMs();

  // Explicit null → force in-memory (used in tests).
  if (options.redis === null) {
    return buildMemoryLimiter(max, windowMs);
  }

  // Injected Redis client (tests or custom wiring).
  if (options.redis) {
    return buildRedisLimiter(options.redis, max, windowMs);
  }

  // Auto-detect Upstash credentials.
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (url && token) {
    try {
      const { Redis } = await import('@upstash/redis');
      const redis = new Redis({ url, token });
      console.log('[rateLimiter] Using Upstash Redis for chat rate limiting');
      return buildRedisLimiter(redis, max, windowMs);
    } catch {
      console.warn('[rateLimiter] Failed to initialise Upstash Redis — using in-memory fallback');
    }
  }

  return buildMemoryLimiter(max, windowMs);
}
