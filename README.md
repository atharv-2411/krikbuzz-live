# Krikbuzz Live

A real-time cricket match centre with AI commentary, moderated fan chat, live predictions, and grounded match Q&A.

## Tech Stack

- **Frontend (`client/`):** React 19, Vite 6, Tailwind CSS 4 (`@tailwindcss/vite`), Vitest
- **Backend (`server/`):** Node.js (ESM), Express 4, native `ws` WebSockets, PostgreSQL + Prisma 6, JWT + bcrypt, Zod, `@google/genai` (Gemini API), optional `@upstash/redis`, Vitest + Supertest

Both packages use consistent JavaScript ES modules (`"type": "module"`) and are initialized independently with their own `package.json` and `node_modules/`.

## Folder Structure

```text
krikbuzz-live/
├── .gitignore
├── .env.example
├── package.json
├── README.md
├── PROJECT_STATUS.md
├── client/
│   ├── .env.example
│   ├── .gitignore
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx
│       ├── index.css
│       └── main.jsx
└── server/
    ├── .env.example
    ├── .gitignore
    ├── package.json
    ├── vitest.config.js
    ├── prisma/
    │   └── .gitkeep
    └── src/
        ├── app.js
        ├── server.js
        ├── config/
        │   └── .gitkeep
        ├── controllers/
        │   └── .gitkeep
        ├── routes/
        │   └── .gitkeep
        ├── middleware/
        │   └── .gitkeep
        ├── services/
        │   └── .gitkeep
        ├── websocket/
        │   └── .gitkeep
        ├── simulator/
        │   └── .gitkeep
        ├── utils/
        │   └── .gitkeep
        └── tests/
            └── health.test.js
```

## Prerequisites

- Node.js `>= 20.0.0` (built-in `node --watch` is used for backend dev mode)
- npm `>= 10`
- PostgreSQL (required starting in Phase 2)
- Gemini API key (required for AI features in later phases)
- Upstash Redis REST credentials (optional; in-memory fallback planned)

## Setup Instructions

1. **Install dependencies independently:**

   ```bash
   # From the repo root
   npm run install:all

   # Or individually
   cd server && npm install
   cd ../client && npm install
   ```

   > **Windows note on `bcrypt`:** `bcrypt` uses prebuilt native binaries. If installation fails on a machine without prebuilds or C++ Build Tools, let us know before proceeding to Phase 2 so we can switch to a compatible version or `bcryptjs`.

2. **Create environment files (no credentials committed):**

   ```bash
   # PowerShell
   Copy-Item server\.env.example server\.env
   Copy-Item client\.env.example client\.env
   ```

   ```bash
   # Bash / macOS / Linux
   cp server/.env.example server/.env
   cp client/.env.example client/.env
   ```

   Fill in `DATABASE_URL`, `JWT_SECRET`, and (when ready) `GEMINI_API_KEY` inside `server/.env`.

## Development & Test Scripts

| Command (from root) | What it does |
| --- | --- |
| `npm run install:all` | Installs dependencies in `server/` and `client/` independently |
| `npm run dev:server` | Starts Express server with `node --watch src/server.js` on port `4000` |
| `npm run dev:client` | Starts Vite dev server with Tailwind v4 on port `5173` (proxies `/api` and `/ws`) |
| `npm run build:client` | Produces a production build in `client/dist/` |
| `npm run test:server` | Runs Vitest + Supertest backend tests |
| `npm run test:client` | Runs Vitest frontend tests (`--passWithNoTests` in Phase 1) |
| `npm test` | Runs both server and client test suites |

## Health Check

With the server running:

- `GET http://localhost:4000/api/health` → `200 OK` `{"status":"ok"}`

## Tailwind CSS Configuration

This project uses **Tailwind CSS v4** via the official `@tailwindcss/vite` plugin in `client/vite.config.js` and `@import "tailwindcss";` in `client/src/index.css`. No `tailwind.config.js` or `postcss.config.js` is required for v4.
