# Implementation plan and architecture decisions

## Architecture

```
src/
  engine/   Pure TypeScript rules engine. No DOM, no Node APIs. Used by browser, server, bots and tests.
  ai/       Computer opponents. Input is only a redacted PlayerView, never the full state.
  server/   Node HTTP (Express) + Socket.IO. Rooms, auth, records, teams, tournaments.
    db/     Drizzle ORM schema and migrations. PGlite locally, PostgreSQL in production.
  client/   React 19 + Vite + Tailwind CSS 4 + Motion. Solo play runs the engine in the browser.
  shared/   Types shared by client and server (protocol, DTOs).
tests/      Vitest unit and integration tests, Playwright end-to-end tests.
```

### Key decisions

| Decision | Why |
|---|---|
| **TypeScript everywhere, one package** | One engine serves solo, online, bots and the server's replay verification. A monorepo adds tooling without benefit at this size. |
| **Engine is a pure reducer** `apply(state, action) → {state, events}` with a seeded PRNG in state | Deterministic, serialisable (it is persisted as JSON), replayable (solo results are verified by replaying the action log) and testable. |
| **Redaction in the engine** (`viewFor(state, seat)`) | One audited function decides what each seat can see. The server and bots only use views, so a bot cannot read hidden cards. |
| **Express + Socket.IO** | Socket.IO adds reconnection, acknowledgements and rooms. Express handles the REST endpoints (auth, records, export). |
| **Drizzle ORM + PostgreSQL; PGlite for local dev and tests** | Real PostgreSQL semantics with zero installation (no Docker, no paid services). The same schema and migrations run against `DATABASE_URL` in production. Prisma does not support an embedded Postgres reliably. |
| **React + Vite instead of Next.js** | The app needs a long-lived WebSocket server, which Next.js's serverless model works against, and there are no SEO pages. Vite serves through the same Express process in dev: one port, one command. |
| **Solo runs client-side** | Instant response, works offline. Results are submitted as `{seed, actions}` and the server replays them through the engine before saving, so scores cannot be invented. |
| **Accounts:** guest by default (server-side user + httpOnly session cookie); optional username + password (scrypt); one-time device-link codes | Low friction, durable identity across devices, no email service required. |
| **Rooms persisted** (snapshot per action) | Unfinished matches survive a server restart and can be resumed. |

## Phases

| # | Phase | Main deliverables |
|---|---|---|
| 1 | Audit and architecture | `docs/AUDIT.md`, this plan, `docs/RULES.md`, `CLAUDE.md`, `docs/PROGRESS.md`; legacy preserved in `legacy/` |
| 2 | Shared engine and rule tests | `src/engine/*`; tests for every rule in RULES.md |
| 3 | Home, setup, navigation, solo | React app shell, home, setup sheets, settings, collection, table with drag, animations, sounds, victory |
| 4 | Computer opponents | Beginner and Intermediate (heuristics with round memory), Expert (cross-round tracking and inference), Master (determinised Monte Carlo with exact round search); Web Worker |
| 5 | Two-player multiplayer | Socket.IO rooms, codes, links, WhatsApp, reconnection, persistence, rematch, idempotent actions |
| 6 | Accounts and records | Guest and registered accounts, device link, records with filters, head-to-head, export, solo replay verification |
| 7 | Team matches | Team lobby, parallel tables, live team standings, team result (once), team records |
| 8 | Tournaments | Individual and team knockout, seeding, byes, bracket progression, walkovers, champion, history |
| 9 | Security, mobile, E2E | Rate limits, headers, validation audit, Playwright (mobile drag, multiplayer sync, hidden cards) |
| 10 | Deployment prep | Build and start, `.env.example`, migrations, health check, deployment guide |

After each phase: run the tests, fix regressions, update `docs/PROGRESS.md`.

## Hosting recommendation (summary; details in `docs/DEPLOYMENT.md`)

Use a host with long-lived Node processes and WebSockets plus managed PostgreSQL, for example Render (web service + Postgres), Railway or Fly.io (app + Postgres). Do not use serverless function hosting for the game server. Run a **single instance** until a Socket.IO adapter (Redis) and sticky sessions are added: room state is held in process memory and snapshotted to the database.
