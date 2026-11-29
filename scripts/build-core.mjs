// Bundles LUMIO's shared rules (src/core/index.ts) into one classic script for JavaScriptCore
// on iOS: dist-core/lumio-core.js, global `LumioCore`. No DOM, no network of its own.
import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
await mkdir(join(root, 'dist-core'), { recursive: true });
const result = await build({
  entryPoints: [join(root, 'src/core/index.ts')],
  bundle: true,
  format: 'iife',
  globalName: 'LumioCore',
  platform: 'neutral',
  target: 'es2020',
  minify: true,
  legalComments: 'none',
  outfile: join(root, 'dist-core/lumio-core.js'),
  define: { __DEV__: 'false', __LUMIO_VERSION__: '"core"' },
  metafile: true,
  logLevel: 'warning',
});
const bytes = Object.values(result.metafile.outputs)[0].bytes;
console.log(`LUMIO core built → dist-core/lumio-core.js (${(bytes / 1024).toFixed(1)} kB)`);
