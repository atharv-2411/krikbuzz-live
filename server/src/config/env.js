const DEFAULT_JWT_EXPIRES_IN = '1d';
const DEFAULT_BCRYPT_SALT_ROUNDS = 10;
const MIN_JWT_SECRET_LENGTH = 32;
const DEFAULT_DEMO_MATCH_ID = 'demo';
const DEFAULT_SIMULATOR_INTERVAL_MS = 2500;
const MIN_SIMULATOR_INTERVAL_MS = 100;
const MAX_SIMULATOR_INTERVAL_MS = 3000;
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_CHAT_RATE_LIMIT_MAX = 5;
const DEFAULT_CHAT_RATE_LIMIT_WINDOW_MS = 10000;
const MIN_CHAT_RATE_LIMIT_MAX = 1;
const MAX_CHAT_RATE_LIMIT_MAX = 100;
const MIN_CHAT_RATE_LIMIT_WINDOW_MS = 1000;
const MAX_CHAT_RATE_LIMIT_WINDOW_MS = 60000;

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

/**
 * Returns the Gemini API key, or null when not configured.
 * Never throws — callers must treat null as "moderation disabled".
 */
export function getGeminiApiKey() {
  const key = process.env.GEMINI_API_KEY;
  if (!key || !key.trim()) return null;
  return key.trim();
}

export function getGeminiModel() {
  const model = process.env.GEMINI_MODEL;
  if (!model || !model.trim()) return DEFAULT_GEMINI_MODEL;
  return model.trim();
}

export function getChatRateLimitMax() {
  const raw = process.env.CHAT_RATE_LIMIT_MAX;
  if (!raw) return DEFAULT_CHAT_RATE_LIMIT_MAX;

  const parsed = Number.parseInt(raw, 10);
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_CHAT_RATE_LIMIT_MAX ||
    parsed > MAX_CHAT_RATE_LIMIT_MAX
  ) {
    throw new Error(
      `CHAT_RATE_LIMIT_MAX must be an integer between ${MIN_CHAT_RATE_LIMIT_MAX} and ${MAX_CHAT_RATE_LIMIT_MAX}`
    );
  }
  return parsed;
}

export function getChatRateLimitWindowMs() {
  const raw = process.env.CHAT_RATE_LIMIT_WINDOW_MS;
  if (!raw) return DEFAULT_CHAT_RATE_LIMIT_WINDOW_MS;

  const parsed = Number.parseInt(raw, 10);
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_CHAT_RATE_LIMIT_WINDOW_MS ||
    parsed > MAX_CHAT_RATE_LIMIT_WINDOW_MS
  ) {
    throw new Error(
      `CHAT_RATE_LIMIT_WINDOW_MS must be an integer between ${MIN_CHAT_RATE_LIMIT_WINDOW_MS} and ${MAX_CHAT_RATE_LIMIT_WINDOW_MS}`
    );
  }
  return parsed;
}
