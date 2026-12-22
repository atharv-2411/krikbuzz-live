# Krikbuzz Live — Project Status

## Current Phase
- **Phase 6 — Over Predictions, Locking, Scoring & Leaderboard:** Implemented (awaiting local test, frontend build, and live verification before Phase 7)

## Completed in Phase 6
- **Database migrations:** **None required.** Reused existing `Prediction` model and `@@unique([userId, matchId, innings, overNumber])`. API buckets (`0-5`, `6-10`, `11+`) map cleanly to existing `PredictionBucket` enum values (`LOW`, `MEDIUM`, `HIGH`).
- **Prediction APIs:**
  - `POST /api/matches/:id/predictions` (`requireAuth` + `requireFan`): accepts `{ innings, over, bucket }`, strips client-supplied `points`/`userId`, validates match/innings/over/bucket, enforces one prediction per `(userId, matchId, innings, overNumber)` (`409`), and locks once the first ball of the over is persisted (`409`).
  - `GET /api/matches/:id/predictions/me` (`requireAuth`): returns the authenticated user's predictions for the match.
  - `GET /api/matches/:id/leaderboard`: public ranked leaderboard derived strictly from settled predictions (`rank`, `userId`, `name`, `totalPoints`, `predictionsSubmitted`, `correctPredictions`), deterministic tie-breaking (`totalPoints` desc → `correctPredictions` desc → `predictionsSubmitted` asc → `name` asc → `userId` asc), empty array when nothing settled, zero private fields exposed.
