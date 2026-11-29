# Development

## Requirements
Node.js ≥ 20.11 (22 LTS recommended), npm, and Google Chrome for end-to-end tests.

## Commands

```bash
npm install                 # once
npm run dev                 # Vite dev server → http://127.0.0.1:5173 (dev remote overlay on)
npm run typecheck           # tsc --noEmit
npm run lint                # ESLint (typescript-eslint + react-hooks)
npm test                    # unit tests (esbuild bundle + node --test)
npm run build               # typecheck + Vite production build → dist/
npm run preview             # serve the Vite build

npm run build:esbuild       # dependency-light production build → dist/ (no Vite)
node scripts/build.mjs --dev      # unminified, __DEV__ on
node scripts/build.mjs --single   # one self-contained dist/lumio.html
npm run serve:dist          # serve dist/ on http://127.0.0.1:4173
npm run test:e2e            # esbuild build + keyboard-only e2e in headless Chrome
npm run test-addon          # fixture addon → http://127.0.0.1:7010/manifest.json
npm run check               # typecheck + lint + unit tests + build
```

`npm test -- ranking` runs only test files whose name contains "ranking".

E2E uses Playwright's `chrome` channel. To use a specific browser: `CHROME_PATH=/path/to/chrome npm run test:e2e`.

## Trying a real addon locally
1. `npm run test-addon`
2. In LUMIO: **Addons → Add addon** → `http://127.0.0.1:7010/manifest.json` → **Check addon** → review → **Install addon**.
3. Browse **Movies → Test Movies**. Streams from this addon include a torrent (shown as unsupported), a broken HTTP source (exercises fallback) and, if you start the server with `LUMIO_SAMPLE_VIDEO=/path/to/clip.mp4` pointing at a video you are authorised to use, a playable MP4 for the real browser engine.

## Keyboard / remote
Arrows = D-pad, Enter = OK, Escape or Backspace = Back, Space = Play/Pause. Mouse works but is never required. The developer remote (bottom-right) sends the same keys; toggle it in **Settings → Appearance**.

## TV preview
**Settings → Appearance → TV preview**, or the Fit / 1080P / 4K buttons on the developer remote: renders the UI on a fixed 1920×1080 or 3840×2160 canvas scaled to your window, with safe-area margins. "Fit window" scales the UI with the window width (good for debugging at small sizes).

## Conventions
- Design tokens live only in `src/styles/tokens.css`. Components use variables, never raw colours or spacing.
- Every focusable element: a semantic `<button>`/`<input>` with `data-nav` and, where focus must be restored, a stable `data-nav-id`. Horizontal groups get `data-nav-row`; regions get `data-nav-zone`; modals use the `Modal` component (focus trap + restore).
- No visible control without an action. Unsupported capabilities are explained, not hidden.
- Remote data: `useResource` / `usePagedResource` keyed by request; integrations accept an `AbortSignal`.
- New addon features: add types in `integrations/stremio/types`, validation in the matching module, and tests.

## Fonts
`index.html` loads Manrope from Google Fonts for convenience. For packaged builds, self-host it: `npm i @fontsource-variable/manrope`, `import '@fontsource-variable/manrope'` in `main.tsx`, set `--font-family: 'Manrope Variable', …` and remove the Google Fonts links.

## Environment notes for this milestone
This codebase was produced in a sandbox without package-install access. There, type checking used `tsconfig.offline.json` (minimal React declarations in `scripts/offline-types/`), builds used `scripts/build.mjs` (esbuild), unit tests ran through `scripts/test.mjs`, and e2e ran with a local Chrome. **`npm run dev`, `npm run build` (Vite), `npm run lint` and `npm run typecheck` with the real `@types/react` were not executed there** — run `npm run check` once after `npm install` and fix anything the stricter real React types report.
