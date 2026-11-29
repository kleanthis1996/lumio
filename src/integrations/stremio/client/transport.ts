import { t } from '../../../i18n';
import { addonBaseUrl } from '../../../utils/url';
import type { CatalogExtraArgs } from '../types';
import { AddonError } from './errors';
import { httpClient, type HttpClient, type RequestOptions } from './http';

/**
 * A transport fetches protocol resources for one addon. HTTP is the standard transport;
 * the demo transport answers the same protocol from in-memory fixtures so demo mode
 * exercises exactly the same integration pipeline as real addons.
 */
export interface AddonTransport {
  manifest(options?: RequestOptions): Promise<unknown>;
  resource(resource: string, type: string, id: string, extra?: CatalogExtraArgs, options?: RequestOptions): Promise<unknown>;
}

export function encodeExtra(extra: CatalogExtraArgs | undefined): string {
  if (!extra) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined || value === '' || (key === 'skip' && Number(value) === 0)) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.join('&');
}

/** `/{resource}/{type}/{id}[/{extra}].json` as defined by the addon protocol. */
export function buildResourcePath(resource: string, type: string, id: string, extra?: CatalogExtraArgs): string {
  const extraPart = encodeExtra(extra);
  const base = `/${encodeURIComponent(resource)}/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
  return `${base}${extraPart ? `/${extraPart}` : ''}.json`;
}

export class HttpTransport implements AddonTransport {
  constructor(
    private readonly transportUrl: string,
    private readonly client: HttpClient = httpClient,
  ) {}

  manifest(options?: RequestOptions) {
    return this.client.getJson(this.transportUrl, { timeoutMs: 10_000, ...options });
  }

  resource(resource: string, type: string, id: string, extra?: CatalogExtraArgs, options?: RequestOptions) {
    const url = addonBaseUrl(this.transportUrl) + buildResourcePath(resource, type, id, extra);
    return this.client.getJson(url, options);
  }
}

export const DEMO_SCHEME = 'lumio-demo://';

type TransportFactory = (transportUrl: string) => AddonTransport;
const builtIn = new Map<string, TransportFactory>();

/** Register an in-process transport for a custom scheme (used by demo fixtures and tests). */
export function registerBuiltInTransport(scheme: string, factory: TransportFactory) {
  builtIn.set(scheme, factory);
}

export function resolveTransport(transportUrl: string, client: HttpClient = httpClient): AddonTransport {
  for (const [scheme, factory] of builtIn) {
    if (transportUrl.startsWith(scheme)) return factory(transportUrl);
  }
  if (/^https?:\/\//i.test(transportUrl)) return new HttpTransport(transportUrl, client);
  throw new AddonError('unsupported', t('error.addon.transport'));
}
