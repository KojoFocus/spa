# Deploying SPA

SPA needs a **long-running Node.js process**: online play uses WebSockets, and live rooms are held in memory between actions. Serverless function hosting (Vercel Functions, Netlify Functions, AWS Lambda) cannot keep these connections open. Use a platform that runs a persistent web service, together with managed PostgreSQL.

## Recommended: Render (web service + PostgreSQL)

1. Create a **PostgreSQL** instance and copy its *internal* connection string.
2. Create a **Web Service** from this repository:
   - Build command: `npm ci && npm run build`
   - Start command: `npm run start`
   - Health check path: `/api/health`
   - Environment:
     - `DATABASE_URL` = the connection string
     - `TRUST_PROXY=1`
     - `NODE_VERSION=22`
3. Deploy. Migrations run automatically at startup.

Railway and Fly.io work the same way: build with `npm run build`, start with `npm run start`, attach PostgreSQL and set `DATABASE_URL`. A `Dockerfile` is included for container-based hosts.

## Settings

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes (production) | PostgreSQL 14 or newer. Add `?sslmode=require` when the provider needs TLS. |
| `PORT` | host-provided | Defaults to 3000. |
| `TRUST_PROXY` | behind a proxy | `1` so secure cookies work behind TLS termination. |
| `ALLOWED_ORIGINS` | optional | Extra origins allowed to open WebSockets. The site's own origin is always allowed. |
| `SESSION_DAYS` | optional | Session lifetime in days (default 180). |
| `DEAL_GRACE_SECONDS` | optional | Round review grace period (default 20): the winner may deal after it even if the loser has not pressed Ready, and a loser who has pressed Ready may deal for an idle winner after it. |

## Scaling

Run **one instance**. Room state lives in process memory and is written to PostgreSQL after every action, so a restart or redeploy resumes every unfinished match. Running several instances requires a Socket.IO adapter (for example Redis), sticky sessions, and routing each room to a single instance. None of these are implemented yet.

## Security checklist

- Serve over HTTPS only. Cookies are `Secure` in production, `HttpOnly` and `SameSite=Lax`.
- Production responses send a strict Content Security Policy and anti-framing headers.
- Login, account and join endpoints are rate-limited per IP, and socket events per connection. The in-memory limiter suits one instance; put a WAF or proxy limit in front for more.
- Room codes are 6 characters from a 31-symbol alphabet (about 887 million combinations), combined with join rate limits.
- Back up the database regularly. Records, accounts and live rooms are all in PostgreSQL.

## Operations

- `GET /api/health` returns `200 {"status":"ok"}` when the database answers, otherwise `503`.
- Logs go to stdout and stderr with timestamps. Unexpected errors are logged, and clients receive a generic message.
- `SIGTERM` saves all rooms before exiting, so deploys do not lose matches.
