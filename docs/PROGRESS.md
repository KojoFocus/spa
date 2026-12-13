# Progress tracker

Last updated 2026-12-11.

Status key:
- ✅ **Done**: implemented and covered by automated tests (Vitest or Playwright).
- 👁 **Verified manually**: implemented and checked by hand or by screenshot, with no automated assertion.
- 🟡 **Untested**: implemented, not yet verified.
- ⬜ **Not done**.

Test totals: **92 Vitest tests** (engine, AI, brackets and teams, server integration) and **10 Playwright tests** (mobile and desktop viewports), all passing. `npm run lint` (ESLint and tsc) is clean, and the production build has been smoke-tested.

## Phases

| Phase | Status |
|---|---|
| 1. Audit and architecture | ✅ `docs/AUDIT.md`, `docs/PLAN.md`, `docs/RULES.md`, `CLAUDE.md` |
| 2. Shared engine and rule tests | ✅ |
| 3. Home, setup, navigation, solo | ✅ (some visual items 👁) |
| 4. Computer opponents | ✅ |
| 5. Two-player multiplayer | ✅ |
| 6. Accounts and records | ✅ API, 🟡 parts of the UI (see below) |
| 7. Team matches | ✅ server and sockets, 🟡 browser UI |
| 8. Tournaments | ✅ server and sockets, 🟡 browser UI |
| 9. Security, mobile, E2E | ✅ core, see the open items |
| 10. Deployment preparation | ✅ build and start, health check, docs, live on Vercel with Neon Postgres, several instances; 🟡 Dockerfile |

## Feature detail

### Rules engine (`src/engine`)
| Feature | Status | Evidence |
|---|---|---|
| 35-card deck, no duplicates, hierarchy, no trumps | ✅ | `tests/engine/deck-deal.test.ts` |
| Deal order 3-3-2-2, random first dealer, winner shuffles and deals, loser leads | ✅ | same |
| Opening: the first dealer shuffles and deals round 1 (`opening: 'dealer'`); others wait; replay | ✅ | `deck-deal.test.ts`, `tests/server/integration.test.ts` |
| Follow suit not enforced; off-suit cannot win; trick winner leads | ✅ | `tricks-scoring.test.ts` |
| Final-trick scoring, 7 cutting 6, same-rank low-card chain (mixed 6/7 counts the most recent) | ✅ | same |
| A 7 that cuts a 6 counts like any other card, dried or not; matches in progress (solo saves, online rooms) keep their scores and move to it from their next action | ✅ | `tricks-scoring.test.ts`, `dry.test.ts`, `rulesets.test.ts`, `solo-store.test.ts`, server integration |
| Dry: ordered declaration, exposure, same-suit rule, withdraw, timing window | ✅ | `dry.test.ts` |
| Dry scoring: single, double, triple, quadruple, out-of-order, failure | ✅ | same |
| Dry limited to sixes and sevens (engine, bots, dry selection); matches in progress before the rule (solo saves, online rooms) move to it from their next action, dropping a high-card dry | ✅ | `dry.test.ts`, `bots.test.ts`, `solo-store.test.ts`, server integration |
| Ogban: offense tracking, proof, +3/−3, negative scores, round end, review-time claim, match check | ✅ | `ogban.test.ts` |
| No Ten exchange (non-dealer picks; self and opponent modes), Same Suit blind exchange, repeats | ✅ | `exchange-stock.test.ts` |
| Stock carry-over, exhaustion, required and voluntary shuffle, played-area clearing | ✅ | same |
| Match completion, any target, resign | ✅ | `tricks-scoring.test.ts` |
| Hidden-information redaction, deterministic replay, 150-match fuzz | ✅ | `views-fuzz.test.ts` |

### Computer opponents (`src/ai`)
| Feature | Status | Evidence |
|---|---|---|
| Bots cannot cheat (decisions depend only on the redacted view) | ✅ | `tests/ai/bots.test.ts` |
| Four profiles with distinct memory, search, detection and error rates | ✅ | same |
| Strength ordering, with the computer drying before the first trick (matches to 10): Intermediate beats Beginner 63% (2000 matches; 62.6% before the change), Expert beats Intermediate 78% and Master beats Beginner 87% (arena, 200), Master edges Expert 53.5% over 400 (51.5% before the change, same matches) | ✅ | `bots.test.ts` checks the first two; `scripts/bot-arena.ts` |
| Ogban detection from public cards; deliberate Ogban at Master (rare) | ✅ detection, 🟡 tactical Ogban | same |
| Bots dry once, before the first trick of a round, so the dry is on the table all round (Beginner at random; Intermediate its best six or seven, given up when it stops looking like the best closer; Expert and Master weigh every set of up to three sixes and sevens over sampled deals) | ✅ | same |

