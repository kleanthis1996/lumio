// LG webOS TV build: the same LUMIO web app, packaged as a webOS web app.
//
//   node scripts/build-webos.mjs        -> dist-webos/ (appinfo.json, index.html, main.js, ...)
//   ares-package dist-webos             -> app.lumio.tv_<version>_all.ipk   (LG's webOS CLI)
//
// Differences from the Android/web build, all forced by how webOS runs apps:
//  - webOS loads apps from the TV's file system (file://). Browsers refuse ES-module scripts
//    there, so this build is one classic script (IIFE) with no code splitting.
//  - JavaScript is lowered for older TV browsers (webOS 6 = Chromium 79). The layout needs
//    Chromium 84+ (flex gap) and 88+ (aspect-ratio) to look right: webOS 22 (2022) and later.
//  - The Content-Security-Policy also allows `file:` for the app's own files.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP } from './csp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = join(root, 'dist-webos');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
export const WEBOS_APP_ID = 'app.lumio.tv';

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

const result = await build({
  entryPoints: [join(root, 'src/main.tsx')],
  bundle: true,
  format: 'iife',
  target: ['chrome79'],
  jsx: 'automatic',
  minify: true,
  charset: 'utf8',
  splitting: false,
  write: false,
  outdir,
  entryNames: 'main',
  loader: { '.svg': 'text' },
  define: {
    __DEV__: 'false',
    __LUMIO_VERSION__: JSON.stringify(pkg.version),
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  logLevel: 'warning',
});
const js = result.outputFiles.find((f) => f.path.endsWith('.js'));
const css = result.outputFiles.find((f) => f.path.endsWith('.css'));
await writeFile(join(outdir, 'main.js'), js.contents);
if (css) await writeFile(join(outdir, 'main.css'), css.contents);

const csp = CSP.replace("script-src 'self'", "script-src 'self' file:")
  .replace("style-src 'self'", "style-src 'self' file:")
  .replace("default-src 'self'", "default-src 'self' file:")
  // '*' covers file: only in newer browsers (CSP3); say it explicitly for older TVs.
  .replace('img-src *', 'img-src * file:')
  .replace('media-src *', 'media-src * file:');
const template = await readFile(join(root, 'index.html'), 'utf8');
const scriptTag = '<script type="module" src="/src/main.tsx"></script>';
if (!template.includes(scriptTag)) throw new Error('index.html entry script tag not found');
const html = template
  .replace('<meta charset="UTF-8" />', () => `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`)
  .replace('</head>', () => `    <link rel="stylesheet" href="./main.css" />\n  </head>`)
  .replace(scriptTag, () => '<script src="./main.js"></script>');
await writeFile(join(outdir, 'index.html'), html);

// The app's own files (brand artwork, intro film) and the webOS package files.
await cp(join(root, 'public'), outdir, { recursive: true });
await cp(join(root, 'webos'), outdir, { recursive: true });
const appinfo = JSON.parse(await readFile(join(root, 'webos/appinfo.json'), 'utf8'));
appinfo.version = pkg.version;
await writeFile(join(outdir, 'appinfo.json'), JSON.stringify(appinfo, null, 2) + '\n');
for (const f of ['appinfo.json', 'index.html', 'main.js', 'icon.png', 'largeIcon.png', 'splash.png']) {
  if (!existsSync(join(outdir, f))) throw new Error(`webOS build: ${f} missing`);
}

console.info(`LUMIO ${pkg.version} built for LG webOS → dist-webos/ (${(js.contents.length / 1024).toFixed(1)} kB JS)`);
console.info('Package:  ares-package dist-webos   ·   Install:  ares-install --device tv app.lumio.tv_' + pkg.version + '_all.ipk');
