# Repository audit: SPA starter 1.2.0

Audit date: 2026-12-10. The audited files are preserved unchanged in `legacy/`.

## What was there

| File | Size | Contents |
|---|---|---|
| `server.js` | 7.4 KB, minified style | Plain `http` server with JSON-over-POST polling API. Private rooms, team rooms and knockout tournaments, a second copy of the rules engine, records in a JSON file. |
| `public/index.html` | 9.4 KB | Online lobby and online table (polling every 800 ms). |
| `public/solo.html` | 31 KB | SPA 1.1 solo prototype: its own rules engine, a bot, drag-to-play, dry, Ogban, exchanges, card-back themes and a victory screen. |
| `test/smoke.test.js` | 1.4 KB | One API smoke test: create, join, play 5 tricks, one record saved. It passes. |

No dependencies, no build step, no TypeScript, no linting, no database.

## Critical defects

1. **The app does not load on Windows.** The static whitelist compares `path.join('public', …)` (which produces `public\index.html` on Windows) with `'public/index.html'`. Every page returns 404, so `npm run dev` runs but nothing loads, and nothing is logged.
2. **There are two inconsistent rules engines.** The solo and online engines differ:
   - dry order: the solo engine accepts any order, the online engine requires the declared order
   - the single-dry low-card bonus exists only in solo
   - exchange selection works differently in each
   - the online server silently reshuffles when the stock runs low
3. **Ogban detection leaks.** The online state includes `proof: true` whenever a claim is available, and the Ogban buttons only appear then. This removes the detection skill the mechanic exists for.
4. **The final-trick Ogban cannot be claimed.** In solo, a violation proven by the final card is lost, because the round ends at once and claims are blocked while cards animate and after the round ends.
5. **The online server silently reshuffles mid-flow.** `deal()` replaces the stock whenever it holds fewer than 10 cards. The brief forbids silent reshuffles.

## Gameplay gaps

- Same-suit exchange is not blind and is not chosen by the opponent. Solo lets the requester pick, and online picks at random.
- The solo bot exchanges its *highest* cards when it holds no ten, which is backwards.
- The four difficulty levels share one heuristic. Difficulty only changes Ogban detection and risk probabilities. The bot does not remember cards or plan, and it decides to dry at random (65 % when holding three cards or fewer).
- The bot claims Ogban before the revealing card reaches the table. It never claims at round end.
- Previous-round cards are not kept face down: the played pile is cleared at the start of every round.
- There is no keyboard play: cards in hand are buttons that do nothing outside dry or exchange mode.
- Sound and reduced-motion preferences are not respected. The victory sound always plays.
- Solo progress lives in memory only and is lost on reload.
- Online play supports tap and swipe-up only, with no animations and no WhatsApp share.

## Architecture weaknesses

- Rules, rendering and networking are interleaved in single-line scripts, so they cannot be unit tested.
- Rooms live in memory and are lost on restart. Records are one JSON file, rewritten in full on every save.
- There are no accounts. Identity is a per-room UUID and token in `localStorage`. Records are keyed by display name, so cross-device history is impossible.
- Polling causes wasted traffic and a delay of up to 800 ms.
- Team matches pair players by join order. Tournaments support only 2, 4 or 8 entrants, with no byes, no seeding, no team tournaments and no handling of abandoned matches.

## Security issues

| Issue | Impact |
|---|---|
| Six-digit room codes, no rate limiting on join | Codes can be brute-forced to enter private rooms |
| `/api/records` is public and unauthenticated | Every player name and result on the deployment is exposed |
| `proof` flag in state (above) | Gameplay information leak |
| Any member can call `next` or `shuffle` at any time after a round | A round can be dealt before the loser has reviewed it |
| No duplicate-action protection | A retried request can apply an action twice |
| Every error is returned as HTTP 400 with the raw message | Internal details can leak, and server faults look like client errors |
| No security headers, no HTTPS guidance in code | General hardening is missing |

Hidden hands are redacted correctly in the online view. The opponent's dried cards beyond the first are sent as `null`, which is correct.

## What is retained

- **Rules and scoring:** the solo prototype's logic is the reference (see `docs/RULES.md`), including the dry formula, the low-card chain, the 7-cuts-6 exception and the Ogban proof condition.
- **Design language:** the deep green felt (`#182e29`), cream cards, gold accent (`#e8c279`) and the "Make your last card count." voice.
- **Card backs:** classic, kente, adinkra and woven patterns, ported as-is to CSS, with a new "minimal" option added.
- **Interactions:** drag to the centre to play, tap only for deliberate selection, dried cards shown beside the hand and draggable, the opponent card flying and flipping, the trick moving to the side pile, and the golden victory dialog.
- **Product structure:** private rooms with codes and links, team matches (parallel tables), knockout tournaments and a records screen.

## Decision

The core rules are proven, but the code cannot be extended safely. The project is rebuilt incrementally around a **single shared TypeScript engine** that preserves the prototype's rules exactly. The UI, server and persistence are rebuilt on top of that engine. See `docs/PLAN.md`.
