# SPA

The Ghanaian card game Spar, made for playing with friends: solo against four computer levels, private online matches, team matches, knockout tournaments and persistent records.

## Quick start

Requires **Node.js 20.19 or newer**. No database or other service to install.

```sh
npm install
npm run dev
```

Open http://localhost:3000. The terminal also prints a network address for testing on phones on the same Wi-Fi network; allow the port through your firewall if needed.

The first run creates an embedded PostgreSQL database (PGlite) in `.data/pglite`. Delete that folder to start fresh.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | One process: API, WebSockets and the Vite client with hot reload. `PORT` changes the port. |
| `npm run build` | Builds the client into `dist/client` and the server into `dist/server`. |
| `npm run start` | Runs the production build (production mode, serves `dist/client`). |
| `npm run test` | Vitest: rules engine, computer opponents, brackets and teams, and server integration (real sockets and database). |
| `npm run test:e2e` | Playwright end-to-end tests on mobile and desktop viewports (starts its own server on port 3210). |
| `npm run lint` | ESLint plus a full TypeScript check. |
| `npm run db:generate` | Creates a SQL migration in `drizzle/` after you change `src/server/db/schema.ts`. |
| `npm run db:migrate` | Applies migrations. The server also applies them automatically on startup. |
| `npm run db:import-legacy -- records.json` | Imports results from the 1.2 starter's `records.json`. |

End-to-end tests use Playwright's Chromium. Run `npx playwright install chromium` once, or use an installed browser: `PW_CHANNEL=msedge npm run test:e2e` (PowerShell: `$env:PW_CHANNEL='msedge'; npm run test:e2e`).

On Windows, run the test commands from PowerShell or cmd. Git Bash can load Vitest twice because of drive-letter casing (`F:` vs `f:`).

## Database

- **Local:** with `DATABASE_URL` unset, the server uses PGlite, a real PostgreSQL engine embedded in Node. No installation is needed.
- **Production:** set `DATABASE_URL` to any PostgreSQL 14+ database.
- **Migrations** live in `drizzle/` and are applied on startup, or with `npm run db:migrate`. To change the schema, edit `src/server/db/schema.ts`, run `npm run db:generate` and commit the new SQL file.

See `.env.example` for all settings and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for hosting.

## How it is built

- `src/engine`: the only implementation of the rules. A pure, deterministic TypeScript reducer used by the browser, the server, the bots and the tests. `viewFor()` is the single place that hides cards.
- `src/ai`: four computer levels. They read only the redacted player view and never the hidden hand. Master runs Monte Carlo determinisation with exact search of the rest of the round.
- `src/server`: Express (REST: accounts, rooms, records, health) and Socket.IO (live play). The server is authoritative, rooms are saved to the database after every action, and results are recorded once.
- `src/client`: React, Tailwind and Motion. Solo games run in the browser; the server verifies the result by replaying the action log.

The rules are documented in [docs/RULES.md](docs/RULES.md), including the open questions marked *[unconfirmed]*. The architecture decisions are in [docs/PLAN.md](docs/PLAN.md), the original audit in [docs/AUDIT.md](docs/AUDIT.md), and status in [docs/PROGRESS.md](docs/PROGRESS.md). The 1.2 prototype is kept unchanged in `legacy/` for reference.
