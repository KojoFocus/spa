// Builds the app for Vercel using the Build Output API (https://vercel.com/docs/build-output-api):
//   .vercel/output/static            the client, served by Vercel's CDN
//   .vercel/output/functions/api.func one Node.js function for /api (REST and the Socket.IO WebSocket)
//   .vercel/output/config.json       routing and headers
// When a database is configured (DATABASE_URL or POSTGRES_URL), migrations are applied first.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { build as esbuild } from 'esbuild';
import { build as viteBuild } from 'vite';

const out = '.vercel/output';
const fn = `${out}/functions/api.func`;
const nodeMajor = process.versions.node.split('.')[0];

function node(args) {
  const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// 1. Database migrations, before the new code goes live. Neon's direct (unpooled) URL is preferred for DDL.
const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (dbUrl) {
  console.log('Applying database migrations…');
  node(['--import', 'tsx', 'src/server/db/migrate-cli.ts']);
} else {
  console.warn('No DATABASE_URL: skipping migrations. Online play needs a Postgres database (see docs/DEPLOYMENT.md).');
}

// 2. Client.
await viteBuild();
rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });
cpSync('dist/client', `${out}/static`, { recursive: true });

// 3. Server function: one self-contained ES module. Optional native add-ons and local-only code stay out.
await esbuild({
  entryPoints: ['src/server/vercel.ts'],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: 'node',
  target: `node${nodeMajor}`,
  format: 'esm',
  sourcemap: true,
  external: ['pg-native', 'bufferutil', 'utf-8-validate', '@electric-sql/pglite', '@electric-sql/pglite/*', 'drizzle-orm/pglite', 'drizzle-orm/pglite/*', 'vite'],
  banner: {
    js: [
      "import { createRequire as __cr } from 'node:module';",
      "import { fileURLToPath as __fup } from 'node:url';",
      "import { dirname as __dn } from 'node:path';",
      'const require = __cr(import.meta.url);',
      'const __filename = __fup(import.meta.url);',
      'const __dirname = __dn(__filename);',
      "process.env.NODE_ENV ??= 'production';",
    ].join(' '),
  },
  logLevel: 'info',
});
writeFileSync(
  `${fn}/.vc-config.json`,
  JSON.stringify(
    {
      runtime: `nodejs${nodeMajor}.x`,
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      shouldAddHelpers: false,
      shouldAddSourcemapSupport: true,
      // WebSocket connections last at most this long (the Hobby plan's maximum); clients reconnect.
      maxDuration: 300,
    },
    null,
    2,
  ),
);

// 4. Routing and headers. Keep the CSP in step with securityHeaders() in src/server/app.ts.
const security = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; '),
};
const config = {
  version: 3,
  routes: [
    { src: '^/api(?:/.*)?$', dest: '/api' },
    { src: '^/assets/(.*)$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '^/(.*)$', headers: security, continue: true },
    { handle: 'filesystem' },
    // Client-side routes (/room/ABC123, /records…) load the app.
    { src: '^/(?!assets/).*$', dest: '/index.html' },
  ],
};
writeFileSync(`${out}/config.json`, JSON.stringify(config, null, 2));
console.log(`Vercel output written to ${out} (function runtime nodejs${nodeMajor}.x).`);
