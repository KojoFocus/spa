# CLAUDE.md: SPA

SPA is a digital adaptation of Spar, the traditional Ghanaian trick-taking card game. It has solo play against four computer levels, private online matches, team matches, knockout tournaments and persistent records.

## Commands

```sh
npm install        # install dependencies
npm run dev        # one process: Express + Socket.IO + Vite middleware on http://localhost:3000
npm run build      # client (Vite) to dist/client, server (esbuild) to dist/server
npm run start      # production server from dist/
npm run test       # Vitest: engine, AI, server integration
npm run test:e2e   # Playwright end-to-end (builds and starts its own server)
npm run lint       # ESLint + tsc --noEmit
npm run db:generate  # create a SQL migration after changing src/server/db/schema.ts
npm run db:migrate   # apply migrations (the server also migrates on startup)
```

Local development needs no external services. Without `DATABASE_URL`, the server uses embedded PostgreSQL (PGlite) stored in `.data/pglite`.

- On Windows, run Vitest from PowerShell or cmd. Under Git Bash the drive-letter case differs (`F:` vs `f:`) and Vitest loads twice ("Cannot read properties of undefined (reading 'config')").
- Playwright: `npx playwright install chromium`, or use a local browser with `PW_CHANNEL=msedge`. `SCREENS=1 npx playwright test screens --project mobile` saves review screenshots to `test-results/screens/`.
- `npx tsx scripts/bot-arena.ts 40 10` measures the strength gaps between bot levels. Rerun it after changing `src/ai`.

## Architecture

- `src/engine/`: **the only implementation of the rules.** It is a pure TypeScript reducer, `applyAction(state, action) → { state, events }`, with a seeded PRNG kept in state. No DOM, no Node APIs, no `Math.random`. Every rule must match `docs/RULES.md`.
  - `viewFor(state, seat)` is the single redaction point. Anything sent to a client or a bot goes through it, and `redactEvent` for events.
- `src/ai/`: bots. They receive only a `PlayerView`, **never** a `MatchState`. Master runs determinised Monte Carlo with exact round search. Expensive searches run in a Web Worker on the client.
- `src/server/`: Express (REST: auth, records, rooms, health) + Socket.IO (live play, path `/api/socket.io`, WebSocket only). The server is authoritative. Rooms live in the database, so several instances can serve one match (Vercel): change a room only through `RoomManager.mutate`, which locks its row, bumps `rev`, records results and sends `NOTIFY spa_rooms`. Inside `mutate`, use the `db` it passes (the transaction); the outer handle deadlocks on PGlite. Presence is the `room_presence` table.
  - `vercel.ts` + `scripts/vercel-build.mjs` (`npm run vercel-build`): Vercel Build Output. See `docs/DEPLOYMENT.md`.
  - `db/`: Drizzle schema and migrations (`drizzle/`). PGlite locally, `pg` in production. Result writes are idempotent (unique `source_key`) and transactional.
- `src/client/`: React 19 + Tailwind 4 + Motion. Solo runs the engine in the browser and submits `{seed, actions}` at the end; the server replays the log to verify it.
- `src/shared/`: protocol types used by both client and server.

## Conventions

- Card ids are two characters, rank then suit: `6S`, `TH`, `QC`, `AD`. Seats are `0 | 1`.
- The engine throws `RuleError` (with a `code`) for rejected actions. Callers turn it into user-facing messages.
- Never use `Math.random` in the engine. Use `state.rng` via `src/engine/rng.ts`. The client and AI may use `Math.random`.
- Do not show hidden information in UI affordances. For example, the Ogban button is always available during play and review; never enable it only when a claim is valid.
- Rule changes: update `docs/RULES.md`, `src/engine/rules.ts` and the tests together. Mark unconfirmed rules `[unconfirmed]`. If a change affects scoring or which actions are legal, add a version to `src/engine/rulesets.ts` and to `predatesCurrentRules`, so matches in progress and solo logs keep the scores they were played under.
- UI: minimal and premium. Use the colours in `src/client/styles.css` (felt `#182e29`, cream `#f5f0e5`, gold `#e8c279`). Avoid extra headings, badges and copy. Use context-sensitive controls, and honour `prefers-reduced-motion` and the sound setting.
- Tests: rules go in `tests/engine/*.test.ts`. A feature is "done" only when it is covered by a test or verified end-to-end. Track status in `docs/PROGRESS.md`.

## Established game rules (summary; full detail in `docs/RULES.md`)

- 35-card deck (6 to A in four suits, no A♠). A > K > … > 6. No trumps; only a higher card of the led suit wins.
- Five cards each. The dealer deals 3 to the opponent, 3 to themselves, 2 to the opponent, 2 to themselves. The round winner shuffles and deals the next round (the engine rejects `next`/`shuffle` from anyone else); the loser (`state.starter`) leads it. The first dealer is random and, with `opening: 'dealer'` (rooms and new solo matches), shuffles and deals round 1 from the `deal` phase. The trick winner leads.
- Following suit is required but **not enforced** (Ogban). An off-suit card cannot win. The winner of trick 5 wins the round.
- Final-trick points: 6 = 3, 7 = 2 (7 cutting a 6 = 1), otherwise 1. Earlier consecutive wins with the same low rank add their points (6, 6, 6 = 9); a mixed 6 and 7 counts only the most recent. A 7 that cuts a 6 is like any other card anywhere, dried or not: no reward, and the run stops there.
- Dry: before a trick begins, declare ordered sixes and sevens (only 6s and 7s can be dried; first card exposed, the rest hidden, no same suit back to back). It succeeds if the last N tricks are won with those cards, in any order, and each card's points are then doubled (chain tricks before the dry add their points undoubled). A failed dry carries no penalty.
- Ogban: an off-suit play while holding the led suit, proven when that suit is played later in the round. The opponent claims during play or at round review and chooses +3 to themselves or −3 to the offender. The round ends; the claimant deals and the offender leads the next one. A claim without proof is refused, with no penalty. Negative scores are allowed.
- Exchanges (before play, stock ≥ 2): No Ten (all cards < 10; the player who did not deal picks two, blind when it is the opponent) and Same Suit (the opponent picks two blind). Both are repeatable.
- The stock persists across rounds. A shuffle is required when fewer than 10 cards remain, and is optional between rounds (the dealer's choice). There is never a reshuffle mid-round.
- The match goes to the first player to reach the target (any positive integer).
