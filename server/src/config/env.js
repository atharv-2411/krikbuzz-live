const DEFAULT_JWT_EXPIRES_IN = '1d';
const DEFAULT_BCRYPT_SALT_ROUNDS = 10;
const MIN_JWT_SECRET_LENGTH = 32;
const DEFAULT_DEMO_MATCH_ID = 'demo';
const DEFAULT_SIMULATOR_INTERVAL_MS = 2500;
const MIN_SIMULATOR_INTERVAL_MS = 100;
const MAX_SIMULATOR_INTERVAL_MS = 3000;

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET environment variable is required and must be at least ${MIN_JWT_SECRET_LENGTH} characters long`
    );
  }
  return secret;
}

export function getJwtExpiresIn() {
  return process.env.JWT_EXPIRES_IN || DEFAULT_JWT_EXPIRES_IN;
}

export function getBcryptSaltRounds() {
  const raw = process.env.BCRYPT_SALT_ROUNDS;
  if (!raw) return DEFAULT_BCRYPT_SALT_ROUNDS;

  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 4 || parsed > 15) {
    throw new Error('BCRYPT_SALT_ROUNDS must be an integer between 4 and 15');
  }
  return parsed;
}

export function getDemoMatchId() {
  const value = (process.env.DEMO_MATCH_ID || DEFAULT_DEMO_MATCH_ID).trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(value)) {
    throw new Error('DEMO_MATCH_ID must contain only letters, numbers, underscores, or hyphens');
  }
  return value;
}

export function getSimulatorIntervalMs() {
  const raw = process.env.SIMULATOR_INTERVAL_MS;
  if (!raw) return DEFAULT_SIMULATOR_INTERVAL_MS;

  const parsed = Number.parseInt(raw, 10);
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_SIMULATOR_INTERVAL_MS ||
    parsed > MAX_SIMULATOR_INTERVAL_MS
  ) {
    throw new Error(
      `SIMULATOR_INTERVAL_MS must be an integer between ${MIN_SIMULATOR_INTERVAL_MS} and ${MAX_SIMULATOR_INTERVAL_MS}`
    );
  }
  return parsed;
}
