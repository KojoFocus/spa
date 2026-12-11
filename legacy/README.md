# SPA — development starter

## Run locally
Requires Node.js 20 or newer. Extract the ZIP, open this folder in VS Code and run:

```sh
npm install
npm run dev
```
Open http://localhost:3000. Run `npm test` for the private-match API smoke test.

## Features
- Solo: original SPA 1.1 prototype, including card collection, difficulty, dry, Ogban and exchanges.
- Private rooms: named guests, six-digit codes, invitation links and browser-local room resumption.
- Team matches: 2v2, 3v3, 4v4; alternating join order assigns teams; separate two-player tables and aggregate scores.
- Individual knockout tournaments: 2, 4 or 8 entrants; winners advance automatically.
- Online records: completed matches and tournament stages saved to JSON, accessible from Records.

## Hosting
Use a Node hosting service, not static-only hosting. Start command `npm start`. Set PORT as required by host and DATA_FILE to a file on a writable persistent volume. Use HTTPS. All players must access the same server. For local device testing, use the host computer's LAN IP and allow the port through the firewall.

## Known limitations
This is a runnable starter, not production-ready. Rooms live in memory and disappear on server restart. Records persist only if the data file persists; records are public to this deployment. No durable player accounts, cross-device identity, solo history, team tournaments or advanced analytics. Online gameplay uses a separate engine: exchange selection and dry scoring/order, final-trick Ogban timing and animations are not fully equivalent to solo. Online cards support tap and upward swipe, not full animated drag-and-drop. Browser UI, team and tournament flows have not been end-to-end tested. The private-match API smoke test covers creation, joining, hidden hands, dealing, five tricks and record creation. Production deployment needs security hardening, durable room storage and additional tests.
