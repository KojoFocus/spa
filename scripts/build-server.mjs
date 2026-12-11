// Bundles the server (and the shared engine it imports) into dist/server/index.js.
// Dependencies stay external and are loaded from node_modules at runtime.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const external = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];

await build({
  entryPoints: ['src/server/index.ts', 'src/server/db/migrate-cli.ts'],
  outdir: 'dist/server',
  outbase: 'src/server',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: true,
  external,
  // The built server always runs in production mode unless NODE_ENV says otherwise.
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url); process.env.NODE_ENV ??= 'production';",
  },
  logLevel: 'info',
});
