import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/db.js';
import {
  getBcryptSaltRounds,
  getJwtExpiresIn,
  getJwtSecret,
} from '../config/env.js';
import { AppError } from '../utils/errors.js';

export const SAFE_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
};

const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password';
const JWT_ALGORITHM = 'HS256';

// Used only when an email is not found so login takes comparable bcrypt work.
let cachedDummyHash = null;

async function getDummyHash() {
  if (!cachedDummyHash) {
    cachedDummyHash = await bcrypt.hash('timing-mitigation-placeholder', getBcryptSaltRounds());
  }
  return cachedDummyHash;
}

export async function hashPassword(password) {
  return bcrypt.hash(password, getBcryptSaltRounds());
}

export async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

export function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
    },
    getJwtSecret(),
    {
      algorithm: JWT_ALGORITHM,
      expiresIn: getJwtExpiresIn(),
    }
  );
}

export function verifyAccessToken(token) {
  return jwt.verify(token, getJwtSecret(), {
    algorithms: [JWT_ALGORITHM],
  });
}

function toSafeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export async function signupUser({ name, email, password }, db = prisma) {
  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await hashPassword(password);

  try {
    const user = await db.user.create({
      data: {
        name: name.trim(),
        email: normalizedEmail,
        passwordHash,
        // Server-side enforcement: public signup always receives the FAN role.
        role: 'FAN',
      },
      select: SAFE_USER_SELECT,
    });

    const token = signAccessToken(user);
    return { user, token };
  } catch (err) {
    if (err?.code === 'P2002') {
      throw new AppError(409, 'Email is already registered');
    }
    throw err;
  }
}

export async function loginUser({ email, password }, db = prisma) {
  const normalizedEmail = email.trim().toLowerCase();

  const user = await db.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      ...SAFE_USER_SELECT,
      passwordHash: true,
    },
  });

  const hashToCheck = user ? user.passwordHash : await getDummyHash();
  const passwordMatches = await verifyPassword(password, hashToCheck);

  if (!user || !passwordMatches) {
    throw new AppError(401, INVALID_CREDENTIALS_MESSAGE);
  }

  const safeUser = toSafeUser(user);
  const token = signAccessToken(safeUser);
  return { user: safeUser, token };
}
