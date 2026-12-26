import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import request from 'supertest';
import { WebSocket } from 'ws';
import { createApp } from '../app.js';
import { hashPassword, signAccessToken } from '../services/authService.js';
import { ensureDemoMatch } from '../services/matchService.js';
import { attachWebSocketServer } from '../websocket/wsServer.js';
import { createMockMatchDb } from './helpers/mockMatchDb.js';

// ---------------------------------------------------------------------------
// Mock moderationService so tests never hit the real Gemini API.
// vi.hoisted ensures the variable is available when the hoisted vi.mock runs.
// ---------------------------------------------------------------------------
const { mockModerateMessage } = vi.hoisted(() => ({
  mockModerateMessage: vi.fn(),
}));

vi.mock('../services/moderationService.js', () => ({
  moderateMessage: mockModerateMessage,
  localModerate: vi.fn(() => ({ allowed: true })),
}));

const TEST_JWT_SECRET = 'phase7-chat-test-jwt-secret-key-at-least-32-chars';

async function seedUser(db, { name, email, role = 'FAN' }) {
  const passwordHash = await hashPassword('StrongPass123!');
  const user = await db.user.create({ data: { name, email, passwordHash, role } });
  const token = signAccessToken(user);
  return { user, token };
}

/** Builds a rate limiter that allows exactly `max` calls then blocks. */
function buildTestRateLimiter(max = 5, windowMs = 10000) {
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

describe('Phase 7: Chat API', () => {
  let db;
  let app;
  let fan;
  const savedEnv = {};

  beforeEach(async () => {
    savedEnv.JWT_SECRET = process.env.JWT_SECRET;
    savedEnv.BCRYPT_SALT_ROUNDS = process.env.BCRYPT_SALT_ROUNDS;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.BCRYPT_SALT_ROUNDS = '4';

    mockModerateMessage.mockReset();
    // Default: Gemini allows all messages.
    mockModerateMessage.mockResolvedValue({ allowed: true });

    db = createMockMatchDb();
    await ensureDemoMatch(db, { matchId: 'demo' });

    // Use a fresh in-memory rate limiter per test so counts don't bleed across tests.
    const checkRateLimit = buildTestRateLimiter(5, 10000);
    app = createApp({ db, checkRateLimit });

    fan = await seedUser(db, { name: 'Cricket Fan', email: 'fan@example.com' });
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  // ── 1. Successful message submission ──────────────────────────────────────

  it('saves and returns a chat message for an authenticated user', async () => {
    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Great shot by Kohli!' });

    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({
      matchId: 'demo',
      userId: fan.user.id,
      text: 'Great shot by Kohli!',
    });
    expect(typeof res.body.message.id).toBe('string');
    expect(typeof res.body.message.createdAt).toBe('string');
    expect(mockModerateMessage).toHaveBeenCalledOnce();
    expect(mockModerateMessage).toHaveBeenCalledWith('Great shot by Kohli!');
  });

  it('ignores any userId supplied in the request body and uses the authenticated user', async () => {
    const other = await seedUser(db, { name: 'Other', email: 'other@example.com' });

    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Hello!', userId: other.user.id });

    expect(res.status).toBe(201);
    expect(res.body.message.userId).toBe(fan.user.id);
  });

  // ── 2. Unauthenticated requests ───────────────────────────────────────────

  it('returns 401 for POST /chat without a token', async () => {
    const res = await request(app)
      .post('/api/matches/demo/chat')
      .send({ text: 'Hello!' });

    expect(res.status).toBe(401);
    expect(mockModerateMessage).not.toHaveBeenCalled();
  });

  it('returns 401 for GET /chat without a token', async () => {
    const res = await request(app).get('/api/matches/demo/chat');
    expect(res.status).toBe(401);
  });

  // ── 3. Unknown match ──────────────────────────────────────────────────────

  it('returns 404 when posting to an unknown match', async () => {
    const res = await request(app)
      .post('/api/matches/no-such-match/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Hello!' });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/match not found/i);
    expect(mockModerateMessage).not.toHaveBeenCalled();
  });

  it('returns 404 when fetching history for an unknown match', async () => {
    const res = await request(app)
      .get('/api/matches/no-such-match/chat')
      .set('Authorization', `Bearer ${fan.token}`);

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/match not found/i);
  });

  // ── 4. Validation ─────────────────────────────────────────────────────────

  it('returns 400 for an empty text field', async () => {
    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: '' });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(mockModerateMessage).not.toHaveBeenCalled();
  });

  it('returns 400 when text field is missing', async () => {
    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(mockModerateMessage).not.toHaveBeenCalled();
  });

  it('returns 400 for a message exceeding 500 characters', async () => {
    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'x'.repeat(501) });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(mockModerateMessage).not.toHaveBeenCalled();
  });

  it('accepts a message of exactly 500 characters', async () => {
    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'x'.repeat(500) });

    expect(res.status).toBe(201);
  });

  // ── 5. Moderation rejection (422) ─────────────────────────────────────────

  it('returns 422 when Gemini rejects the message', async () => {
    mockModerateMessage.mockResolvedValueOnce({
      allowed: false,
      reason: 'Abusive language detected',
    });

    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'some abusive text' });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Abusive language detected');
  });

  it('does not persist a message rejected by moderation', async () => {
    mockModerateMessage.mockResolvedValueOnce({
      allowed: false,
      reason: 'Hate speech',
    });

    await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'hateful content' });

    expect(db._chatMessages).toHaveLength(0);
  });

  it('returns 422 with a default reason when moderation provides none', async () => {
    mockModerateMessage.mockResolvedValueOnce({ allowed: false });

    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'bad content' });

    expect(res.status).toBe(422);
    expect(typeof res.body.error).toBe('string');
    expect(res.body.error.length).toBeGreaterThan(0);
  });

  // ── 6. Rate limiting ──────────────────────────────────────────────────────

  it('allows 5 messages and rejects the 6th with 429', async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: `Message ${i}` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Message 6' });

    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toMatch(/too many/i);
  });

  it('rate limits per user — a second user is not affected by the first user hitting the limit', async () => {
    const fan2 = await seedUser(db, { name: 'Fan Two', email: 'fan2@example.com' });

    // Exhaust fan's limit.
    for (let i = 1; i <= 5; i++) {
      await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: `Message ${i}` });
    }

    // fan2 should still be allowed.
    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ text: 'Fan2 message' });

    expect(res.status).toBe(201);
  });

  it('does not apply rate limiting to GET /chat history', async () => {
    // Exhaust the rate limit.
    for (let i = 1; i <= 5; i++) {
      await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: `Message ${i}` });
    }

    // History retrieval must still work.
    const res = await request(app)
      .get('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`);

    expect(res.status).toBe(200);
  });

  // ── 7. Chat history retrieval and ordering ────────────────────────────────

  it('returns an empty array when no messages exist', async () => {
    const res = await request(app)
      .get('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`);

    expect(res.status).toBe(200);
    expect(res.body.messages).toEqual([]);
  });

  it('returns messages in chronological order (oldest first)', async () => {
    const texts = ['First', 'Second', 'Third'];
    for (const text of texts) {
      await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text });
    }

    const res = await request(app)
      .get('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`);

    expect(res.status).toBe(200);
    expect(res.body.messages.map((m) => m.text)).toEqual(['First', 'Second', 'Third']);
  });

  it('limits history to the latest 50 messages', async () => {
    // Seed 55 messages directly into the mock DB (bypassing rate limiter).
    for (let i = 1; i <= 55; i++) {
      await db.chatMessage.create({
        data: {
          userId: fan.user.id,
          matchId: 'demo',
          text: `Message ${i}`,
          createdAt: new Date(Date.now() + i),
        },
      });
    }

    const res = await request(app)
      .get('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`);

    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(50);
    // Should be the newest 50, returned in chronological order (oldest of the 50 first).
    expect(res.body.messages[0].text).toBe('Message 6');
    expect(res.body.messages[49].text).toBe('Message 55');
  });

  it('does not expose internal fields in the message response', async () => {
    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Clean message' });

    expect(res.status).toBe(201);
    const msg = res.body.message;
    expect(msg.passwordHash).toBeUndefined();
    expect(msg.email).toBeUndefined();
    expect(msg.role).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Phase 7 Step 3: WebSocket chat broadcast tests
// Each test spins up a real HTTP + WS server so broadcastEvent is exercised
// through the full stack, matching the pattern in websocket.test.js.
// ---------------------------------------------------------------------------

describe('Phase 7: Chat WebSocket Broadcasting', () => {
  let db;
  let server;
  let wsHub;
  let appInstance;
  let fan;
  let wsUrl;
  const savedEnv = {};

  // Helpers copied from websocket.test.js pattern
  function waitForOpen(ws) {
    return new Promise((resolve, reject) => {
      ws.once('open', () => resolve(ws));
      ws.once('error', reject);
    });
  }

  function waitForClose(ws) {
    return new Promise((resolve) => {
      if (ws.readyState === WebSocket.CLOSED) { resolve(); return; }
      ws.once('close', () => resolve());
    });
  }

  function createCollector(ws) {
    const messages = [];
    const waiters = [];
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()));
      while (waiters.length > 0 && messages.length >= waiters[0].count) {
        waiters.shift().resolve([...messages]);
      }
    });
    return {
      messages,
      waitForCount(count, timeoutMs = 2000) {
        if (messages.length >= count) return Promise.resolve([...messages]);
        return new Promise((resolve, reject) => {
          const t = setTimeout(
            () => reject(new Error(`Timeout waiting for ${count} WS msgs (got ${messages.length})`)),
            timeoutMs
          );
          waiters.push({ count, resolve: (res) => { clearTimeout(t); resolve(res); } });
        });
      },
    };
  }

  async function waitForSubscribers(matchId, expected, timeoutMs = 2000) {
    const start = Date.now();
    while (wsHub.getSubscriberCount(matchId) !== expected) {
      if (Date.now() - start > timeoutMs) {
        throw new Error(`Timeout: expected ${expected} subscribers, got ${wsHub.getSubscriberCount(matchId)}`);
      }
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  beforeEach(async () => {
    savedEnv.JWT_SECRET = process.env.JWT_SECRET;
    savedEnv.BCRYPT_SALT_ROUNDS = process.env.BCRYPT_SALT_ROUNDS;
    process.env.JWT_SECRET = 'phase7-chat-test-jwt-secret-key-at-least-32-chars';
    process.env.BCRYPT_SALT_ROUNDS = '4';

    mockModerateMessage.mockReset();
    mockModerateMessage.mockResolvedValue({ allowed: true });

    db = createMockMatchDb();
    await ensureDemoMatch(db, { matchId: 'demo' });
    await ensureDemoMatch(db, { matchId: 'other-match', title: 'Other Match' });

    // Mirror server.js init order: create server + wsHub first, then createApp with wsHub.
    server = http.createServer();
    wsHub = attachWebSocketServer(server, { db, heartbeatIntervalMs: 60000 });
    appInstance = createApp({ db, wsHub });
    server.on('request', appInstance);

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    wsUrl = `ws://127.0.0.1:${port}/ws`;

    fan = await seedUser(db, { name: 'WS Fan', email: 'wsfan@example.com' });
  });

  afterEach(async () => {
    await wsHub.close();
    await new Promise((resolve) => server.close(resolve));
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  // ── 1. Same-match broadcast ───────────────────────────────────────────────

  it('broadcasts chat event to all live clients subscribed to the same match', async () => {
    const clientA = new WebSocket(`${wsUrl}?matchId=demo&since=0`);
    const clientB = new WebSocket(`${wsUrl}?matchId=demo&since=0`);
    const colA = createCollector(clientA);
    const colB = createCollector(clientB);

    await Promise.all([waitForOpen(clientA), waitForOpen(clientB)]);
    await waitForSubscribers('demo', 2);
    // Let replay finish so both clients enter live state.
    await new Promise((r) => setTimeout(r, 30));

    await request(appInstance)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Six by Kohli!' });

    const [msgsA, msgsB] = await Promise.all([
      colA.waitForCount(1),
      colB.waitForCount(1),
    ]);

    for (const msgs of [msgsA, msgsB]) {
      expect(msgs[0].type).toBe('chat');
      expect(msgs[0].message).toMatchObject({
        matchId: 'demo',
        userId: fan.user.id,
        text: 'Six by Kohli!',
      });
      expect(typeof msgs[0].message.id).toBe('string');
      expect(typeof msgs[0].message.createdAt).toBe('string');
    }

    clientA.close();
    clientB.close();
    await Promise.all([waitForClose(clientA), waitForClose(clientB)]);
  });

  // ── 2. Match isolation ────────────────────────────────────────────────────

  it('does not broadcast chat to clients subscribed to a different match', async () => {
    const demoClient = new WebSocket(`${wsUrl}?matchId=demo&since=0`);
    const otherClient = new WebSocket(`${wsUrl}?matchId=other-match&since=0`);
    const colDemo = createCollector(demoClient);
    const colOther = createCollector(otherClient);

    await Promise.all([waitForOpen(demoClient), waitForOpen(otherClient)]);
    await waitForSubscribers('demo', 1);
    await waitForSubscribers('other-match', 1);
    await new Promise((r) => setTimeout(r, 30));

    await request(appInstance)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Demo match only' });

    await colDemo.waitForCount(1);
    expect(colDemo.messages[0].type).toBe('chat');

    // Give the other client a moment to receive anything it shouldn't.
    await new Promise((r) => setTimeout(r, 50));
    expect(colOther.messages).toHaveLength(0);

    demoClient.close();
    otherClient.close();
    await Promise.all([waitForClose(demoClient), waitForClose(otherClient)]);
  });

  // ── 3. Moderation rejection — no broadcast ────────────────────────────────

  it('does not broadcast when moderation rejects the message', async () => {
    mockModerateMessage.mockResolvedValueOnce({
      allowed: false,
      reason: 'Abusive language',
    });

    const client = new WebSocket(`${wsUrl}?matchId=demo&since=0`);
    const col = createCollector(client);
    await waitForOpen(client);
    await waitForSubscribers('demo', 1);
    await new Promise((r) => setTimeout(r, 30));

    const res = await request(appInstance)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'abusive text' });

    expect(res.status).toBe(422);

    await new Promise((r) => setTimeout(r, 50));
    expect(col.messages).toHaveLength(0);

    client.close();
    await waitForClose(client);
  });

  // ── 4. DB failure — no broadcast ──────────────────────────────────────────

  it('does not broadcast when database persistence fails', async () => {
    // Patch chatMessage.create to throw after moderation passes.
    const origCreate = db.chatMessage.create.bind(db.chatMessage);
    db.chatMessage.create = async () => { throw new Error('DB write failed'); };

    const client = new WebSocket(`${wsUrl}?matchId=demo&since=0`);
    const col = createCollector(client);
    await waitForOpen(client);
    await waitForSubscribers('demo', 1);
    await new Promise((r) => setTimeout(r, 30));

    const res = await request(appInstance)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'This will fail to save' });

    expect(res.status).toBe(500);

    await new Promise((r) => setTimeout(r, 50));
    expect(col.messages).toHaveLength(0);

    // Restore
    db.chatMessage.create = origCreate;
    client.close();
    await waitForClose(client);
  });

  // ── 5. Disconnected client — no crash ─────────────────────────────────────

  it('handles a disconnected client gracefully without crashing', async () => {
    const client = new WebSocket(`${wsUrl}?matchId=demo&since=0`);
    await waitForOpen(client);
    await waitForSubscribers('demo', 1);
    await new Promise((r) => setTimeout(r, 30));

    // Disconnect before the message is sent.
    client.close();
    await waitForClose(client);
    await waitForSubscribers('demo', 0);

    // Should not throw.
    const res = await request(appInstance)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Nobody is listening' });

    expect(res.status).toBe(201);
    expect(db._chatMessages).toHaveLength(1);
  });
});
