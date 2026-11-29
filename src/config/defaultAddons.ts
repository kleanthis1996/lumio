import { DEMO_TRANSPORT_URL } from '../integrations/stremio/demo/demoAddon';

/**
 * Content sources installed automatically on first run, so Standard-mode users never have to
 * manage addons. A distribution of LUMIO sets its own list here (HTTPS manifest URLs the
 * distributor is permitted to use). Each entry is still fetched and validated like any addon.
 *
 * This build ships only the clearly-labelled LUMIO demo library.
 */
export const DEFAULT_ADDON_URLS: string[] = [DEMO_TRANSPORT_URL];
