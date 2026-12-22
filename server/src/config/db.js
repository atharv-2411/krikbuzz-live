import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis;

function createPrismaClient() {
  return new PrismaClient({
    log:
      process.env.NODE_ENV === 'development'
        ? ['warn', 'error']
        : ['error'],
  });
}

export const prisma = globalForPrisma.__krikbuzzPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__krikbuzzPrisma = prisma;
}

/**
 * Establish a connection to PostgreSQL and verify it with a lightweight query.
 */
export async function connectDatabase(client = prisma) {
  await client.$connect();
  await client.$queryRaw`SELECT 1`;
}

/**
 * Close the Prisma connection pool cleanly during graceful shutdown.
 */
export async function disconnectDatabase(client = prisma) {
  await client.$disconnect();
}

/**
 * Non-throwing readiness check for PostgreSQL connectivity.
 */
export async function checkDatabaseHealth(client = prisma) {
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

/**
 * Execute multiple Prisma operations inside an atomic database transaction.
 * Use for sequenced ball inserts, over settlement, and other multi-step writes.
 */
export async function withTransaction(fn, options, client = prisma) {
  return client.$transaction(fn, options);
}
