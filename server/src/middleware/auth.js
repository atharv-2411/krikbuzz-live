import { prisma } from '../config/db.js';
import { SAFE_USER_SELECT, verifyAccessToken } from '../services/authService.js';
import { AppError } from '../utils/errors.js';

function extractBearerToken(authHeader) {
  if (typeof authHeader !== 'string') return null;

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
    return null;
  }
  return parts[1];
}

/**
 * Factory producing requireAuth middleware bound to the provided Prisma client.
 * Verifies JWT signature/expiry and reloads the authoritative user role from PostgreSQL.
 */
export function createRequireAuth(db = prisma) {
  return async function requireAuth(req, _res, next) {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        throw new AppError(401, 'Authentication required');
      }

      let payload;
      try {
        payload = verifyAccessToken(token);
      } catch {
        throw new AppError(401, 'Invalid or expired token');
      }

      if (!payload || typeof payload.sub !== 'string' || !payload.sub) {
        throw new AppError(401, 'Invalid or expired token');
      }

      const user = await db.user.findUnique({
        where: { id: payload.sub },
        select: SAFE_USER_SELECT,
      });

      if (!user) {
        throw new AppError(401, 'Invalid or expired token');
      }

      req.user = user;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export const requireAuth = createRequireAuth();

/**
 * Enforces server-side ADMIN role based on the DB-loaded req.user.
 * Must always run after requireAuth.
 */
export function requireAdmin(req, _res, next) {
  if (!req.user) {
    return next(new AppError(401, 'Authentication required'));
  }

  if (req.user.role !== 'ADMIN') {
    return next(new AppError(403, 'Admin access required'));
  }

  return next();
}

/**
 * Enforces server-side FAN role based on the DB-loaded req.user.
 * Must always run after requireAuth.
 */
export function requireFan(req, _res, next) {
  if (!req.user) {
    return next(new AppError(401, 'Authentication required'));
  }

  if (req.user.role !== 'FAN') {
    return next(new AppError(403, 'Only fan accounts can submit predictions'));
  }

  return next();
}
