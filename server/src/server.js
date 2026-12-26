import 'dotenv/config';
import http from 'node:http';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase, prisma } from './config/db.js';
import {
  getDemoMatchId,
  getJwtSecret,
  getSimulatorIntervalMs,
} from './config/env.js';
import { ensureDemoMatch } from './services/matchService.js';
import { handleBallPredictionLifecycle } from './services/predictionService.js';
import { generateCommentary } from './services/commentaryService.js';
import {
  startDemoSimulator,
  stopDemoSimulator,
} from './simulator/matchSimulator.js';
import { attachWebSocketServer } from './websocket/wsServer.js';
import { createRateLimiter } from './services/rateLimiter.js';

const PORT = Number(process.env.PORT) || 4000;

async function startServer() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL environment variable is required to start the server');
  }
  // Fail fast on missing or invalid security/simulator configuration.
  getJwtSecret();
  const demoMatchId = getDemoMatchId();
  const simulatorIntervalMs = getSimulatorIntervalMs();

  await connectDatabase();
  const demoMatch = await ensureDemoMatch(prisma, { matchId: demoMatchId });

  const checkRateLimit = await createRateLimiter();

  // Create the HTTP server with a placeholder app first so wsHub can be
  // constructed before createApp runs. Route handlers are registered lazily
  // (no WS calls at construction time), so passing wsHub into createApp is safe.
  const server = http.createServer();
  const wsHub = attachWebSocketServer(server, { db: prisma });

  const app = createApp({ db: prisma, checkRateLimit, wsHub });
  server.on('request', app);

  server.listen(PORT, () => {
    console.log(`Krikbuzz Live server listening on http://localhost:${PORT}`);
    console.log(`WebSocket server listening on ws://localhost:${PORT}/ws`);
    startDemoSimulator({
      db: prisma,
      matchId: demoMatch.id,
      intervalMs: simulatorIntervalMs,
      // Runs strictly after PostgreSQL transaction commits.
      onBallPersisted: async ({ ball, match }) => {
        wsHub.broadcastBall(ball);
        // Fire commentary generation detached — never awaited, never blocks the simulator.
        generateCommentary(ball, prisma).catch(() => {});
        try {
          await handleBallPredictionLifecycle(
            { ball, match },
            { db: prisma, wsHub }
          );
        } catch (err) {
          console.error(
            'Prediction lifecycle error:',
            err?.message || 'Unknown error'
          );
        }
      },
    });
    console.log(
      `Demo simulator running for match "${demoMatch.id}" every ${simulatorIntervalMs}ms`
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(`Received ${signal}. Shutting down gracefully...`);
    await stopDemoSimulator();
    await wsHub.close();

    server.close(async () => {
      try {
        await disconnectDatabase();
        process.exit(0);
      } catch (err) {
        console.error('Error disconnecting from database:', err?.message || err);
        process.exit(1);
      }
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch(async (err) => {
  console.error('Failed to start Krikbuzz Live server:', err?.message || err);
  await stopDemoSimulator().catch(() => {});
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
