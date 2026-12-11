# Deploying SPA

SPA runs either on **Vercel** (the client on Vercel's CDN, the server as a Vercel Function) or as a **long-running Node.js process** on any host. Both need PostgreSQL in production.

## How online play works across instances

Room and match state lives in PostgreSQL, not in server memory, so any server instance can serve any player:

- Every change (join, deal, play, claim…) runs in a transaction that locks the room's row, applies the action, records finished results and stores the new state with a revision number (`rev`). Two instances can never overwrite each other.
- In the same transaction the server sends `NOTIFY spa_rooms`. Every instance listens and pushes fresh, personalised views to its own WebSocket clients.
- Presence (who is online) is a table of connections. Clients check in every 20 seconds, which also catches any update that was missed. A player counts as online for 45 seconds after their last check-in.
- Clients ignore a view older than the one they have, since views can arrive from different instances out of order.

## Vercel (current production)

The repository includes `vercel.json` and `scripts/vercel-build.mjs`, which writes Vercel's Build Output: the static client, one Node.js function for `/api` (REST and the Socket.IO WebSocket at `/api/socket.io`), and routing with security headers.

### One-time setup

1. **Add a database.** In the Vercel dashboard, open the project, then **Storage → Create Database → Neon (Serverless Postgres)**. Connect it to the Production and Preview environments. Neon adds `DATABASE_URL` and `DATABASE_URL_UNPOOLED`, which SPA reads automatically.
2. **Pick nearby regions.** Put the database and the functions in the same region (for players in West Africa, London: Neon region `lhr1` and Vercel `lhr1`; Frankfurt, `fra1`, is next closest). Neon cannot move a database to another region later. Set the function region under **Settings → Functions**.
3. **Fluid compute** must be on (**Settings → Functions**). It is the default for new projects, and Vercel requires it for WebSockets.
4. **Redeploy** (or push to `main`). The build applies database migrations before the new version goes live.

### Behaviour on Vercel

- A Vercel Function runs for at most 300 seconds on the Hobby plan (800 on Pro), so each WebSocket connection is closed after that time. The client reconnects within a second or two and resynchronises. Players see a brief "Reconnecting" at most once every five minutes.
- Without a database, the static site and solo play still load, but `/api` answers `503` with "Online play is not set up yet."
- The per-IP rate limits are kept in each instance's memory, so on Vercel they apply per instance. Vercel's firewall can add a global limit.
- Deployment Protection (Vercel Authentication) applies to preview URLs. The production domain must stay public for players.

## Long-running Node.js host (Render, Railway, Fly.io, a VPS)

1. Create a PostgreSQL database and copy its connection string.
2. Create a web service from this repository:
   - Build command: `npm ci && npm run build`
   - Start command: `npm run start`
   - Health check path: `/api/health`
   - Environment: `DATABASE_URL` (the connection string) and `TRUST_PROXY=1`
3. Deploy. Migrations run automatically at startup.

A `Dockerfile` is included for container hosts. Several instances may run behind a load balancer; no sticky sessions or extra adapter are needed. The database must support `LISTEN/NOTIFY` on the listen connection (see `DATABASE_URL_UNPOOLED` below).

## Settings

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes (production) | PostgreSQL 14 or newer. `POSTGRES_URL` is accepted too. Add `?sslmode=require` when the provider needs TLS. A transaction pooler (PgBouncer, Neon's pooled URL) is fine here. |
| `DATABASE_URL_UNPOOLED` | with a pooler | A direct connection, used for `LISTEN` and migrations. `POSTGRES_URL_NON_POOLING` is accepted too. Defaults to `DATABASE_URL`. |
| `MIGRATE_ON_START` | optional | `0` to skip migrations at startup. Defaults to on, except on Vercel, where the build migrates. |
| `PORT` | host-provided | Defaults to 3000. |
| `TRUST_PROXY` | behind a proxy | `1` so secure cookies work behind TLS termination. Automatic on Vercel. |
| `ALLOWED_ORIGINS` | optional | Extra origins allowed to open WebSockets. The site's own origin is always allowed. |
| `SESSION_DAYS` | optional | Session lifetime in days (default 180). |
| `DEAL_GRACE_SECONDS` | optional | Round review grace period (default 20): the winner may deal after it even if the loser has not pressed Ready, and a loser who has pressed Ready may deal for an idle winner after it. |

## Security checklist

- Serve over HTTPS only. Cookies are `Secure` in production, `HttpOnly` and `SameSite=Lax`.
- Responses send a strict Content Security Policy and anti-framing headers (on Vercel, from `.vercel/output/config.json`).
- WebSocket connections are accepted from the site's own origin only (plus `ALLOWED_ORIGINS`).
- Login, account and join endpoints are rate-limited per IP, and socket events per connection.
- Room codes are 6 characters from a 31-symbol alphabet (about 887 million combinations), combined with join rate limits.
- Back up the database regularly. Records, accounts and live rooms are all in PostgreSQL.

## Operations

- `GET /api/health` returns `200 {"status":"ok"}` when the database answers, otherwise `503`.
- Logs go to stdout and stderr with timestamps (on Vercel: the project's **Logs** tab). Unexpected errors are logged, and clients receive a generic message.
- Every change is committed before it is acknowledged, so restarts, redeploys and lost instances never lose a move.