### Client
| Feature | Status | Evidence |
|---|---|---|
| Home with two primary actions (play friends, play computer) and join by code; 1 v 1, teams and tournaments as formats of Play with friends; records and settings in the header, card collection in Settings | ✅ | `e2e/solo.spec.ts` |
| Responsive layout: table, home and lobby fit the screen without scrolling from small phones (375×667) to 1920×1080, portrait and landscape (phones held sideways included); card size follows screen height | ✅ checked at seven sizes, 👁 on real devices | e2e on Pixel 7 and desktop |
| Minimal setup sheets; preferences remembered | ✅ / 👁 | e2e plus screenshots |
| Solo play: drag (mouse and touch), tap twice, keyboard (Enter, Space, arrows) | ✅ | `e2e/solo.spec.ts`, `e2e/online.spec.ts` |
| Short or accidental drags do not play | ✅ | `e2e/solo.spec.ts` |
| Resume a solo match after reload; pause, home, resign | ✅ resume, 👁 menu |  |
| Opponent card flight and flip; trick slides to the pile; earlier rounds face down; summary after the last trick | 👁 | screenshots |
| Stock on the table; riffle shuffle and 3-3-2-2 deal shown to both players, own cards turn over as they land | ✅ opening, 👁 frames | `e2e/solo.spec.ts`; frame captures at three sizes |
| Card-table sounds: a played card (and the last-card slam) and a dealt card are real recordings (Kenney's Casino Audio, CC0, `src/client/public/sounds`); the riffle, trick sweep and Ogban knock are made with Web Audio, which also stands in until the recordings load | 👁 | rendered offline and measured (levels match the made sounds; no clipping); listening test pending |
| Opponent's dry set aside on the table beside their side of the trick (first card face up, the rest face down): the cards travel there from their hand, play waits about three seconds (the status names the shown card), and each dried card moves from there onto the trick when played, ringed in gold with a Dry tag (either player's); the round summary shows every dry's cards; against the computer, the player's lead in the first trick waits while it decides | 👁 (opponent's dried cards in playing order: `dry.test.ts`) | frame captures of crafted saves at six screen sizes (no overlap with the deck or the played pile) |
| Ogban replay: the trick not followed and the later card of that suit, with Replay | ✅ | `ogban.test.ts` (evidence), `e2e/solo.spec.ts` |
| Dry UI (ordered selection, exposure, withdraw, dried cards draggable) | ✅ declare and withdraw, 👁 the rest | e2e |
| Ogban sheet (+3/−3), unproven claim refused | ✅ | e2e |
| Exchange UI (self-pick, ask the opponent, blind pick sheet) | 🟡 | engine tested; the blind pick sheet is used by the e2e helper |
| Victory gold effect and fanfare; reduced-motion and sound settings | 👁 | screenshot; sound not automated |
| Card themes (classic, kente, adinkra, woven, minimal), saved per player | 👁 | screenshot |

### Online
| Feature | Status | Evidence |
|---|---|---|
| Rooms, 6-character codes, invitation link, WhatsApp, join by code or link | ✅ | `e2e/online.spec.ts`, `tests/server/integration.test.ts` |
| Server-authoritative play, validation, out-of-turn and seat-spoofing rejected | ✅ | integration |
| Hidden cards never sent to the opponent | ✅ | integration (every payload) and e2e DOM check |
| Duplicate action ids applied once | ✅ | integration |
| Reconnection, presence, resume after server restart | ✅ | integration and e2e reload |
| Winner deals after the loser's review (Ready), grace period, dealing for an idle winner | ✅ | integration (review and deal), e2e full match |
| Rematch | ✅ | integration |
| Several server instances on one database: row-locked changes, NOTIFY pushes, shared presence, `rev` ordering | ✅ | integration (two instances, one match, duplicate action sent to both) |

### Accounts and records
| Feature | Status | Evidence |
|---|---|---|
| Guest sessions (httpOnly cookie), register, login with guest merge, device link codes | ✅ API, 🟡 Settings UI | integration |
| Solo results verified by replay, idempotent, forged logs rejected | ✅ | integration |
| Records summary, streaks, filters (opponent, dates, mode, team, tournament), head-to-head, CSV/JSON export | ✅ API, ✅ head-to-head in e2e, 🟡 filter UI | integration, e2e |
| Structured game events stored per match | ✅ | written in `recordMatch` |

### Team matches and tournaments
| Feature | Status | Evidence |
|---|---|---|
| 2v2, 3v3, 4v4 lobbies; parallel tables; live standings; one team record; no double counting | ✅ server (2v2 played out), 🟡 3v3/4v4 and browser UI | integration |
| Individual knockout: seeding, byes, automatic advancement, champion, history | ✅ | integration |
| Team knockout | ✅ | integration |
| Host walkover | ✅ | integration |
| Host awards a table when a player has left | 🟡 | not automated |

### Platform
| Feature | Status |
|---|---|
| `npm install`, `dev`, `build`, `start`, `test`, `lint` | ✅ |
| Health check, security headers and CSP, rate limits, error handling | ✅ |
| PostgreSQL through `DATABASE_URL` (node-postgres driver) | ✅ Neon in production (migrations, row locks, LISTEN/NOTIFY, records) |
| Dockerfile | 🟡 not built here (no Docker available) |
| Legacy `records.json` import | 🟡 |
| Vercel: Build Output (CDN client, one function for `/api`, WebSocket), build-time migrations, 503 without a database | ✅ live check on production (December 2026): full two-player match over WebSockets, cross-origin socket refused, presence, records in Neon, no hidden-card leaks |

## Known limitations and next steps

1. Three- and four-player tables: rules unresolved (see `docs/RULES.md` §12).
2. Online "pause" is leave-and-return (your seat is kept) plus resign. There is no mutual pause.
3. Rate limits are per instance. On Vercel, add a firewall rule for a global limit (see `docs/DEPLOYMENT.md`).
4. Add Playwright coverage for exchange, team and tournament flows in the browser, and for the account UI.
5. Commission the original artwork (card backs and branding) to replace the temporary CSS patterns.

## Rule questions answered (December 2026)

The game's owner answered the five open questions; `docs/RULES.md` tags these rules [owner].
1. **No Ten selection:** the player who did not deal picks. The round winner shuffles and deals.
2. **Dry order:** any order.
3. **Dry multiplier:** each card's points are doubled, for any number of cards.
4. **Low-card chain:** only a run of the same low card counts; with a 6 and a 7 mixed, only the most recent counts.
5. **False Ogban claim:** no penalty; the claim is refused.
6. **Dry cards:** only sixes and sevens can be dried.

Still a [decision], open to change: a low-card chain that runs back before a multi-card dry adds those tricks undoubled, as the prototype did for a single dry.