- **Locking & settlement logic ([predictions.js](file:///d:/krikbuzz-live/server/src/utils/predictions.js), [predictionService.js](file:///d:/krikbuzz-live/server/src/services/predictionService.js)):**
  - Both `submitPrediction` and `appendBall` acquire PostgreSQL row lock `SELECT "id" FROM "Match" WHERE "id" = $1 FOR UPDATE` so late predictions cannot race past the first ball.
  - Exact bucket = `10` pts, adjacent bucket = `3` pts, incorrect = `0` pts (`0-5` → `6-10` → `11+`).
  - Settles after 6 legal deliveries (wides/no-balls excluded from legal count; all extras included in over runs) OR partial over at `INNINGS_BREAK`/`COMPLETED`.
  - Conditional `updateMany({ where: { id, points: null } })` prevents duplicate settlement.
- **WebSocket events (post-commit only, no Redis):**
  - `prediction_locked` (on first delivery of an over)
  - `prediction_settled` (after settlement transaction commits)
  - `leaderboard_updated` (after settlement transaction commits)
  - Preserves existing `/ws?matchId=...&since=...` ball replay contract.
- **Frontend changes (`client/`):**
  - Added [api.js](file:///d:/krikbuzz-live/client/src/api.js), [AuthBar.jsx](file:///d:/krikbuzz-live/client/src/components/AuthBar.jsx), [PredictionPanel.jsx](file:///d:/krikbuzz-live/client/src/components/PredictionPanel.jsx), [LeaderboardPanel.jsx](file:///d:/krikbuzz-live/client/src/components/LeaderboardPanel.jsx), and updated [App.jsx](file:///d:/krikbuzz-live/client/src/App.jsx) with live scoreboard, fan auth, prediction locking/submission/settlement feedback, and live leaderboard updates. No hardcoded mock prediction results.
- **Tests added:** [predictions.test.js](file:///d:/krikbuzz-live/server/src/tests/predictions.test.js) (9 deterministic test suites covering scoring, extras, legal-ball count, auth/role/validation, duplicate prevention, locking on first delivery incl. wide, settlement, partial-over settlement, idempotent settlement, leaderboard tie-breaking, private-field protection, and native WS events).
- **Verification note:** `run_command` remains blocked in this environment (`exec: "d:\\krikbuzz-live\\powershell": executable file not found in %PATH%`), so tests and client build have **not** been executed here. Run the commands below locally.
- **Remaining limitations:**
  - Realtime chat, 5/10s rate limit, AI moderation, async AI commentary, and Ask the Match are deferred to Phase 7+.
  - On `client/` page load, `lockedOvers` starts from `scoreboard.lastBall` + live WS events (backend remains the authoritative lock).

## Phase 5 Verification Results (User-Executed)
- `npm run test:server`: Passed (**7/7 test files, 56/56 tests passed**, 0 failed):
  - `db-config.test.js`: 8/8 passed
  - `health.test.js`: 2/2 passed
  - `auth.test.js`: 18/18 passed
  - `scoreboard.test.js`: 6/6 passed
  - `matches.test.js`: 7/7 passed
  - `simulator.test.js`: 5/5 passed
  - `websocket.test.js`: 10/10 passed
- Server startup verified: `Krikbuzz Live server listening on http://localhost:4000` and `WebSocket server listening on ws://localhost:4000/ws`.
- Postman manual check: Both Connection A (`since=0`) and Connection B (`since=55`) connected successfully.
- Resilience observed: A transient Render PostgreSQL reachability blip was caught safely by `MatchSimulator` without crashing the server or WebSocket hub (cache invalidated to resync on recovery).

## Completed in Phase 5
- **WebSocket endpoint:** `ws://localhost:4000/ws?matchId=demo&since=0` using native `ws` package (`noServer: true` attached to existing HTTP server on port `4000`). No Socket.IO.
- **Event format:**
  - Ball events: `{ "type": "ball", "seq": <int>, "ball": { id, matchId, seq, innings, overNumber, ballNumber, batsman, bowler, runs, extras, extraType, wickets, wicketType, dismissedBatsman, isLegal, commentary, createdAt } }`.
  - Extensible `broadcastEvent(matchId, event)` ready for future phases (`commentary`, `chat`, `wicket`) without modifying Phases 1–4.
- **Race-safe replay & live handoff in [wsServer.js](file:///d:/krikbuzz-live/server/src/websocket/wsServer.js):**
  1. Validates `matchId` & `since` (closes with `1008` on invalid params, `4404` on unknown match).
  2. Registers client in `replaying` state **before** PostgreSQL replay starts, buffering live broadcasts.
  3. Replays persisted deliveries strictly `seq > since` in ascending order using paginated batches (`getBallsBatch` in [matchService.js](file:///d:/krikbuzz-live/server/src/services/matchService.js)).
  4. Runs bounded gap catch-up if buffered live events jump past the DB snapshot.
  5. Atomically sorts, deduplicates (`seq > lastSentSeq`), flushes `liveBuffer`, and switches client to `live`.
- **Reliability safeguards:** Ping/pong heartbeat (30s default), disconnect/error cleanup, malformed message error response, slow-client backpressure (`maxBufferedBytes` 1 MB & `maxReplayBufferSize` 500 → close code `1013`), graceful shutdown (`1001`) wired in [server.js](file:///d:/krikbuzz-live/server/src/server.js) before HTTP & Prisma close.
- **Persistence-first guarantee:** `wsHub.broadcastBall(ball)` is wired exclusively inside `MatchSimulator`'s `onBallPersisted` callback — never called before PostgreSQL commit.
- **Files created / modified:**
  - Created [wsServer.js](file:///d:/krikbuzz-live/server/src/websocket/wsServer.js) and [websocket.test.js](file:///d:/krikbuzz-live/server/src/tests/websocket.test.js) (10 tests).
  - Updated [matchService.js](file:///d:/krikbuzz-live/server/src/services/matchService.js) (added `getBallsBatch`), [server.js](file:///d:/krikbuzz-live/server/src/server.js) (attached WS hub + post-persist broadcast + graceful shutdown), and [mockMatchDb.js](file:///d:/krikbuzz-live/server/src/tests/helpers/mockMatchDb.js) (added `take` support).
- **Schema / migration changes:** None.
- **Verification note:** `run_command` remains blocked in this environment (`exec: "d:\\krikbuzz-live\\powershell": executable file not found in %PATH%`), so tests and Postman manual verification must be run locally.
- **Remaining limitations:**
  - AI commentary, chat, and predictions events are not implemented yet (deferred to Phase 6+).
  - Single-process subscriber registry (horizontal multi-instance fan-out would use Redis pub/sub in a later scaling phase).

## Phase 4 Verification Results (User-Executed on Render PostgreSQL)
- `npm run test:server` (post-fix): Passed (**6/6 test files, 46/46 tests passed**, 0 failed):
  - `db-config.test.js`: 8/8 passed
  - `health.test.js`: 2/2 passed
  - `auth.test.js`: 18/18 passed
  - `scoreboard.test.js`: 6/6 passed
  - `matches.test.js`: 7/7 passed
  - `simulator.test.js`: 5/5 passed
- **Live cadence verified (after drift-compensated fix):** ~`2.50s` per ball (`seq 149..157`: `2.26s–2.75s` intervals against Oregon Render PostgreSQL, meeting `<= 3s` requirement).
- **Live scoreboard snapshot consistency verified:** `lastSeq: 152` === `lastBall.seq: 152` === `innings[1].lastSeq: 152`.
- **Innings 1 → Innings 2 rollover verified live:** Innings 1 completed at `193/5` (`189` bat + `3` wide + `1` no-ball = `4` extras, `120` legal / `124` total deliveries, `20.0` overs, RR `9.65`, `bowlerWickets: 3`), transitioned automatically to Innings 2 (`target: 194`, `43/1` in `4.4` overs, `requiredRuns: 151`, `requiredRunRate: 9.85`, `RUN_OUT` excluded from `bowlerWickets: 0`), preserving all `seq 1..157` balls across restarts.
- **Endpoints verified:** `GET /api/health` (`200 {"status":"ok"}`), `GET /api/matches`, `GET /api/matches/demo/scoreboard`, `GET /api/matches/demo/balls?since=0`, `GET /api/matches/demo/balls?since=2`, `GET /api/matches/demo/balls?since=55`.
- **Live telemetry issues caught & resolved during Phase 4:**
  1. Initial ~5.6–6.5s/ball cadence reduced to ~2.50s/ball via active-cycle caching, skipping unchanged `match.update`, and drift-compensated scheduling in [matchSimulator.js](file:///d:/krikbuzz-live/server/src/simulator/matchSimulator.js) and [matchService.js](file:///d:/krikbuzz-live/server/src/services/matchService.js).
  2. Parallel-query `lastSeq` race fixed in [matchService.js](file:///d:/krikbuzz-live/server/src/services/matchService.js).

## Completed in Phase 4
- **Schema / migration changes:** **None required.** Reused existing `Match` and `Ball` models, `ExtraType`/`WicketType`/`MatchStatus` enums, `@@unique([matchId, seq])`, and indexes from Phase 2.
- **Files created:**
  - [scoreboard.js](file:///d:/krikbuzz-live/server/src/utils/scoreboard.js) — pure scoreboard derivation (`formatOvers`, `calculateRunRate`, `getActiveCycleStartInnings`, `calculateInningsScoreboard`, `calculateMatchScoreboard`).
  - [matchService.js](file:///d:/krikbuzz-live/server/src/services/matchService.js) — `ensureDemoMatch` (idempotent `upsert` with `update: {}`), `listMatches`, `getMatchWithScoreboard`, `getBallsSince`, `appendBall` (PostgreSQL `SELECT ... FOR UPDATE` row-locked transaction + `P2002` retry).
  - [matchSimulator.js](file:///d:/krikbuzz-live/server/src/simulator/matchSimulator.js) — realistic T20 outcome generator, pure `buildNextDelivery` transition logic, chained-`setTimeout` `MatchSimulator`, and singleton `startDemoSimulator`/`stopDemoSimulator` guard.
  - [matchController.js](file:///d:/krikbuzz-live/server/src/controllers/matchController.js) and [matchRoutes.js](file:///d:/krikbuzz-live/server/src/routes/matchRoutes.js).
  - Tests: [mockMatchDb.js](file:///d:/krikbuzz-live/server/src/tests/helpers/mockMatchDb.js), [scoreboard.test.js](file:///d:/krikbuzz-live/server/src/tests/scoreboard.test.js) (6 tests), [matches.test.js](file:///d:/krikbuzz-live/server/src/tests/matches.test.js) (7 tests), [simulator.test.js](file:///d:/krikbuzz-live/server/src/tests/simulator.test.js) (5 tests).
- **Files updated:**
  - [env.js](file:///d:/krikbuzz-live/server/src/config/env.js) — added `getDemoMatchId()` and `getSimulatorIntervalMs()` (enforces `100–3000ms`, default `2500ms`).
  - [validation.js](file:///d:/krikbuzz-live/server/src/utils/validation.js) — added `matchIdSchema` and `sinceQuerySchema`.
  - [app.js](file:///d:/krikbuzz-live/server/src/app.js) — mounted `/api/matches`, mapped Prisma `P2002`/`P2025` safely, preserved exact `GET /api/health` → `{"status":"ok"}` and `/api/auth`.
  - [server.js](file:///d:/krikbuzz-live/server/src/server.js) — initializes `demo` match, auto-starts singleton simulator on port `4000`, stops simulator cleanly before closing HTTP & Prisma on `SIGINT`/`SIGTERM`.
- **API endpoints implemented:**
  - `GET /api/matches` → `{ matches: [...] }` (includes `demo` match and derived scoreboard)
  - `GET /api/matches/:id` → `{ match: { ...match, scoreboard } }`
  - `GET /api/matches/:id/scoreboard` → `{ scoreboard }`
  - `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }` (`seq > since`, sorted `seq` ascending, `[]` when none newer, validated `id`/`since`, `404` for unknown match)
- **Innings/cycle continuity:** Continuous demo play advances innings monotonically (`1/2`, `3/4`, `5/6`, …) on completion so historical `Ball` rows and unique constraints are never deleted or reset on restart or rollover.
- **Verification note:** Agent shell execution (`run_command`) remains blocked (`exec: "d:\\krikbuzz-live\\powershell": executable file not found in %PATH%`), so tests and live server checks must be executed locally. No WebSockets or Phase 5 code added.
- **Remaining limitations:**
  - Realtime WebSocket push (`/ws`) is deferred to Phase 5.
  - Because `SIMULATOR_INTERVAL_MS` runs continuously over cloud Postgres latency, actual wall-clock cadence equals `intervalMs + transaction latency` (default `2500ms` leaves ~500ms headroom for the <= 3s target).

## Phase 3 Verification Results (User-Executed)
- `npm run test:server`: Passed (**3/3 test files, 28/28 tests passed**, 0 failed):
  - `db-config.test.js`: 8/8 passed
  - `health.test.js`: 2/2 passed
  - `auth.test.js`: 18/18 passed
- `npm --prefix server run prisma:seed`: Passed (idempotent `ADMIN` account seeded in Render PostgreSQL).
- `npm run dev:server`: Passed (`Krikbuzz Live server listening on http://localhost:4000` with `DATABASE_URL` and `JWT_SECRET` validated).

## Completed in Phase 3
- Added env validation helper [env.js](file:///d:/krikbuzz-live/server/src/config/env.js) (`JWT_SECRET` min 32 chars, `JWT_EXPIRES_IN`, `BCRYPT_SALT_ROUNDS`).
- Added [errors.js](file:///d:/krikbuzz-live/server/src/utils/errors.js) (`AppError`, `formatZodError`) and Zod schemas in [validation.js](file:///d:/krikbuzz-live/server/src/utils/validation.js) (`.strip()` drops unexpected fields like `role`).
- Implemented [authService.js](file:///d:/krikbuzz-live/server/src/services/authService.js) with `bcrypt` hashing/verification, HS256-pinned JWT sign/verify, hardcoded `FAN` role on signup, `P2002` duplicate email handling (`409`), timing-mitigated generic `401` login failure, and `SAFE_USER_SELECT` (never exposes `passwordHash`).
- Implemented [auth.js](file:///d:/krikbuzz-live/server/src/middleware/auth.js) (`requireAuth` reloads authoritative user & role from PostgreSQL; `requireAdmin` enforces `ADMIN` role server-side).
- Added [authController.js](file:///d:/krikbuzz-live/server/src/controllers/authController.js) and [authRoutes.js](file:///d:/krikbuzz-live/server/src/routes/authRoutes.js) (`POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`).
- Added idempotent env-driven admin seed script [seed.js](file:///d:/krikbuzz-live/server/prisma/seed.js) and `prisma:seed` script in [package.json](file:///d:/krikbuzz-live/server/package.json).
- Updated [app.js](file:///d:/krikbuzz-live/server/src/app.js) (mounted `/api/auth`, preserved exact `GET /api/health` → `{"status":"ok"}`, hardened error handler), [server.js](file:///d:/krikbuzz-live/server/src/server.js) (fail-fast `JWT_SECRET` check), and `.env.example` templates (no credentials).
- Added 18-test auth & authorization suite in [auth.test.js](file:///d:/krikbuzz-live/server/src/tests/auth.test.js).

## Phase 3 Verification Note
- Agent shell execution (`run_command`) remains blocked by `exec: "d:\\krikbuzz-live\\powershell": executable file not found in %PATH%`. Run `npm run test:server` and `npm --prefix server run prisma:seed` locally to verify.

## Phase 2 Verification Results (User-Executed on Render PostgreSQL)
- `npm run install:all`: Passed (`server/` 291 packages, `client/` 116 packages; `bcrypt` installed cleanly).
- `npm --prefix server run prisma:validate`: Passed (`The schema at prisma\schema.prisma is valid`).
- `npm --prefix server run prisma:generate`: Passed (Prisma Client `v6.19.3`).
- `npm --prefix server run prisma:deploy`: Passed (`20261222000000_init` applied; all migrations successfully applied).
- `npm run test:server`: Passed (**2/2 test files, 10/10 tests passed**).
- `npm run dev:server`: Passed (`Krikbuzz Live server listening on http://localhost:4000`, DB connected via `SELECT 1`).
- `GET http://localhost:4000/api/health`: Passed (**HTTP `200`**, exact body `{"status":"ok"}`).

## Completed in Phase 2
- Designed and wrote [schema.prisma](file:///d:/krikbuzz-live/server/prisma/schema.prisma) for PostgreSQL with:
  - `User` (`id`, `name`, `email` unique, `passwordHash`, `role`, `createdAt`)
  - `Match` (`id`, `title`, `status`, `currentInnings`, `createdAt`)
  - `Ball` (`id`, `matchId`, `seq`, `innings`, `overNumber`, `ballNumber`, `batsman`, `bowler`, `runs`, `extras`, `extraType`, `wickets`, `wicketType`, `dismissedBatsman`, `isLegal`, `commentary`, `createdAt`) with `@@unique([matchId, seq])`
  - `Prediction` (`id`, `userId`, `matchId`, `innings`, `overNumber`, `bucket`, `points`, `createdAt`) with `@@unique([userId, matchId, innings, overNumber])`
  - `ChatMessage` (`id`, `userId`, `matchId`, `text`, `createdAt`)
  - Cascade relations and query indexes on all models.
- Added initial migration SQL (`server/prisma/migrations/20261222000000_init/migration.sql`) and `migration_lock.toml`.
- Created [db.js](file:///d:/krikbuzz-live/server/src/config/db.js) with singleton `prisma`, `connectDatabase`, `disconnectDatabase`, `checkDatabaseHealth`, and `withTransaction`.
- Updated [app.js](file:///d:/krikbuzz-live/server/src/app.js) with Express error-handling middleware and [server.js](file:///d:/krikbuzz-live/server/src/server.js) with required `DATABASE_URL` check, DB connect on startup, and graceful shutdown (`SIGINT`/`SIGTERM`).
- Added `prisma:validate` and `prisma:deploy` scripts in [package.json](file:///d:/krikbuzz-live/server/package.json).
- Added unit and schema invariant tests in [db-config.test.js](file:///d:/krikbuzz-live/server/src/tests/db-config.test.js).

## Phase 2 Verification Status
- Updated `GET /api/health` in [app.js](file:///d:/krikbuzz-live/server/src/app.js) and [health.test.js](file:///d:/krikbuzz-live/server/src/tests/health.test.js) to return HTTP `200` with exact JSON `{"status":"ok"}`.
- Static schema/migration parity audit passed (all 5 enums, 5 models, foreign keys, unique constraints, and indexes match between [schema.prisma](file:///d:/krikbuzz-live/server/prisma/schema.prisma) and [migration.sql](file:///d:/krikbuzz-live/server/prisma/migrations/20261222000000_init/migration.sql)).
- Runtime verification (server start, live HTTP probe, PostgreSQL connection, Prisma migration, Vitest run) is **blocked** in this environment because `run_command` fails with `exec: "d:\\krikbuzz-live\\powershell": executable file not found in %PATH%`. Run the local verification commands provided in chat to confirm.

## Completed in Phase 1
- Created monorepo root configuration (`package.json`, `.gitignore`, `.env.example`, `README.md`, `PROJECT_STATUS.md`).
- Initialized independent `client/` package (React 19 + Vite 6 + Tailwind CSS v4 via `@tailwindcss/vite` + Vitest) with ES modules.
- Initialized independent `server/` package (Express 4 + `ws` + Prisma 6 + JWT + `bcrypt` + Zod + `@google/genai` + `@upstash/redis` + Vitest + Supertest) with ES modules.
- Created required backend folders:
  - `server/prisma/`
  - `server/src/config/`
  - `server/src/controllers/`
  - `server/src/routes/`
  - `server/src/middleware/`
  - `server/src/services/`
  - `server/src/websocket/`
  - `server/src/simulator/`
  - `server/src/utils/`
  - `server/src/tests/`
- Added minimal non-business-logic Express bootstrap (`GET /api/health`, 404 handler) and a Vitest + Supertest smoke test (`server/src/tests/health.test.js`).
- Added `.env.example` templates (root, `client/`, `server/`) without credentials.

## Verification Notes
- File creation succeeded.
- Shell command execution via the agent environment failed with: `exec: "d:\\krikbuzz-live\\powershell": executable file not found in %PATH%`.
- Therefore, `npm install`, `npm test`, and `npm run build:client` have **not** been executed by the agent and must be run locally to verify Phase 1.

## Upcoming Phases
- **Phase 2:** Database schema (Prisma), migrations, seed, and secure fan/admin auth (JWT + bcrypt)
- **Phase 3:** Match engine, persistent sequenced balls, scoreboard calculation, and always-live `demo` simulator (<= 3s interval)
- **Phase 4:** Native `/ws` WebSocket server with `since` sequence replay
- **Phase 5:** Predictions engine and leaderboard
- **Phase 6:** Realtime chat with 5 messages / 10s rate limit (Upstash Redis optional + in-memory fallback) and AI moderation
- **Phase 7:** Async AI commentary and grounded Ask the Match (Gemini API)
- **Phase 8:** Responsive React frontend connecting all realtime and AI features
