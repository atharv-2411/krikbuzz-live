# Krikbuzz Live

A real-time cricket match centre with live scoring, ball-by-ball WebSocket updates, AI-powered commentary, Gemini-grounded match Q&A, moderated fan chat, and over-prediction leaderboards.

**Live demo:** https://krikbuzz-live-gilt.vercel.app/
**Repository:** https://github.com/atharv-2411/krikbuzz-live

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Features](#2-features)
3. [Technology Stack](#3-technology-stack)
4. [Live Demo](#4-live-demo)
5. [Local Setup](#5-local-setup)
6. [Environment Variables](#6-environment-variables)
7. [Test Login Credentials](#7-test-login-credentials)
8. [AI Usage Log](#8-ai-usage-log)
9. [API Reference](#9-api-reference)
10. [Project Structure](#10-project-structure)
11. [Deployment](#11-deployment)
12. [Known Limitations](#12-known-limitations)
13. [Security Notes](#13-security-notes)

---

## 1. Project Overview

Krikbuzz Live solves the problem of passive cricket watching by turning a live match into an interactive experience. A built-in match simulator generates realistic T20 deliveries every 2.5 seconds and persists them to PostgreSQL. Every delivery is broadcast to all connected clients over a native WebSocket connection in real time.

On top of the live feed, authenticated fans can:

- Predict how many runs will be scored in an upcoming over and earn points.
- Send moderated messages in a live fan chat room.
- Ask natural-language questions about the match and receive answers grounded in actual match data via Google Gemini.
- Read AI-generated ball-by-ball commentary that appears asynchronously after each delivery.

The platform is designed to be always-on: the simulator loops continuously through innings cycles without deleting historical data, and the WebSocket server supports race-safe replay so late-joining clients catch up without missing deliveries.

---

## 2. Features

### Implemented and live

| Feature | Status |
|---|---|
| User signup and login (JWT + bcrypt) | ✅ Complete |
| Role-based access (FAN / ADMIN) | ✅ Complete |
| Live scoreboard with run rate, extras, target | ✅ Complete |
| Ball-by-ball WebSocket updates with replay | ✅ Complete |
| Always-on T20 match simulator | ✅ Complete |
| Over prediction with points and leaderboard | ✅ Complete |
| Prediction locking and settlement | ✅ Complete |
| Fan chat with Gemini moderation | ✅ Complete |
| Chat rate limiting (Upstash Redis / in-memory) | ✅ Complete |
| Ask Match — Gemini-grounded Q&A | ✅ Complete |
| Async AI commentary per delivery | ✅ Complete |
| Ball-by-ball feed with commentary UI | ✅ Complete |
| Responsive frontend (React + Tailwind CSS v4) | ✅ Complete |
| Production build and deployment | ✅ Complete |

### Limitations

- Only one demo match (`id: demo`) runs at a time. Multi-match support is not implemented.
- AI commentary and Ask Match answers depend on `GEMINI_API_KEY` being configured. If the key is absent or quota is exhausted, commentary is silently skipped and Ask Match returns a safe fallback message — the rest of the platform continues to work normally.
- Commentary is generated asynchronously after each delivery. It appears in the UI approximately 4–8 seconds after the ball is bowled, depending on Gemini response time.
- The frontend does not have a dedicated admin dashboard. Admin accounts can be created via the seed script only.

---

## 3. Technology Stack

### Frontend (`client/`)

| Technology | Version | Purpose |
|---|---|---|
| React | 19.x | UI framework |
| Vite | 6.x | Build tool and dev server |
| Tailwind CSS | 4.x | Utility-first styling via `@tailwindcss/vite` |
| Vitest | 3.x | Frontend unit tests |

### Backend (`server/`)

| Technology | Version | Purpose |
|---|---|---|
| Node.js | ≥ 20.0.0 | Runtime (ESM, `node --watch` for dev) |
| Express | 4.x | HTTP server and routing |
| `ws` | 8.x | Native WebSocket server |
| Prisma | 6.x | ORM and migration runner |
| PostgreSQL | — | Primary database |
| `@google/genai` | 1.x | Google Gemini SDK |
| `jsonwebtoken` | 9.x | JWT signing and verification |
| `bcrypt` | 5.x | Password hashing |
| `zod` | 3.x | Request validation |
| `helmet` | 8.x | HTTP security headers |
| `cors` | 2.x | Cross-origin resource sharing |
| `@upstash/redis` | 1.x | Distributed rate limiting (optional) |
| `dotenv` | 16.x | Environment variable loading |
| Vitest + Supertest | 3.x / 7.x | Backend unit and integration tests |

Both packages use ES modules (`"type": "module"`) and are managed independently with their own `package.json` and `node_modules/`.

---

## 4. Live Demo

**URL:** https://krikbuzz-live-gilt.vercel.app/

The live application connects to a backend deployed on Render with a PostgreSQL database. The match simulator runs continuously — the scoreboard and ball feed update every 2–3 seconds without any action required.

**To explore as a reviewer:**

1. Open the live URL in a browser.
2. Watch the scoreboard and ball-by-ball feed update in real time.
3. Click **Sign up** to create a fan account (any email and password ≥ 8 characters).
4. Submit over predictions, send chat messages, and use Ask Match.
5. Alternatively, use the test credentials in [Section 7](#7-test-login-credentials) if they have been configured.

---

## 5. Local Setup

### Prerequisites

- Node.js `>= 20.0.0`
- npm `>= 10`
- PostgreSQL (running locally or a remote connection string)
- A Google Gemini API key (optional — AI features degrade gracefully without one)

### Step 1 — Clone the repository

```bash
git clone https://github.com/atharv-2411/krikbuzz-live.git
cd krikbuzz-live
```

### Step 2 — Install dependencies

```bash
npm run install:all
```

This runs `npm install` in both `server/` and `client/` independently.

### Step 3 — Configure environment variables

```bash
# PowerShell
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env

# Bash / macOS / Linux
cp server/.env.example server/.env
cp client/.env.example client/.env
```

Edit `server/.env` and fill in at minimum:

```
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE
JWT_SECRET=<at-least-32-random-characters>
```

See [Section 6](#6-environment-variables) for all variables.

### Step 4 — Run database migrations

```bash
cd server
npx prisma migrate deploy
```

For local development with migration history:

```bash
npx prisma migrate dev
```

### Step 5 — Seed the admin account (optional)

Set `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in `server/.env`, then:

```bash
npm --prefix server run prisma:seed
```

### Step 6 — Start the backend

```bash
npm run dev:server
```

The server starts on `http://localhost:4000`. The WebSocket server listens on `ws://localhost:4000/ws`.

### Step 7 — Start the frontend

```bash
npm run dev:client
```

The Vite dev server starts on `http://localhost:5173` and proxies `/api` and `/ws` to the backend.

### Step 8 — Run tests

```bash
# Backend only
npm run test:server

# Frontend only
npm run test:client

# Both suites
npm test
```

---

## 6. Environment Variables

### Backend — `server/.env` (copy from `server/.env.example`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | Yes | — | PostgreSQL connection string |
| `JWT_SECRET` | Yes | — | Secret for signing JWTs. Must be ≥ 32 characters |
| `JWT_EXPIRES_IN` | No | `1d` | JWT expiry duration |
| `BCRYPT_SALT_ROUNDS` | No | `10` | bcrypt cost factor (4–15) |
| `PORT` | No | `4000` | HTTP server port |
| `NODE_ENV` | No | `development` | Node environment |
| `CLIENT_ORIGIN` | No | `http://localhost:5173` | Allowed CORS origin |
| `GEMINI_API_KEY` | No | — | Google Gemini API key. AI features are disabled when absent |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model name |
| `UPSTASH_REDIS_REST_URL` | No | — | Upstash Redis URL for distributed rate limiting |
| `UPSTASH_REDIS_REST_TOKEN` | No | — | Upstash Redis token |
| `DEMO_MATCH_ID` | No | `demo` | ID of the always-live demo match |
| `SIMULATOR_INTERVAL_MS` | No | `2500` | Milliseconds between simulated deliveries (100–3000) |
| `CHAT_RATE_LIMIT_MAX` | No | `5` | Maximum chat messages per window per user |
| `CHAT_RATE_LIMIT_WINDOW_MS` | No | `10000` | Rate limit window in milliseconds |
| `ADMIN_NAME` | Seed only | `Krikbuzz Admin` | Admin account display name |
| `ADMIN_EMAIL` | Seed only | — | Admin account email |
| `ADMIN_PASSWORD` | Seed only | — | Admin account password (≥ 8 characters) |

> **Never commit real values for `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, or admin credentials.**

### Frontend — `client/.env` (copy from `client/.env.example`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `VITE_API_BASE_URL` | No | `/api` | Backend API base URL |
| `VITE_WS_URL` | No | — | WebSocket URL (derived from `window.location` when absent) |

All `VITE_*` variables are embedded in the client bundle at build time and are publicly visible. Do not put secrets here.

### Gemini API key

A valid Gemini API key is required for Ask Match answers, AI commentary, and Gemini-based chat moderation. Free Tier keys work but are subject to rate limits. The application degrades gracefully when the key is absent or quota is exhausted — see [Section 8](#8-ai-usage-log) for details.

Obtain a key at: https://aistudio.google.com/app/apikey

---

## 7. Test Login Credentials

> **Important for competition reviewers:** The application does not ship with hardcoded demo credentials. Admin accounts are created exclusively via the seed script using values from environment variables (`ADMIN_EMAIL`, `ADMIN_PASSWORD`). Fan accounts can be created freely through the Sign Up form on the live site.

### Option A — Create a fan account (recommended)

Visit https://krikbuzz-live-gilt.vercel.app/, click **Sign up**, and register with any email and a password of at least 8 characters. Fan accounts have full access to predictions, chat, and Ask Match.

### Option B — Pre-configured reviewer credentials

```
⚠️  PLACEHOLDER — must be filled in before submission
────────────────────────────────────────────────────
Fan account
  Email:    <REVIEWER_FAN_EMAIL>
  Password: <REVIEWER_FAN_PASSWORD>

Admin account (read-only dashboard access)
  Email:    <REVIEWER_ADMIN_EMAIL>
  Password: <REVIEWER_ADMIN_PASSWORD>
────────────────────────────────────────────────────
```

To create these accounts, set the admin variables in `server/.env` and run:

```bash
npm --prefix server run prisma:seed
```

Fan accounts can be created via `POST /api/auth/signup` or the Sign Up form.

---

## 8. AI Usage Log

### Model

The default Gemini model is `gemini-3.5-flash-lite`, configured in `server/src/config/env.js`. This can be overridden with the `GEMINI_MODEL` environment variable.

### Ask Match (`POST /api/matches/:id/ask`)

- Retrieves live match data from PostgreSQL using `getMatchWithScoreboard()`.
- Builds a structured prompt containing: match title, status, current innings, score, wickets, overs, run rate, target/required run rate (second innings), and last ball detail.
- Sends the prompt and user question to Gemini with `temperature: 0.2` and `maxOutputTokens: 200`.
- Answers are strictly grounded in retrieved match data. The system prompt instructs Gemini never to invent scores, players, or statistics.
- A 10-second `AbortController` timeout is applied. On timeout, quota exhaustion, auth error, or any other infrastructure failure, a safe fallback message is returned to the user and the endpoint always responds with HTTP 200.

### AI Commentary (`generateCommentary`)

- Triggered asynchronously after each ball is persisted to PostgreSQL and broadcast over WebSocket. It is never awaited — the simulator and live updates are completely independent.
- Builds a one-line delivery description (over, ball number, batsman, bowler, outcome) and sends it to Gemini with `temperature: 0.7` and `maxOutputTokens: 60`.
- On success, patches `Ball.commentary` in PostgreSQL via `db.ball.update`.
- Never overwrites an existing non-null commentary value.
- On any error (timeout, quota, auth, DB failure), commentary is silently left as `null`. The ball feed UI shows "Commentary loading…" for balls without commentary.
- An 8-second `AbortController` timeout is applied.
- The frontend polls for updated commentary 4 seconds after each new ball arrives via WebSocket, allowing time for Gemini to respond.

### Chat Moderation (`moderateMessage`)

- Every fan chat message is evaluated by Gemini before being persisted.
- Gemini is instructed to return a strict JSON response: `{"allowed":true}` or `{"allowed":false,"reason":"..."}`.
- A 5-second timeout is applied.
- **Fail-open:** on any infrastructure error (timeout, quota exhaustion, network failure, invalid API key, HTTP 4xx/5xx), the system falls back to local regex-based moderation rather than blocking the message.
- **Local fallback** catches: explicit death/violence threats, unambiguous slurs (word-boundary matched), and obvious repeated-word spam (5+ repetitions). Normal cricket discussion is never blocked.
- Only an explicit `{"allowed":false}` response from Gemini blocks a message with HTTP 422.

### Free Tier considerations

| Feature | `maxOutputTokens` | Timeout | On quota exhaustion |
|---|---|---|---|
| Ask Match | 200 | 10 s | Returns safe fallback string |
| AI Commentary | 60 | 8 s | Commentary left null, silently skipped |
| Chat Moderation | 60 | 5 s | Falls back to local regex moderation |

Gemini is never a hard dependency. All three features degrade gracefully when the API key is absent or quota is exhausted.

---

## 9. API Reference

Base URL (local): `http://localhost:4000/api`
Base URL (production): configured via `VITE_API_BASE_URL`

Authentication uses `Authorization: Bearer <token>` headers. Tokens are obtained from `/api/auth/login` or `/api/auth/signup`.

### Auth

#### `POST /api/auth/signup`

Register a new fan account.

**Request body:**
```json
{
  "name": "string (2–80 chars)",
  "email": "string (valid email)",
  "password": "string (8–128 chars)"
}
```

**Response `201`:**
```json
{ "user": { "id": "...", "name": "...", "email": "...", "role": "FAN" }, "token": "..." }
```

---

#### `POST /api/auth/login`

Authenticate an existing user.

**Request body:**
```json
{ "email": "string", "password": "string" }
```

**Response `200`:**
```json
{ "user": { "id": "...", "name": "...", "email": "...", "role": "FAN|ADMIN" }, "token": "..." }
```

---

#### `GET /api/auth/me`

Returns the authenticated user. Requires `Authorization` header.

**Response `200`:**
```json
{ "user": { "id": "...", "name": "...", "email": "...", "role": "..." } }
```

---

### Matches

#### `GET /api/matches`

List all matches with derived scoreboards.

**Response `200`:**
```json
{ "matches": [ { "id": "demo", "title": "...", "status": "LIVE", "scoreboard": { ... } } ] }
```

---

#### `GET /api/matches/:id`

Get a single match with its full scoreboard.

**Response `200`:** `{ "match": { ...matchFields, "scoreboard": { ... } } }`
**Response `404`:** `{ "error": "Match not found" }`

---

#### `GET /api/matches/:id/scoreboard`

Get the derived scoreboard only.

**Response `200`:**
```json
{
  "scoreboard": {
    "matchId": "demo",
    "title": "...",
    "status": "LIVE",
    "currentInnings": 1,
    "totalRuns": 87,
    "wickets": 3,
    "overs": "9.4",
    "runRate": 8.97,
    "target": null,
    "requiredRuns": null,
    "requiredRunRate": null,
    "lastBall": { ... },
    "innings": [ ... ],
    "lastSeq": 58
  }
}
```

---

#### `GET /api/matches/:id/balls?since=<seq>`

Get all balls with `seq > since`, ordered ascending. Used for WebSocket replay and commentary refresh.

**Query params:** `since` (integer, default `0`)

**Response `200`:** `{ "balls": [ { "id": "...", "seq": 1, "innings": 1, "overNumber": 1, "ballNumber": 1, "batsman": "...", "bowler": "...", "runs": 4, "extras": 0, "extraType": "NONE", "wickets": 0, "wicketType": null, "dismissedBatsman": null, "isLegal": true, "commentary": "..." | null, "createdAt": "..." } ] }`

---

### Predictions

#### `POST /api/matches/:id/predictions`

Submit an over prediction. Requires auth. FAN role only.

**Request body:**
```json
{ "innings": 1, "over": 5, "bucket": "6-10" }
```

Bucket values: `"0-5"`, `"6-10"`, `"11+"`

**Response `201`:** `{ "prediction": { "id": "...", "innings": 1, "overNumber": 5, "bucket": "MEDIUM", "points": null } }`
**Response `409`:** Over already started or prediction already submitted.

---

#### `GET /api/matches/:id/predictions/me`

Get the authenticated user's predictions for this match. Requires auth.

**Response `200`:** `{ "predictions": [ ... ] }`

---

#### `GET /api/matches/:id/leaderboard`

Get the points leaderboard for this match. Public.

**Response `200`:**
```json
{
  "leaderboard": [
    { "rank": 1, "userId": "...", "name": "...", "totalPoints": 23, "predictionsSubmitted": 4, "correctPredictions": 2 }
  ]
}
```

---

### Chat

#### `POST /api/matches/:id/chat`

Send a chat message. Requires auth. Subject to rate limiting and Gemini moderation.

**Request body:**
```json
{ "text": "string (1–500 chars)" }
```

**Response `201`:** `{ "message": { "id": "...", "matchId": "...", "userId": "...", "text": "...", "createdAt": "..." } }`
**Response `422`:** Message rejected by moderation.
**Response `429`:** Rate limit exceeded.

---

#### `GET /api/matches/:id/chat`

Get the latest 50 chat messages in chronological order. Requires auth.

**Response `200`:** `{ "messages": [ { "id": "...", "matchId": "...", "userId": "...", "text": "...", "createdAt": "..." } ] }`

---

### Ask Match

#### `POST /api/matches/:id/ask`

Ask a natural-language question about the live match. Requires auth. Answer is grounded in live match data from PostgreSQL.

**Request body:**
```json
{ "question": "string (1–300 chars)" }
```

**Response `200`:**
```json
{ "answer": "The current score is 87/3 after 9.4 overs at a run rate of 8.97." }
```

The endpoint always returns HTTP 200. If Gemini is unavailable, a safe fallback message is returned in the `answer` field.

---

### Health

#### `GET /api/health`

**Response `200`:** `{ "status": "ok" }`

---

### WebSocket

**URL:** `ws://localhost:4000/ws?matchId=<id>&since=<seq>`

Connect to receive live ball events and chat broadcasts for a match. The server replays all balls with `seq > since` on connection, then switches to live delivery.

**Incoming event types:**

| `type` | Description |
|---|---|
| `ball` | A new delivery was persisted. Contains full ball data including `commentary` (may be `null` initially). |
| `chat` | A new chat message was posted. Contains `message` object. |
| `prediction_locked` | An over's predictions are now locked. Contains `innings` and `overNumber`. |
| `prediction_settled` | An over's predictions have been scored. Contains `results` array. |
| `leaderboard_updated` | The leaderboard has changed. Contains updated `leaderboard` array. |
| `error` | Server-side error message. |

---

## 10. Project Structure

```
krikbuzz-live/
├── package.json                  # Root scripts (install:all, dev:*, test:*)
├── README.md
├── .gitignore
├── .env.example
├── client/
│   ├── package.json
│   ├── vite.config.js
│   ├── index.html
│   └── src/
│       ├── App.jsx               # Root component, WS connection, state
│       ├── api.js                # All fetch wrappers and WS URL builder
│       ├── index.css             # Tailwind v4 import
│       ├── main.jsx
│       └── components/
│           ├── AuthModal.jsx     # Login / signup modal
│           ├── AskPanel.jsx      # Ask Match UI (Gemini Q&A)
│           ├── AskPanel.test.js
│           ├── BallFeed.jsx      # Ball-by-ball feed with AI commentary
│           ├── BallFeed.test.js
│           ├── ChatPanel.jsx     # Fan chat with WS dedup
│           ├── ChatPanel.test.js
│           ├── LeaderboardPanel.jsx
│           └── PredictionPanel.jsx
└── server/
    ├── package.json
    ├── vitest.config.js
    ├── prisma/
    │   ├── schema.prisma         # 5 models: User, Match, Ball, Prediction, ChatMessage
    │   ├── seed.js               # Admin account seeder
    │   └── migrations/
    └── src/
        ├── app.js                # Express app factory
        ├── server.js             # HTTP server, WS, simulator startup
        ├── config/
        │   ├── db.js             # Prisma client, connect/disconnect helpers
        │   └── env.js            # Validated environment variable getters
        ├── controllers/
        │   ├── authController.js
        │   ├── askController.js
        │   ├── chatController.js
        │   ├── matchController.js
        │   └── predictionController.js
        ├── middleware/
        │   └── auth.js           # requireAuth, requireFan, requireAdmin
        ├── routes/
        │   ├── authRoutes.js
        │   └── matchRoutes.js
        ├── services/
        │   ├── askService.js         # Gemini-grounded match Q&A
        │   ├── authService.js
        │   ├── chatService.js
        │   ├── commentaryService.js  # Async AI commentary generation
        │   ├── matchService.js
        │   ├── moderationService.js  # Gemini + local fallback moderation
        │   ├── predictionService.js
        │   └── rateLimiter.js        # Upstash Redis / in-memory fallback
        ├── simulator/
        │   └── matchSimulator.js     # T20 delivery simulator
        ├── utils/
        │   ├── errors.js
        │   ├── predictions.js
        │   ├── scoreboard.js
        │   └── validation.js         # Zod schemas
        ├── websocket/
        │   └── wsServer.js           # Native ws server, replay, broadcast
        └── tests/
            ├── helpers/
            │   └── mockMatchDb.js
            ├── ask.test.js
            ├── auth.test.js
            ├── chat.test.js
            ├── commentary.test.js
            ├── db-config.test.js
            ├── health.test.js
            ├── matches.test.js
            ├── moderation.test.js
            ├── predictions.test.js
            ├── scoreboard.test.js
            ├── simulator.test.js
            └── websocket.test.js
```

---

## 11. Deployment

| Component | Platform | Notes |
|---|---|---|
| Frontend | Vercel | Vite build, auto-deploys from `main` branch |
| Backend | Render | Node.js web service, `npm --prefix server run start` |
| Database | Render PostgreSQL | Managed PostgreSQL instance |

### Production environment variables

Set all variables from [Section 6](#6-environment-variables) in the Render dashboard for the backend service and in the Vercel dashboard for the frontend.

For the frontend on Vercel, set:
```
VITE_API_BASE_URL=https://<your-render-backend>.onrender.com/api
VITE_WS_URL=wss://<your-render-backend>.onrender.com/ws
```

Run migrations on first deploy:
```bash
npx prisma migrate deploy
```

---

## 12. Known Limitations

- **Single match:** Only one demo match runs at a time. The match ID is fixed as `demo` by default.
- **Commentary latency:** AI commentary appears 4–8 seconds after a delivery, not instantly. Balls show "Commentary loading…" until Gemini responds.
- **Free Tier quota:** Gemini Free Tier has per-minute and per-day request limits. Under heavy load, commentary may be skipped and Ask Match may return fallback messages. This does not affect scoring, chat, or predictions.
- **bcrypt on Windows:** `bcrypt` uses native binaries. If installation fails on a machine without C++ Build Tools, switch to `bcryptjs` in `server/package.json`.
- **No email verification:** User accounts are created without email confirmation.
- **No admin UI:** Admin accounts can only be created via the seed script.

---

## 13. Security Notes

- Passwords are hashed with bcrypt (10 salt rounds by default).
- JWTs are signed with a secret of at least 32 characters and expire after 1 day.
- User roles are enforced server-side on every request — the JWT payload role is not trusted.
- `helmet` sets secure HTTP headers on all responses.
- CORS is restricted to the configured `CLIENT_ORIGIN`.
- Chat messages are validated (1–500 chars), rate-limited, and moderated before persistence.
- Ask Match questions are validated (1–300 chars) and the Gemini prompt is constructed server-side — user input is never interpolated unsanitised into SQL or shell commands.
- The `GEMINI_API_KEY` is never exposed to the client.
- All environment secrets are loaded from `.env` files that are excluded from version control via `.gitignore`.

---

*Built with React 19, Vite 6, Tailwind CSS 4, Node.js 20, Express 4, PostgreSQL, Prisma 6, native WebSockets, and Google Gemini.*
