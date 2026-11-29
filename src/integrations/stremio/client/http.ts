import { createLogger, redactUrl } from '../../../utils/logger';
import { AddonError } from './errors';

const log = createLogger('http');

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
  /** Cache successful responses in memory for this long. 0 disables caching. */
  cacheTtlMs?: number;
}

export interface HttpClientConfig {
  fetch: typeof fetch;
  defaultTimeoutMs: number;
  defaultRetries: number;
  maxResponseBytes: number;
  retryBaseDelayMs: number;
  now: () => number;
}

interface CacheEntry {
  value: unknown;
  expires: number;
}

/**
 * JSON-over-HTTP client for addon requests: timeouts, cancellation, bounded retries with
 * backoff, in-flight de-duplication, a small TTL cache and response size limits.
 * Errors are converted to AddonError and never include the request URL.
 */
export class HttpClient {
  private cache = new Map<string, CacheEntry>();
  private inflight = new Map<string, Promise<unknown>>();
  private config: HttpClientConfig;

  constructor(config: Partial<HttpClientConfig> = {}) {
    this.config = {
      fetch: config.fetch ?? ((...args) => globalThis.fetch(...args)),
      defaultTimeoutMs: config.defaultTimeoutMs ?? 12_000,
      defaultRetries: config.defaultRetries ?? 1,
      maxResponseBytes: config.maxResponseBytes ?? 8 * 1024 * 1024,
      retryBaseDelayMs: config.retryBaseDelayMs ?? 400,
      now: config.now ?? (() => Date.now()),
    };
  }

  clearCache() {
    this.cache.clear();
  }

  get cacheSize() {
    return this.cache.size;
  }

  async getJson(url: string, options: RequestOptions = {}): Promise<unknown> {
    const ttl = options.cacheTtlMs ?? 0;
    if (ttl > 0) {
      const hit = this.cache.get(url);
      if (hit && hit.expires > this.config.now()) return hit.value;
    }
    // De-duplicate concurrent identical requests that are not individually cancellable.
    if (!options.signal) {
      const pending = this.inflight.get(url);
      if (pending) return pending;
    }
    const task = this.withRetries(url, options).then((value) => {
      if (ttl > 0) this.cache.set(url, { value, expires: this.config.now() + ttl });
      return value;
    });
    if (!options.signal) {
      this.inflight.set(url, task);
      task.finally(() => this.inflight.delete(url)).catch(() => undefined);
    }
    return task;
  }

  private async withRetries(url: string, options: RequestOptions): Promise<unknown> {
    const retries = options.retries ?? this.config.defaultRetries;
    let attempt = 0;
    for (;;) {
      try {
        return await this.once(url, options);
      } catch (error) {
        const retryable = error instanceof AddonError && error.retryable;
        if (!retryable || attempt >= retries || options.signal?.aborted) throw error;
        attempt++;
        const delay = this.config.retryBaseDelayMs * 2 ** (attempt - 1);
        log.debug(`retry ${attempt}/${retries} after ${delay}ms`, { url, kind: (error as AddonError).kind });
        await sleep(delay, options.signal);
      }
    }
  }

  private async once(url: string, options: RequestOptions): Promise<unknown> {
    if (options.signal?.aborted) throw new AddonError('aborted', 'Request cancelled');
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? this.config.defaultTimeoutMs;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      let res: Response;
      try {
        res = await this.config.fetch(url, {
          signal: controller.signal,
          headers: { accept: 'application/json' },
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'follow',
        });
      } catch {
        if (timedOut) throw new AddonError('timeout', 'Request timed out');
        if (options.signal?.aborted) throw new AddonError('aborted', 'Request cancelled');
        throw new AddonError('network', 'Network error');
      }
      if (!res.ok) throw new AddonError('http', `HTTP ${res.status}`, res.status);

      const declared = Number(res.headers.get('content-length') ?? 0);
      if (declared > this.config.maxResponseBytes) throw new AddonError('too-large', 'Response too large');

      let text: string;
      try {
        text = await res.text();
      } catch {
        if (timedOut) throw new AddonError('timeout', 'Request timed out');
        if (options.signal?.aborted) throw new AddonError('aborted', 'Request cancelled');
        throw new AddonError('network', 'Network error while reading response');
      }
      if (text.length > this.config.maxResponseBytes) throw new AddonError('too-large', 'Response too large');
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new AddonError('parse', 'Response was not valid JSON');
      }
    } catch (error) {
      if (error instanceof AddonError && error.kind !== 'aborted') {
        log.warn(`request failed: ${error.kind}`, { url: redactUrl(url), status: error.status });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new AddonError('aborted', 'Request cancelled'));
      },
      { once: true },
    );
  });
}

export const httpClient = new HttpClient();
