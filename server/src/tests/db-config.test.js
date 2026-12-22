import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('@prisma/client', () => {
  return {
    PrismaClient: vi.fn().mockImplementation(() => ({
      $connect: vi.fn().mockResolvedValue(undefined),
      $disconnect: vi.fn().mockResolvedValue(undefined),
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
      $transaction: vi.fn().mockImplementation((fn) => fn({})),
    })),
  };
});

import {
  connectDatabase,
  disconnectDatabase,
  checkDatabaseHealth,
  withTransaction,
} from '../config/db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const schemaPath = resolve(__dirname, '../../prisma/schema.prisma');

describe('database helpers', () => {
  it('connectDatabase connects and pings PostgreSQL', async () => {
    const fakeClient = {
      $connect: vi.fn().mockResolvedValue(undefined),
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    };

    await connectDatabase(fakeClient);
    expect(fakeClient.$connect).toHaveBeenCalledTimes(1);
    expect(fakeClient.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('disconnectDatabase disconnects cleanly', async () => {
    const fakeClient = {
      $disconnect: vi.fn().mockResolvedValue(undefined),
    };

    await disconnectDatabase(fakeClient);
    expect(fakeClient.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('checkDatabaseHealth returns true on success and false on failure', async () => {
    const okClient = {
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    };
    const badClient = {
      $queryRaw: vi.fn().mockRejectedValue(new Error('DB unreachable')),
    };

    expect(await checkDatabaseHealth(okClient)).toBe(true);
    expect(await checkDatabaseHealth(badClient)).toBe(false);
  });

  it('withTransaction delegates to client.$transaction with options', async () => {
    const callback = vi.fn().mockResolvedValue('ok');
    const options = { maxWait: 5000, timeout: 10000 };
    const fakeClient = {
      $transaction: vi.fn().mockResolvedValue('ok'),
    };

    const result = await withTransaction(callback, options, fakeClient);
    expect(result).toBe('ok');
    expect(fakeClient.$transaction).toHaveBeenCalledWith(callback, options);
  });
});

describe('Prisma schema invariants', () => {
  const schema = readFileSync(schemaPath, 'utf8');

  it('defines all five required models', () => {
    for (const model of ['User', 'Match', 'Ball', 'Prediction', 'ChatMessage']) {
      expect(schema).toMatch(new RegExp(`model\\s+${model}\\s*\\{`));
    }
  });

  it('enforces unique ball sequence per match', () => {
    expect(schema).toContain('@@unique([matchId, seq])');
  });

  it('enforces one prediction per user, match, innings, and over', () => {
    expect(schema).toContain('@@unique([userId, matchId, innings, overNumber])');
  });

  it('models extras and wickets explicitly for accurate scoreboard math', () => {
    expect(schema).toContain('enum ExtraType');
    expect(schema).toContain('enum WicketType');
    expect(schema).toContain('extraType');
    expect(schema).toContain('wicketType');
    expect(schema).toContain('dismissedBatsman');
    expect(schema).toContain('isLegal');
  });
});
