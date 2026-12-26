# Krikbuzz Live — System Architecture

**Repository:** https://github.com/atharv-2411/krikbuzz-live  
**Live Application:** https://krikbuzz-live-gilt.vercel.app/

Krikbuzz Live is a full-stack, real-time cricket match centre that pairs an always-on T20 match simulator and persistent WebSocket feed with fan over predictions, moderated live chat, asynchronous AI commentary, and grounded match Q&A powered by Google Gemini.

---

## 1. System Architecture Diagram

```mermaid
flowchart LR
    User["User / Browser"]

    subgraph Vercel["Vercel (Frontend Hosting)"]
        Client["React 19 + Vite 6 + Tailwind v4 SPA<br/>(App.jsx, api.js, Panels)"]
    end

    subgraph RenderApp["Render (Backend Web Service)"]
        Express["Express 4 REST API<br/>(app.js, routes, controllers)"]
        Auth["JWT + bcrypt Auth<br/>(authService.js, auth.js)"]
        WS["Native WebSocket Server (/ws)<br/>(wsServer.js)"]
        Sim["Always-Live Match Simulator<br/>(matchSimulator.js)"]
        RateLimit["Chat Rate Limiter<br/>(rateLimiter.js)"]
        AIServices["AI Services<br/>(askService, commentaryService, moderationService)"]
        Prisma["Prisma 6 ORM<br/>(db.js)"]
    end

    subgraph RenderDB["Render Managed Storage"]
        PG[("PostgreSQL Database<br/>(User, Match, Ball, Prediction, ChatMessage)")]
    end

    Upstash[("Upstash Redis (Optional)<br/>REST Rate-Limit Store")]
    Gemini["Google Gemini API<br/>(@google/genai)"]

    User -->|"HTTPS"| Client
    Client -->|"REST JSON + Bearer JWT<br/>(/api/auth, /api/matches, /predictions, /chat, /ask)"| Express
    Client <-->|"WSS (/ws?matchId=demo&since=seq)<br/>Ball replay, live balls, chat, predictions"| WS

    Express --> Auth
    Express --> RateLimit
    Express --> AIServices
    Express --> Prisma

    Auth --> Prisma
    Sim -->|"1. Persist sequenced Ball"| Prisma
    Sim -->|"2. Post-commit broadcastBall()"| WS
    Sim -->|"3. Detached generateCommentary()"| AIServices
    Sim -->|"4. Settle overs & broadcast"| WS

    RateLimit -.->|"If configured"| Upstash
    AIServices -->|"HTTPS (@google/genai)<br/>Ask, Commentary, Moderation"| Gemini
    WS -->|"Paginated seq > since replay"| Prisma
    Prisma <-->|"SQL / Transactions"| PG
```

