import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { prisma } from './config/db.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createMatchRouter } from './routes/matchRoutes.js';

export function createApp(options = {}) {
  const app = express();
  const db = options.db ?? prisma;

  const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (
          origin === clientOrigin ||
          /\.vercel\.app$/.test(origin) ||
          origin === 'http://localhost:5173'
        ) {
          return callback(null, true);
        }
        callback(new Error('Not allowed by CORS'));
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/matches', createMatchRouter(db, options.checkRateLimit, options.wsHub));

  if (typeof options.configureRoutes === 'function') {
    options.configureRoutes(app, { db });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof SyntaxError && err?.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Malformed JSON body' });
    }

    if (err?.code === 'P2002') {
      return res.status(409).json({ error: 'Resource conflict' });
    }

    if (err?.code === 'P2025') {
      return res.status(404).json({ error: 'Resource not found' });
    }

    const statusCode = err?.statusCode || err?.status || 500;
    const isServerError = statusCode >= 500;
    const message = isServerError
      ? 'Internal server error'
      : err?.message || 'Request failed';

    const payload = { error: message };
    if (!isServerError && err?.details !== undefined) {
      payload.details = err.details;
    }

    if (isServerError && process.env.NODE_ENV !== 'test') {
      console.error('Unhandled request error:', err?.message || 'Unknown error');
    }

    return res.status(statusCode).json(payload);
  });

  return app;
}

export default createApp;
