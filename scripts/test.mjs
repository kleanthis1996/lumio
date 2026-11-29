// Unit test runner: bundles each test/unit/*.test.ts with esbuild and runs it with
// Node's built-in test runner (node:test). No Vitest/Jest dependency required.
import { build } from 'esbuild';
import { readdir, rm, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = join(root, '.test-build');
const filter = process.argv[2];

const files = (await readdir(join(root, 'test/unit')))
  .filter((f) => f.endsWith('.test.ts'))
  .filter((f) => !filter || f.includes(filter));

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

await build({
  entryPoints: files.map((f) => join(root, 'test/unit', f)),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outdir,
  outExtension: { '.js': '.mjs' },
  external: ['node:*'],
  define: { __DEV__: 'true', __LUMIO_VERSION__: '"test"' },
  logLevel: 'warning',
});

const outputs = files.map((f) => join(outdir, f.replace(/\.ts$/, '.mjs')));
const run = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...outputs], { stdio: 'inherit' });
process.exit(run.status ?? 1);