**Communication highlights:**
- The browser **never** communicates directly with Google Gemini, PostgreSQL, or Upstash Redis. All external credentials (`DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `UPSTASH_REDIS_REST_*`) remain strictly on the Render backend.
- **Authentication flow:** `POST /api/auth/signup` and `POST /api/auth/login` issue HS256-signed JWTs. Protected routes verify the token and reload the authoritative user record and role (`FAN` / `ADMIN`) from PostgreSQL via `requireAuth`.
- **Chat flow:** `POST /api/matches/:id/chat` authenticates the user, enforces the rate limit (`5` messages per `10s` by default), moderates text via Gemini (or local fallback), persists `ChatMessage` in PostgreSQL, and only then broadcasts `{ type: "chat", message }` over `/ws`.
- **Ask Match flow:** `POST /api/matches/:id/ask` loads live match scoreboard state from PostgreSQL via `getMatchWithScoreboard()`, sends grounded context + question to Gemini, and returns `{ answer }`.

---

## 2. Application Architecture

The repository is an ES-module (`"type": "module"`) monorepo with independent `client/` and `server/` packages.

### Frontend (`client/src/`)
- **`api.js`:** Centralizes `fetch` wrappers (`requestJson` + `api` object) with `Authorization: Bearer <token>` injection, and `buildWsUrl(matchId, since)` which resolves `VITE_WS_URL` or derives `ws:` / `wss:` from `window.location`.
- **`App.jsx`:** Root match centre component. Restores JWT sessions via `api.me()`, fetches initial scoreboard and leaderboard, opens the native WebSocket connection (`buildWsUrl('demo', lastSeqRef.current)`), debounces scoreboard refreshes on new balls (`150ms`), routes `prediction_locked`, `prediction_settled`, `leaderboard_updated`, and `chat` events to child components, and handles automatic reconnect (`2000ms` delay).
- **UI Components (`client/src/components/`):**
  - `AuthModal.jsx`: Login and Fan Sign-Up modal (`login` / `signup` tabs).
  - `PredictionPanel.jsx`: Displays current innings/over and `0-5`, `6-10`, `11+` buckets; locks controls when unauthenticated, `ADMIN`, already submitted, or over started.
  - `LeaderboardPanel.jsx`: Renders ranked users (`rank`, `name`, `totalPoints`, `predictionsSubmitted`, `correctPredictions`) updated via REST and `leaderboard_updated` WS events.
  - `BallFeed.jsx`: Displays the latest `12` deliveries (`DISPLAY_COUNT = 12`) with outcome badges (`formatOutcome`, `outcomeStyle`), deduplicated merging (`mergeBall`), and a `4000ms` delayed `GET /api/matches/:id/balls` refresh to pick up async AI commentary.
  - `AskPanel.jsx`: Authenticated Q&A form (`1–300` chars, `canAsk`, `classifyAskError`) calling `POST /api/matches/:id/ask`.
  - `ChatPanel.jsx`: Authenticated live fan chat (`1–500` chars), loads history via `GET /api/matches/:id/chat`, deduplicates REST + WS messages by `id` (`mergeIncoming`), and maps `422`/`429`/`401` errors (`classifyError`).

### Backend (`server/src/`)
- **`server.js`:** Validates required env vars (`DATABASE_URL`, `JWT_SECRET`), connects Prisma to PostgreSQL, ensures the `demo` match exists (`ensureDemoMatch`), initializes the rate limiter (`createRateLimiter`), attaches `wsHub` (`attachWebSocketServer`), builds the Express app (`createApp`), starts `startDemoSimulator`, and coordinates graceful `SIGINT`/`SIGTERM` shutdown (simulator → WebSocket hub → HTTP server → Prisma disconnect).
- **`app.js`:** Express factory configuring `helmet`, `cors`, `express.json({ limit: '1mb' })`, `GET /api/health`, `/api/auth`, `/api/matches`, 404 fallback, and centralized error handling (including Prisma `P2002` → `409`, `P2025` → `404`, and malformed JSON → `400`).
- **Routes & Controllers:**
  - `routes/authRoutes.js` + `controllers/authController.js`: `signup`, `login`, `me`.
  - `routes/matchRoutes.js` + `controllers/matchController.js`, `predictionController.js`, `chatController.js`, `askController.js`: Match, scoreboard, balls, predictions, leaderboard, chat, and Ask Match endpoints.
- **Middleware (`middleware/auth.js`):**
  - `createRequireAuth(db)` / `requireAuth`: Extracts Bearer JWT, verifies signature/expiry (`HS256`), and reloads the user from PostgreSQL (`SAFE_USER_SELECT`).
  - `requireAdmin`: Enforces `req.user.role === 'ADMIN'`.
  - `requireFan`: Enforces `req.user.role === 'FAN'` for prediction submission.
- **Services & Utilities:**
  - `services/authService.js`: `bcrypt` password hashing/comparison, dummy-hash timing mitigation on unknown emails, JWT sign/verify, `signupUser` (hardcodes `role: 'FAN'`), `loginUser`.
  - `services/matchService.js`: `ensureDemoMatch`, `listMatches`, `getMatchWithScoreboard`, `getBallsSince`, `getBallsBatch`, and `appendBall` (row-locked transaction).
  - `utils/scoreboard.js`: Pure derivation of innings and match scoreboards (`calculateInningsScoreboard`, `calculateMatchScoreboard`, `formatOvers`, `calculateRunRate`, `getActiveCycleStartInnings`) from persisted `Ball` rows.
  - `simulator/matchSimulator.js`: `MatchSimulator` singleton (`startDemoSimulator`, `stopDemoSimulator`), `pickDeliveryOutcome`, `buildNextDelivery`, drift-compensated scheduling, and continuous innings cycling.
  - `websocket/wsServer.js`: `attachWebSocketServer`, `formatBallEvent`, `broadcastBall`, `broadcastEvent`, paginated replay + live buffering, ping/pong heartbeat (`30000ms`), slow-client backpressure caps.
  - `services/predictionService.js` + `utils/predictions.js`: `submitPrediction`, `settleOverPredictions`, `computeLeaderboardFromDb`, `handleBallPredictionLifecycle`.
  - `services/chatService.js`, `services/moderationService.js`, `services/rateLimiter.js`: Chat persistence/history, Gemini moderation + `localModerate` fallback, Upstash Redis / in-memory rate limiting.
  - `services/askService.js`: Grounded match Q&A via `askMatch`.
  - `services/commentaryService.js`: Detached async `generateCommentary` + `generateCommentaryText`.

---

## 3. Database Data Model

Defined in `server/prisma/schema.prisma` (with initial migration `server/prisma/migrations/20261222000000_init/migration.sql`):

```mermaid
erDiagram
    User {
        String id PK
        String name
        String email UK
        String passwordHash
        UserRole role
        DateTime createdAt
    }

    Match {
        String id PK
        String title
        MatchStatus status
        Int currentInnings
        DateTime createdAt
    }

    Ball {
        String id PK
        String matchId FK
        Int seq
        Int innings
        Int overNumber
        Int ballNumber
        String batsman
        String bowler
        Int runs
        Int extras
        ExtraType extraType
        Int wickets
        WicketType wicketType
        String dismissedBatsman
        Boolean isLegal
        String commentary
        DateTime createdAt
    }

    Prediction {
        String id PK
        String userId FK
        String matchId FK
        Int innings
        Int overNumber
        PredictionBucket bucket
        Int points
        DateTime createdAt
    }

    ChatMessage {
        String id PK
        String userId FK
        String matchId FK
        String text
        DateTime createdAt
    }

    User ||--o{ Prediction : "submits"
    User ||--o{ ChatMessage : "posts"
    Match ||--o{ Ball : "records"
    Match ||--o{ Prediction : "receives"
    Match ||--o{ ChatMessage : "hosts"
```

### Key Constraints, Indexes, and Design Notes
- **Primary keys:** All five models use `String @id @default(cuid())` (for `demo`, `ensureDemoMatch` explicitly creates the `Match` row with `id: "demo"`).
- **Foreign keys (all `onDelete: Cascade`):**
  - `Ball.matchId` → `Match.id`
  - `Prediction.userId` → `User.id`, `Prediction.matchId` → `Match.id`
  - `ChatMessage.userId` → `User.id`, `ChatMessage.matchId` → `Match.id`
- **Unique constraints:**
  - `User.email` (`@unique`)
  - `Ball`: `@@unique([matchId, seq])` — guarantees a strict, gap-free sequence per match for WebSocket `since` replay.
  - `Prediction`: `@@unique([userId, matchId, innings, overNumber])` — enforces at most one prediction per user per match, innings, and over at the database layer.
- **Indexes:**
  - `User(role)`, `Match(status)`
  - `Ball(matchId, innings, overNumber)`, `Ball(matchId, createdAt)`
  - `Prediction(matchId, innings, overNumber)`, `Prediction(userId, matchId)`
  - `ChatMessage(matchId, createdAt)`, `ChatMessage(userId)`
- **Preserving match history:** When a 2-innings cycle ends (`COMPLETED`), `MatchSimulator` increments `currentInnings` (`1/2` → `3/4` → `5/6`) rather than deleting `Ball` rows. `calculateMatchScoreboard` isolates the active cycle via `getActiveCycleStartInnings()`.
- **Nullable `Ball.commentary` (`String?`):** Allows `appendBall()` to commit the delivery immediately and return/broadcast it without waiting for Gemini. `generateCommentary()` later patches `Ball.commentary` via `db.ball.update`.
- **Prediction settlement state:** `Prediction.points` is nullable (`Int?`): `null` indicates pending settlement; `0`, `3`, or `10` indicates settled.

---

## 4. Real-Time Match Processing

```mermaid
sequenceDiagram
    participant Sim as MatchSimulator
    participant DB as PostgreSQL (Prisma)
    participant WS as wsServer (/ws)
    participant Gemini as Google Gemini API
    participant Client as React Frontend

    Sim->>DB: appendBall() in $transaction (FOR UPDATE on Match)
    DB-->>Sim: Committed Ball (seq = N)
    Sim->>WS: wsHub.broadcastBall(ball)
    WS-->>Client: {"type":"ball","seq":N,"ball":{...}}
    Sim-)Gemini: generateCommentary(ball) [detached, non-blocking]
    Sim->>DB: handleBallPredictionLifecycle() [lock / settle if over complete]
    opt Over started or settled
        WS-->>Client: prediction_locked / prediction_settled / leaderboard_updated
    end
    Client->>DB: GET /api/matches/demo/scoreboard (150ms debounced)
    Gemini-->>Sim: Short commentary sentence (or null on failure)
    Sim->>DB: db.ball.update({ commentary })
    Client->>DB: GET /api/matches/demo/balls?since=... (after 4000ms)
    DB-->>Client: Updated Ball rows with commentary
```

### Ball Lifecycle
1. **Delivery generation:** `MatchSimulator.tick()` runs on a drift-compensated `setTimeout` loop (`SIMULATOR_INTERVAL_MS`, default `2500ms`, max `3000ms`). `pickDeliveryOutcome()` and `buildNextDelivery()` compute runs, extras, wickets, and legality.
2. **Atomic persistence & monotonic `seq`:** `appendBall()` opens a Prisma `$transaction`, acquires a row lock (`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`), reads `max(seq) + 1`, inserts the `Ball`, and retries up to `3` times on `P2002`.
3. **Post-commit broadcast:** Only inside `onBallPersisted` (after the DB transaction commits) does `wsHub.broadcastBall(ball)` fan out `{ type: "ball", seq, ball }` to subscribers of that `matchId`.
4. **Scoreboard update:** `App.jsx` tracks `lastSeqRef.current` and schedules a `150ms`-debounced `GET /api/matches/demo/scoreboard` call, where the server derives totals strictly from persisted `Ball` rows.
5. **Async AI commentary & UI refresh:** `generateCommentary(ball, prisma)` runs detached (`.catch(() => {})`) and updates `Ball.commentary` when Gemini responds. `BallFeed.jsx` waits `4000ms` after a new `latestBallSeq` and calls `GET /api/matches/demo/balls?since=...` to merge `commentary` into existing ball rows via `mergeBall()`.

### Race-Safe WebSocket Replay (`since`)
When a client connects to `/ws?matchId=demo&since=55`:
1. `wsServer.js` validates `matchId` and `since` (`1008` on invalid params, `4404` if match missing).
2. The client is registered in `replaying` state **before** querying PostgreSQL, so any live `broadcastBall()` during replay is buffered in `client.liveBuffer` (capped at `500` items).
3. `runReplayAndHandoff()` fetches persisted balls with `seq > since` in ascending batches of `100` (`getBallsBatch`) and sends each ball, updating `client.lastSentSeq`.
4. If `liveBuffer` jumped past `lastSentSeq + 1`, up to `3` gap catch-up passes query PostgreSQL for missed sequences.
5. `liveBuffer` is sorted ascending, deduplicated (`event.seq > client.lastSentSeq`), flushed synchronously, and the client transitions to `live`.

---

## 5. API and WebSocket Architecture

### REST API Endpoints
Base paths: `/api/health`, `/api/auth/*`, `/api/matches/*`

| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | Public | Returns `200` `{"status":"ok"}` |
| `POST` | `/api/auth/signup` | Public | Registers a `FAN` user (`bcrypt`), returns `{ user, token }` (`201`) |
| `POST` | `/api/auth/login` | Public | Authenticates user, returns `{ user, token }` (`200`) |
| `GET` | `/api/auth/me` | `requireAuth` | Returns `{ user }` from PostgreSQL (`200`) |
| `GET` | `/api/matches` | Public | Lists matches with derived scoreboards (`200`) |
| `GET` | `/api/matches/:id` | Public | Returns single match + scoreboard (`200` / `404`) |
| `GET` | `/api/matches/:id/scoreboard` | Public | Returns derived `{ scoreboard }` (`200` / `404`) |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Returns `{ balls }` with `seq > since` ascending (`200` / `400` / `404`) |
| `POST` | `/api/matches/:id/predictions` | `requireAuth`, `requireFan` | Submits `{ innings, over, bucket }` (`201` / `400` / `403` / `409`) |
| `GET` | `/api/matches/:id/predictions/me` | `requireAuth` | Returns authenticated user's predictions for match (`200`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | Returns ranked settled-prediction leaderboard (`200`) |
| `POST` | `/api/matches/:id/chat` | `requireAuth` | Rate-limits, moderates, persists, and broadcasts `{ text }` (`201` / `422` / `429`) |
| `GET` | `/api/matches/:id/chat` | `requireAuth` | Returns latest `50` chat messages chronologically (`200`) |
| `POST` | `/api/matches/:id/ask` | `requireAuth` | Grounded match Q&A `{ question }` → `200 { answer }` |

### WebSocket Endpoint
- **URL:** `ws://localhost:4000/ws?matchId=<id>&since=<seq>` (or `wss://...` in production)
- **Ball event format:**
  ```json
  {
    "type": "ball",
    "seq": 1,
    "ball": {
      "id": "...",
      "matchId": "demo",
      "seq": 1,
      "innings": 1,
      "overNumber": 1,
      "ballNumber": 1,
      "batsman": "A. Sharma",
      "bowler": "M. Starc",
      "runs": 4,
      "extras": 0,
      "extraType": "NONE",
      "wickets": 0,
      "wicketType": null,
      "dismissedBatsman": null,
      "isLegal": true,
      "commentary": null,
      "createdAt": "..."
    }
  }
  ```
- **Chat event format** (emitted to `live` subscribers after DB insert):
  ```json
  {
    "type": "chat",
    "message": {
      "id": "...",
      "matchId": "demo",
      "userId": "...",
      "text": "...",
      "createdAt": "..."
    }
  }
  ```
- **Prediction events:** `prediction_locked`, `prediction_settled`, `leaderboard_updated`.
- **Error event:** `{ "type": "error", "error": "Invalid JSON message" | "Unsupported message type" }`.

---

## 6. AI Architecture

All AI features use the official `@google/genai` SDK (`GoogleGenAI`) with `GEMINI_MODEL` defaulting to `gemini-3.5-flash-lite` in `server/src/config/env.js`.

- **Ask Match (`services/askService.js`):**
  - Calls `getMatchWithScoreboard(matchId, db)` to build structured match context (title, status, current innings, score/wickets/overs, run rate, target/required runs/RRR if second innings, last ball, and innings summaries).
  - Prompts Gemini with `temperature: 0.2`, `maxOutputTokens: 200`, and a strict system instruction forbidding invented scores, players, or stats.
  - Configured with a `10000ms` timeout timer and maps missing keys, `429` quota errors, `401`/`403` auth errors, timeouts, or empty responses to safe plain-text fallback answers (HTTP `200`).
- **Async Ball Commentary (`services/commentaryService.js`):**
  - `generateCommentary(ball, prisma)` is invoked fire-and-forget from `onBallPersisted` so Gemini latency or outages **never** delay ball persistence, simulator cadence, or WebSocket delivery.
  - Uses `buildDeliveryDescription(ball)`, `temperature: 0.7`, `maxOutputTokens: 60`, and an `8000ms` timeout timer.
  - Skips if `ball.commentary` is already populated; swallows errors and leaves `Ball.commentary` as `null` when unavailable.
- **Chat Moderation (`services/moderationService.js`):**
  - `moderateMessage(text)` sends fan messages to Gemini (`temperature: 0`, `maxOutputTokens: 60`, `5000ms` timeout timer) requesting strict single-line JSON (`{"allowed":true}` or `{"allowed":false,"reason":"..."}`).
  - **Fail-open with local fallback:** If `GEMINI_API_KEY` is absent, or Gemini returns a `429` quota error, `400`/`401`/`403`/`404`/`500`/`503`, network error, or timeout, `localModerate(text)` runs deterministic regex checks for explicit violence threats, slurs, and repeated-word spam (`5+` repetitions). Unparseable/empty responses fail open (`{ allowed: true }`) so Free Tier rate limits never break fan chat.

---

## 7. Technical Trade-offs and Design Decisions

| Decision | Rationale | Trade-offs / Disadvantages |
|---|---|---|
| **PostgreSQL for match state** | ACID transactions, `SELECT ... FOR UPDATE` row locking, and `@@unique` constraints enforce monotonic `seq`, one prediction per over, and race-safe over locking. | Cross-region cloud DB round-trips add latency (mitigated in `MatchSimulator` via active-cycle caching and drift-compensated scheduling). |
| **Prisma 6 ORM** | Type-safe schema, reproducible SQL migrations, and clean `$transaction` support in ESM Node.js. | Requires raw SQL (`$queryRaw`) for explicit `FOR UPDATE` row locking. |
| **Native `ws` over Socket.IO** | Lightweight protocol, direct `/ws?matchId=...&since=...` query contract, explicit `bufferedAmount` backpressure checks, and custom replay state machine. | No built-in rooms or automatic HTTP long-polling fallback (handled with explicit `matchSubscribers` map and client reconnect loop). |
| **Sequence-based replay (`since`)** | Guarantees zero missed or duplicated balls across reconnects without persisting per-client cursors on the server. | Only `ball` events are replayed by `seq`; non-ball events (`chat`, `prediction_*`) are live-only and recovered via REST (`GET /chat`, `GET /leaderboard`). |
| **Persist before broadcast** | Guarantees clients never render phantom balls that failed to commit to PostgreSQL. | Adds one DB transaction round-trip before WebSocket fan-out. |
| **Detached AI commentary + nullable `Ball.commentary`** | Keeps match simulation (`<= 3s`) and WebSocket broadcasts completely immune to Gemini latency or Free Tier limits. | Commentary appears asynchronously (`~4s+` later) via a scheduled `GET /balls` poll rather than an immediate push event, and remains `null` if quota is exhausted. |
| **Gemini Free Tier + local moderation fallback** | Zero-cost AI capabilities while keeping chat functional during quota exhaustion or key absence. | Local regex fallback catches only explicit threats, slurs, and obvious spam — subtler toxicity may pass when Gemini is unavailable. |
| **REST for history + WS for live events** | Clean separation of concerns: cacheable/paginated REST queries for initial state and `since` catch-up, low-latency WS for live pushes. | Client must reconcile initial REST state with live WS stream (handled via `lastSeqRef` and `mergeIncoming` / `mergeBall`). |
| **Vercel (client) + Render (server & DB)** | Zero-ops static CDN hosting for Vite SPA and persistent Node.js process for the `ws` hub and simulator. | Free-tier Render services can sleep on inactivity or incur cross-region latency to managed Postgres. |

---

## 8. Security and Reliability

- **Password & Token Security:** Passwords are hashed with `bcrypt` (`BCRYPT_SALT_ROUNDS`, default `10`). Login performs a dummy `bcrypt.compare` when an email is not found to mitigate timing enumeration, and returns a generic `401` error. JWTs require `JWT_SECRET` ≥ `32` characters, are pinned to `HS256`, and expire in `JWT_EXPIRES_IN` (`1d` default).
- **Server-Side Role Enforcement:** `signupUser` hardcodes `role: 'FAN'` (ignoring client-supplied roles via Zod `.strip()`). `requireAuth` reloads the user from PostgreSQL on every request so JWT role claims cannot be forged or stale. `requireFan` blocks `ADMIN` accounts from predictions (`403`).
- **Input Validation:** Zod schemas (`validation.js`) validate all auth, match ID, `since`, prediction, chat, and Ask Match inputs before service execution.
- **Rate Limiting (`rateLimiter.js`):** Caps fan chat at `5` messages per `10s` per `(matchId, userId)` (`CHAT_RATE_LIMIT_MAX`, `CHAT_RATE_LIMIT_WINDOW_MS`), using Upstash Redis (`rl:chat:<matchId>:<userId>`) when `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set, or an in-memory `Map` fallback otherwise.
- **HTTP Hardening & CORS:** `helmet()` sets security headers; `cors()` restricts origins to `CLIENT_ORIGIN`, `http://localhost:5173`, and `*.vercel.app` (plus non-browser requests without `Origin`).
- **WebSocket Reliability:** `30s` ping/pong heartbeat terminates dead sockets; `maxPayload` (`16 KB`), `maxBufferedBytes` (`1 MB`), and `maxReplayBufferSize` (`500`) disconnect slow/abusive clients (`1013`).
- **Secrets Hygiene:** All secrets live in `server/.env` (excluded via `.gitignore`) and are never logged or sent to the client.

---

## 9. Deployment Architecture

- **Frontend (Vercel):** Hosts the Vite production bundle (`client/dist/`). Configured with `VITE_API_BASE_URL` pointing to the Render HTTPS `/api` URL and `VITE_WS_URL` pointing to the Render WSS `/ws` URL.
- **Backend (Render Web Service):** Runs `node src/server.js` (`npm --prefix server run start`) as a persistent Node.js process to keep the `MatchSimulator` loop and `/ws` WebSocket connections alive.
- **Database (Render PostgreSQL):** Managed PostgreSQL instance connected via `DATABASE_URL` with Prisma migrations applied via `prisma migrate deploy`.
- **AI (Google AI Studio / Gemini API):** Accessed exclusively server-side by the Render backend using `GEMINI_API_KEY`.

---

## 10. Architecture Limitations

Confirmed directly from the codebase:
1. **Single active match (`demo`):** `server.js` starts one simulator for `DEMO_MATCH_ID` (`demo`), and `client/src/App.jsx` hardcodes `MATCH_ID = 'demo'`. Multi-match UI/simulators are not implemented.
2. **Gemini Free Tier & availability:** `askService`, `commentaryService`, and `moderationService` depend on `GEMINI_API_KEY` and Google AI Studio rate/daily quotas. Under quota exhaustion (`429`), commentary stays `null`, Ask Match returns a fallback message, and chat falls back to `localModerate`.
3. **Timeout signal wiring:** `askService.js`, `commentaryService.js`, and `moderationService.js` create an `AbortController` with `setTimeout` (`10s` / `8s` / `5s`), but `controller.signal` is not passed into `ai.models.generateContent(...)`, so slow SDK calls are bounded only by underlying HTTP/SDK behavior rather than an active fetch abort.
4. **Commentary delivery mechanism:** AI commentary is written to PostgreSQL asynchronously without emitting a dedicated WebSocket `commentary` event; `BallFeed.jsx` polls `GET /api/matches/demo/balls` `4000ms` after each new ball (`COMMENTARY_REFRESH_DELAY_MS`), so commentary appearing after `4000ms` waits until the next ball's refresh cycle.
5. **In-memory fallbacks & single-instance state:**
   - When Upstash Redis env vars are absent, `rateLimiter.js` uses an in-memory `Map` (not shared across multiple server instances and reset on restart, with no periodic expired-entry pruning).
   - `wsServer.js` stores `matchSubscribers` in process memory (single backend instance).
6. **Hosting & simulator uptime:** Because `MatchSimulator` runs inside the Render Node.js process, if the Render service restarts or spins down on a free/idle tier, deliveries pause until the process wakes, and transient DB reachability blips pause ticks until PostgreSQL reconnects.
7. **No admin UI:** Admin accounts are seeded via `server/prisma/seed.js`; there is no admin management dashboard in `client/`.
8. **Chat history sender names:** `GET /api/matches/:id/chat` and `POST /api/matches/:id/chat` (`chatService.js`) return `{ id, matchId, userId, text, createdAt }` without a `userName` field, so `ChatPanel.jsx` labels other users as `"Fan"` and the sender as `"You"`.
