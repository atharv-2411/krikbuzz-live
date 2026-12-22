import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createApp } from '../app.js';
import { createRequireAuth, requireAdmin } from '../middleware/auth.js';
import { seedAdmin } from '../../prisma/seed.js';

const TEST_JWT_SECRET = 'test-only-jwt-secret-key-at-least-32-chars-long';

function applySelect(row, select) {
  if (!row || !select) return row;
  const out = {};
  for (const [key, enabled] of Object.entries(select)) {
    if (enabled && key in row) out[key] = row[key];
  }
  return out;
}

function createMockDb() {
  const users = new Map();
  let seq = 1;

  return {
    _users: users,
    user: {
      async create({ data, select }) {
        for (const existing of users.values()) {
          if (existing.email === data.email) {
            const err = new Error('Unique constraint failed');
            err.code = 'P2002';
            throw err;
          }
        }
        const record = {
          id: `user-${seq++}`,
          name: data.name,
          email: data.email,
          passwordHash: data.passwordHash,
          role: data.role ?? 'FAN',
          createdAt: new Date(),
        };
        users.set(record.id, record);
        return applySelect(record, select);
      },

      async findUnique({ where, select }) {
        let found = null;
        if (where.id) {
          found = users.get(where.id) ?? null;
        } else if (where.email) {
          for (const existing of users.values()) {
            if (existing.email === where.email) {
              found = existing;
              break;
            }
          }
        }
        return found ? applySelect(found, select) : null;
      },

      async upsert({ where, update, create, select }) {
        let found = null;
        for (const existing of users.values()) {
          if (existing.email === where.email) {
            found = existing;
            break;
          }
        }

        if (found) {
          const updated = { ...found, ...update };
          users.set(found.id, updated);
          return applySelect(updated, select);
        }

        const record = {
          id: `user-${seq++}`,
          name: create.name,
          email: create.email,
          passwordHash: create.passwordHash,
          role: create.role ?? 'FAN',
          createdAt: new Date(),
        };
        users.set(record.id, record);
        return applySelect(record, select);
      },
    },
  };
}

function buildTestApp(db) {
  return createApp({
    db,
    configureRoutes(app) {
      app.get('/api/test-admin', createRequireAuth(db), requireAdmin, (req, res) => {
        res.status(200).json({ ok: true, userId: req.user.id, role: req.user.role });
      });
    },
  });
}

