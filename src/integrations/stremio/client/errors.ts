import { t } from '../../../i18n';
export type AddonErrorKind =
  | 'invalid-url'
  | 'timeout'
  | 'network'
  | 'http'
  | 'parse'
  | 'too-large'
  | 'invalid-response'
  | 'unsupported'
  | 'aborted';

/** A sanitised error safe to show to users and write to logs (never contains URLs). */
export class AddonError extends Error {
  readonly kind: AddonErrorKind;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(kind: AddonErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'AddonError';
    this.kind = kind;
    this.status = status;
    this.retryable = kind === 'timeout' || kind === 'network' || (kind === 'http' && (status ?? 0) >= 500) || status === 429;
  }
}

/** Technical-but-readable message (Advanced mode, addon screens). Localised. */
export function userMessage(error: unknown): string {
  if (error instanceof AddonError) {
    switch (error.kind) {
      case 'timeout':
        return t('error.addon.timeout');
      case 'network':
        return t('error.addon.network');
      case 'http':
        return error.status === 404 ? t('error.addon.notFound') : t('error.addon.http', { status: error.status ?? 0 });
      case 'parse':
      case 'invalid-response':
        return t('error.addon.invalid');
      case 'too-large':
        return t('error.addon.tooLarge');
      case 'invalid-url':
      case 'unsupported':
        return error.message;
      case 'aborted':
        return t('error.addon.cancelled');
    }
  }
  return t('error.generic');
}

/** Plain-language message for Standard mode: never technical. */
export function friendlyMessage(error: unknown): string {
  if (error instanceof AddonError && (error.kind === 'network' || error.kind === 'timeout')) return t('error.friendly.connection');
  return t('error.friendly.generic');
}

export function isAbort(error: unknown): boolean {
  return (error instanceof AddonError && error.kind === 'aborted') || (error instanceof DOMException && error.name === 'AbortError');
}
