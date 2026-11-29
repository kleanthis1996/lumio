/**
 * Logging that never leaks secrets.
 *
 * Configured Stremio addon URLs routinely carry API keys or encoded configuration
 * in their path (e.g. https://host/<base64-config>/manifest.json). Every URL that
 * passes through the logger is reduced to origin + a masked path.
 */

const SECRET_KEY = /(token|auth|key|secret|password|passwd|session|apikey|access)/i;
const LONG_SEGMENT = /^[A-Za-z0-9._~%+=-]{24,}$/;

export function redactUrl(input: string): string {
  try {
    const url = new URL(input);
    const path = url.pathname
      .split('/')
      .map((seg) => (LONG_SEGMENT.test(seg) ? '•••' : seg))
      .join('/');
    const query = url.search ? '?•••' : '';
    return `${url.protocol}//${url.host}${path}${query}`;
  } catch {
    return '[invalid-url]';
  }
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[…]';
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) return redactUrl(value);
    if (LONG_SEGMENT.test(value) && value.length > 40) return '•••';
    return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redactValue(v, depth + 1));
  if (value instanceof Error) return { name: value.name, message: redactValue(value.message, depth + 1) };
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY.test(k) ? '•••' : redactValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

type Level = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  level: Level;
  scope: string;
  message: string;
  data?: unknown;
  at: number;
}

const buffer: LogEntry[] = [];
const MAX_ENTRIES = 200;

function write(level: Level, scope: string, message: string, data?: unknown) {
  const entry: LogEntry = { level, scope, message, data: data === undefined ? undefined : redactValue(data), at: Date.now() };
  buffer.push(entry);
  if (buffer.length > MAX_ENTRIES) buffer.shift();
  if (level === 'debug' && !__DEV__) return;
  const line = `[lumio:${scope}] ${message}`;
  const args = entry.data === undefined ? [line] : [line, entry.data];
  if (level === 'error') console.error(...args);
  else if (level === 'warn') console.warn(...args);
  else if (__DEV__) console.info(...args);
}

export function createLogger(scope: string) {
  return {
    debug: (m: string, d?: unknown) => write('debug', scope, m, d),
    info: (m: string, d?: unknown) => write('info', scope, m, d),
    warn: (m: string, d?: unknown) => write('warn', scope, m, d),
    error: (m: string, d?: unknown) => write('error', scope, m, d),
  };
}

export function recentLogs(): readonly LogEntry[] {
  return buffer;
}