describe('Phase 3: Auth & Authorization', () => {
  let db;
  let app;
  const savedEnv = {};

  beforeEach(() => {
    savedEnv.JWT_SECRET = process.env.JWT_SECRET;
    savedEnv.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN;
    savedEnv.BCRYPT_SALT_ROUNDS = process.env.BCRYPT_SALT_ROUNDS;
    savedEnv.ADMIN_NAME = process.env.ADMIN_NAME;
    savedEnv.ADMIN_EMAIL = process.env.ADMIN_EMAIL;
    savedEnv.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.JWT_EXPIRES_IN = '1h';
    // Lower rounds inside unit tests for fast bcrypt execution.
    process.env.BCRYPT_SALT_ROUNDS = '4';

    db = createMockDb();
    app = buildTestApp(db);
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  describe('POST /api/auth/signup', () => {
    it('registers a fan user with bcrypt password hash and JWT token', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        name: 'Virat Fan',
        email: 'Fan@Example.com',
        password: 'StrongPassword123',
      });

      expect(res.status).toBe(201);
      expect(typeof res.body.token).toBe('string');
      expect(res.body.user).toMatchObject({
        name: 'Virat Fan',
        email: 'fan@example.com',
        role: 'FAN',
      });
      expect(res.body.user.passwordHash).toBeUndefined();

      const stored = db._users.get(res.body.user.id);
      expect(stored.passwordHash).not.toBe('StrongPassword123');
      expect(await bcrypt.compare('StrongPassword123', stored.passwordHash)).toBe(true);
    });

    it('always assigns FAN role even if client supplies role=ADMIN', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        name: 'Sneaky User',
        email: 'sneaky@example.com',
        password: 'StrongPassword123',
        role: 'ADMIN',
      });

      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe('FAN');
      expect(db._users.get(res.body.user.id).role).toBe('FAN');
    });

    it('rejects duplicate email with 409', async () => {
      await request(app).post('/api/auth/signup').send({
        name: 'First User',
        email: 'dup@example.com',
        password: 'StrongPassword123',
      });

      const res = await request(app).post('/api/auth/signup').send({
        name: 'Second User',
        email: 'DUP@example.com',
        password: 'AnotherPassword123',
      });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: 'Email is already registered' });
    });

    it('validates signup input and returns 400 on invalid payloads', async () => {
      const res = await request(app).post('/api/auth/signup').send({
        name: 'A',
        email: 'not-an-email',
        password: 'short',
      });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(Array.isArray(res.body.details)).toBe(true);
      expect(res.body.details.length).toBeGreaterThanOrEqual(3);
    });

    it('returns 400 on malformed JSON body', async () => {
      const res = await request(app)
        .post('/api/auth/signup')
        .set('Content-Type', 'application/json')
        .send('{"name": "broken"');

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Malformed JSON body' });
    });
  });

  describe('POST /api/auth/login', () => {
    beforeEach(async () => {
      await request(app).post('/api/auth/signup').send({
        name: 'Existing Fan',
        email: 'existing@example.com',
        password: 'CorrectPassword123',
      });
    });

    it('logs in with valid credentials and returns JWT without passwordHash', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'EXISTING@example.com',
        password: 'CorrectPassword123',
      });

      expect(res.status).toBe(200);
      expect(typeof res.body.token).toBe('string');
      expect(res.body.user).toMatchObject({
        name: 'Existing Fan',
        email: 'existing@example.com',
        role: 'FAN',
      });
      expect(res.body.user.passwordHash).toBeUndefined();
    });

    it('rejects wrong password with generic 401 message', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'existing@example.com',
        password: 'WrongPassword123',
      });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Invalid email or password' });
    });

    it('rejects unknown email with the exact same 401 message', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'nobody@example.com',
        password: 'AnyPassword123',
      });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Invalid email or password' });
    });

    it('validates login payload', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'bad-email',
        password: '',
      });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
    });
  });

  describe('requireAuth & requireAdmin middleware', () => {
    it('returns current user for valid Bearer token on GET /api/auth/me', async () => {
      const signup = await request(app).post('/api/auth/signup').send({
        name: 'Auth Fan',
        email: 'auth@example.com',
        password: 'StrongPassword123',
      });

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${signup.body.token}`);

      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({
        id: signup.body.user.id,
        email: 'auth@example.com',
        role: 'FAN',
      });
      expect(res.body.user.passwordHash).toBeUndefined();
    });

    it('rejects missing Authorization header with 401', async () => {
      const res = await request(app).get('/api/auth/me');
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Authentication required' });
    });

    it('rejects non-Bearer Authorization scheme with 401', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Basic dXNlcjpwYXNz');

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Authentication required' });
    });

    it('rejects malformed or wrong-secret tokens with 401', async () => {
      const badToken = jwt.sign(
        { sub: 'user-1', role: 'FAN' },
        'different-secret-key-that-is-32-chars-long'
      );

      const malformedRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer not-a-jwt');
      expect(malformedRes.status).toBe(401);
      expect(malformedRes.body).toEqual({ error: 'Invalid or expired token' });

      const wrongSecretRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${badToken}`);
      expect(wrongSecretRes.status).toBe(401);
      expect(wrongSecretRes.body).toEqual({ error: 'Invalid or expired token' });
    });

    it('rejects expired tokens with 401', async () => {
      const expiredToken = jwt.sign(
        { sub: 'user-1', role: 'FAN' },
        TEST_JWT_SECRET,
        { expiresIn: -10 }
      );

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Invalid or expired token' });
    });

    it('rejects valid token when user no longer exists in DB', async () => {
      const ghostToken = jwt.sign({ sub: 'deleted-user', role: 'FAN' }, TEST_JWT_SECRET);

      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${ghostToken}`);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Invalid or expired token' });
    });

    it('blocks FAN users from admin routes with 403', async () => {
      const signup = await request(app).post('/api/auth/signup').send({
        name: 'Regular Fan',
        email: 'regular@example.com',
        password: 'StrongPassword123',
      });

      const res = await request(app)
        .get('/api/test-admin')
        .set('Authorization', `Bearer ${signup.body.token}`);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'Admin access required' });
    });

    it('enforces DB role even if token payload claims ADMIN', async () => {
      const signup = await request(app).post('/api/auth/signup').send({
        name: 'Fan In DB',
        email: 'fanindb@example.com',
        password: 'StrongPassword123',
      });

      const escalatedClaimToken = jwt.sign(
        { sub: signup.body.user.id, role: 'ADMIN' },
        TEST_JWT_SECRET
      );

      const res = await request(app)
        .get('/api/test-admin')
        .set('Authorization', `Bearer ${escalatedClaimToken}`);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'Admin access required' });
    });

    it('allows seeded ADMIN user through requireAdmin', async () => {
      process.env.ADMIN_NAME = 'Match Admin';
      process.env.ADMIN_EMAIL = 'admin@example.com';
      process.env.ADMIN_PASSWORD = 'AdminPassword123!';

      const seeded = await seedAdmin(db);
      expect(seeded.role).toBe('ADMIN');
      expect(seeded.passwordHash).toBeUndefined();

      // Calling seedAdmin twice is idempotent and keeps a single ADMIN account.
      const reseeded = await seedAdmin(db);
      expect(reseeded.id).toBe(seeded.id);
      expect(db._users.size).toBe(1);

      const login = await request(app).post('/api/auth/login').send({
        email: 'admin@example.com',
        password: 'AdminPassword123!',
      });
      expect(login.status).toBe(200);
      expect(login.body.user.role).toBe('ADMIN');

      const res = await request(app)
        .get('/api/test-admin')
        .set('Authorization', `Bearer ${login.body.token}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        ok: true,
        userId: seeded.id,
        role: 'ADMIN',
      });
    });
  });
});
