// Load fixture for performance measurements: a Stremio-protocol addon with many large
// catalogs (100 items each), per-item poster images and artificial network latency.
// It records how many catalog requests ran at the same time and how many posters were fetched.
// Fixture only — generated placeholder artwork, no real content.
import { createServer } from 'node:http';

const GENRES = ['Action', 'Adventure', 'Drama', 'Comedy', 'Animation'];
const CATALOGS = 6;
const ITEMS = 100;

export function startLoadAddon({ catalogDelayMs = 250, posterDelayMs = 40 } = {}) {
  const stats = { catalogRequests: 0, peakConcurrentCatalogs: 0, posterRequests: 0, posterBytes: 0 };
  let running = 0;
  const manifest = {
    id: 'dev.lumio.load-fixture',
    version: '1.0.0',
    name: 'LUMIO Load Fixture',
    resources: ['catalog', 'meta'],
    types: ['movie'],
    idPrefixes: ['lumioload:'],
    catalogs: Array.from({ length: CATALOGS }, (_, c) => ({ type: 'movie', id: `load-${c}`, name: `Load ${c + 1}`, extra: [{ name: 'genre', options: GENRES }, { name: 'skip' }] })),
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'max-age=3600' });
      res.end(body);
    };
    if (url.pathname === '/manifest.json') return send(200, JSON.stringify(manifest));
    const cat = url.pathname.match(/^\/catalog\/movie\/(load-\d+)(?:\/([^/]+))?\.json$/);
    if (cat) {
      stats.catalogRequests++;
      running++;
      stats.peakConcurrentCatalogs = Math.max(stats.peakConcurrentCatalogs, running);
      const origin = `http://${req.headers.host}`;
      setTimeout(() => {
        running--;
        const metas = Array.from({ length: ITEMS }, (_, i) => ({
          id: `lumioload:${cat[1]}-${i}`,
          type: 'movie',
          name: `Item ${cat[1]} ${i + 1}`,
          poster: `${origin}/poster/${cat[1]}-${i}.svg`,
          genres: [GENRES[i % GENRES.length]],
          releaseInfo: '2024',
        }));
        send(200, JSON.stringify({ metas }));
      }, catalogDelayMs);
      return;
    }
    const poster = url.pathname.match(/^\/poster\/([\w-]+)\.svg$/);
    if (poster) {
      stats.posterRequests++;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600"><rect width="400" height="600" fill="#17264A"/><circle cx="200" cy="260" r="110" fill="none" stroke="#5B9CFF" stroke-width="10"/><text x="200" y="500" fill="#F5F7FC" font-family="sans-serif" font-size="30" text-anchor="middle">${poster[1]}</text></svg>`;
      stats.posterBytes += svg.length;
      setTimeout(() => send(200, svg, 'image/svg+xml'), posterDelayMs);
      return;
    }
    if (url.pathname.startsWith('/meta/')) return send(200, JSON.stringify({ meta: null }));
    send(404, '{}');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, stats, url: `http://127.0.0.1:${server.address().port}/manifest.json`, manifest })));
}
