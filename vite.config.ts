import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cspMeta } from './scripts/csp.mjs';

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    // Production builds only: the dev server's hot reload needs inline scripts.
    { name: 'lumio-csp', apply: 'build', transformIndexHtml: (html: string) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${cspMeta()}`) },
  ],
  // Relative asset URLs so the same build loads from the Android app's assets folder.
  base: './',
  define: {
    __DEV__: JSON.stringify(mode !== 'production'),
    __LUMIO_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.1.0'),
  },
  // Greek text as UTF-8 instead of \u escapes (smaller bundle).
  esbuild: { charset: 'utf8' },
  server: { port: 5173, host: '127.0.0.1' },
  // Android 9 TV boxes: updatable WebView, Chromium 88+ required (see docs/ANDROID_TV.md).
  build: { target: ['chrome88', 'safari15', 'firefox90'], sourcemap: true },
}));
