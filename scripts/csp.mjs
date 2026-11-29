// Content-Security-Policy for packaged builds (dist/index.html, Vite production, Android assets).
//
// Addons are user-chosen and can live on any http(s) origin, so network sources stay broad;
// what CSP buys us is that addon-provided strings can never become executable code: no inline
// or remote scripts, no eval, no plugins, no form posts, no <base> hijacking.
// The only frames allowed are YouTube's embedded player (trailers listed in catalog metadata);
// it runs sandboxed and cross-origin, so it cannot reach the app.
// Not applied to the Vite dev server (its HMR needs inline scripts) or the single-file preview.
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // React sets style attributes (e.g. progress widths); stylesheets come from self + Google Fonts.
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  'img-src * data: blob:',
  'media-src * blob:',
  'connect-src *',
  "object-src 'none'",
  // LUMIO's trailer page (GitHub Pages) is used where the app runs from local files (LG webOS).
  "frame-src https://www.youtube-nocookie.com https://www.youtube.com https://kleanthis1996.github.io",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export const cspMeta = () => `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`;
