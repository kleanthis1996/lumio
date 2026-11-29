// Dependency-light production build using esbuild.
// `npm run build` (Vite) is the primary build on a developer machine; this script
// produces an equivalent static bundle and is what CI/offline environments use.
//
//   node scripts/build.mjs            -> dist/ (index.html + assets/)
//   node scripts/build.mjs --dev      -> unminified, __DEV__ = true (dev overlay on)
//   node scripts/build.mjs --single   -> dist/lumio.html, everything inlined
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cspMeta } from './csp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const dev = args.has('--dev');
const single = args.has('--single');
const outdir = join(root, 'dist');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

await rm(outdir, { recursive: true, force: true });
await mkdir(join(outdir, 'assets'), { recursive: true });

const result = await build({
  entryPoints: [join(root, 'src/main.tsx')],
  bundle: true,
  format: 'esm',
  // Android TV 9 (API 28) devices such as the Xiaomi Mi Box S run an updatable Android System
  // WebView. LUMIO requires WebView/Chromium 88+ (CSS aspect-ratio, flex gap, :focus-visible).
  target: ['chrome88', 'safari15', 'firefox90'],
  jsx: 'automatic',
  minify: !dev,
  // Greek text as UTF-8 instead of \u escapes: ~50 kB less JavaScript to download and parse.
  charset: 'utf8',
  // Rarely used screens become separate files (the single-file preview keeps everything inline).
  splitting: !single,
  chunkNames: 'chunk-[hash]',
  sourcemap: dev ? 'inline' : false,
  write: false,
  outdir: join(outdir, 'assets'),
  entryNames: 'main',
  loader: { '.svg': 'text' },
  define: {
    __DEV__: JSON.stringify(dev),
    __LUMIO_VERSION__: JSON.stringify(pkg.version),
    'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'),
  },
  logLevel: 'warning',
  metafile: true,
});

const js = result.outputFiles.find((f) => f.path.endsWith('/main.js'));
const css = result.outputFiles.find((f) => f.path.endsWith('.css'));
const template = await readFile(join(root, 'index.html'), 'utf8');
const scriptTag = '<script type="module" src="/src/main.tsx"></script>';
if (!template.includes(scriptTag)) throw new Error('index.html entry script tag not found');

let html;
if (single) {
  const safeJs = js.text.replace(/<\/script/gi, '<\\/script');
  html = template
    .replace('</head>', () => `    <style>${css ? css.text : ''}</style>\n  </head>`)
    // Replacement functions: minified code contains "$&", which a replacement *string* would expand.
    .replace(scriptTag, () => `<script type="module">${safeJs}</script>`);
  if (html.includes('/src/main.tsx')) throw new Error('single-file build: entry script was not replaced cleanly');
  await writeFile(join(outdir, 'lumio.html'), html);
} else {
  for (const f of result.outputFiles.filter((o) => o.path.endsWith('.js'))) await writeFile(f.path, f.contents);
  if (css) await writeFile(join(outdir, 'assets/main.css'), css.contents);
  html = template
    .replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${cspMeta()}`)
    .replace('</head>', `    <link rel="stylesheet" href="./assets/main.css" />\n  </head>`)
    .replace(scriptTag, '<script type="module" src="./assets/main.js"></script>');
  await writeFile(join(outdir, 'index.html'), html);
  // Static files (the intro film) are served as they are.
  await cp(join(root, 'public'), outdir, { recursive: true });
}

const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
console.info(`LUMIO ${pkg.version} built (${dev ? 'dev' : 'production'}${single ? ', single file' : ''})`);
// Start-up JS = main.js plus everything it imports statically; the rest loads on demand.
const outputs = result.metafile.outputs;
const rel = (p) => Object.keys(outputs).find((k) => p.endsWith(k.replace(/^.*?dist\//, 'dist/'))) ?? p;
const startup = new Set();
const visit = (key) => {
  if (startup.has(key)) return;
  startup.add(key);
  for (const imp of outputs[key]?.imports ?? []) if (imp.kind === 'import-statement') visit(imp.path);
};
visit(rel(js.path));
const jsFiles = Object.entries(outputs).filter(([k]) => k.endsWith('.js'));
const size = (keys) => keys.reduce((n, [, o]) => n + o.bytes, 0);
if (!single) {
  // Preload the start-up chunks so they download in parallel with main.js.
  const preload = [...startup].filter((k) => k.includes('/chunk-')).map((k) => `    <link rel="modulepreload" href="./assets/${k.split('/').pop()}" />`);
  const indexPath = join(outdir, 'index.html');
  await writeFile(indexPath, (await readFile(indexPath, 'utf8')).replace('</head>', `${preload.join('\n')}\n  </head>`));
}
console.info(`  js  ${kb(size(jsFiles.filter(([k]) => startup.has(k))))} at start-up, ${kb(size(jsFiles.filter(([k]) => !startup.has(k))))} on demand`);
if (css) console.info(`  css ${kb(css.contents.length)}`);
