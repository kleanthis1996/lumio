// Bundles test/perf/selection-bench.ts and prints its measurements as JSON.
import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = join(root, '.test-build', 'selection-bench.mjs');
const scenarios = process.argv.includes('--scenarios');
await build({ entryPoints: [join(root, scenarios ? 'test/perf/selection-scenarios.ts' : 'test/perf/selection-bench.ts')], bundle: true, platform: 'node', format: 'esm', outfile, define: { __DEV__: 'false', __LUMIO_VERSION__: '"bench"' }, logLevel: 'warning' });
const mod = await import(outfile);
if (scenarios) {
  const rows = mod.runScenarios();
  console.log('| # | Scenario | Expected | Chosen | |\n| --- | --- | --- | --- | --- |');
  for (const r of rows) console.log(`| ${r.id} | ${r.scenario} | ${r.expected} | ${r.chosen} | ${r.ok ? '✔' : '✘'} |`);
} else console.log(JSON.stringify(await mod.run()));
