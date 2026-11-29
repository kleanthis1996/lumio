import { t } from '../../../i18n';
import { safeImageUrl } from '../../../utils/url';
import type {
  CatalogDescriptor,
  ConfigField,
  ContentType,
  ExtraDescriptor,
  Manifest,
  ResourceDescriptor,
} from '../types';

/**
 * Validates and normalises an untrusted addon manifest.
 * Every string is length-capped and treated as plain text; nothing is ever interpreted
 * as markup or instructions. Unknown fields are ignored.
 */

export interface ManifestValidation {
  ok: boolean;
  manifest?: Manifest;
  errors: string[];
  warnings: string[];
}

export const KNOWN_RESOURCES = ['catalog', 'meta', 'stream', 'subtitles', 'addon_catalog'] as const;
const SUPPORTED_BY_LUMIO = new Set(['catalog', 'meta', 'stream', 'subtitles']);
const MAX_CATALOGS = 100;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  // Strip control characters; keep it as plain text.
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return clean ? clean.slice(0, max) : undefined;
}

function stringList(value: unknown, max = 200, itemMax = 80): string[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .map((v) => text(v, itemMax))
    .filter((v): v is string => !!v)
    .slice(0, max);
}

function normalizeExtra(raw: unknown, warnings: string[], where: string): ExtraDescriptor[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    warnings.push(t('manifest.warn.extraArray', { where }));
    return [];
  }
  const out: ExtraDescriptor[] = [];
  for (const item of raw) {
    const name = isRecord(item) ? text(item.name, 40) : undefined;
    if (!isRecord(item) || !name) continue;
    out.push({
      name,
      isRequired: item.isRequired === true,
      options: stringList(item.options, 300) ?? [],
      optionsLimit: typeof item.optionsLimit === 'number' && item.optionsLimit > 0 ? Math.floor(item.optionsLimit) : 1,
    });
  }
  return out;
}

/** Older manifests used `extraRequired` / `extraSupported` string arrays. */
function legacyExtra(item: Record<string, unknown>): ExtraDescriptor[] {
  const supported = stringList(item.extraSupported) ?? [];
  const required = new Set(stringList(item.extraRequired) ?? []);
  return supported.map((name) => ({ name, isRequired: required.has(name), options: [], optionsLimit: 1 }));
}

function normalizeResources(raw: unknown, errors: string[], warnings: string[]): ResourceDescriptor[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    errors.push(t('manifest.error.noResources'));
    return [];
  }
  const out: ResourceDescriptor[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const name = text(entry, 40);
      if (name) out.push({ name, types: null, idPrefixes: null });
    } else if (isRecord(entry)) {
      const name = text(entry.name, 40);
      if (!name) {
        warnings.push(t('manifest.warn.resourceNoName'));
        continue;
      }
      out.push({ name, types: stringList(entry.types, 50, 40), idPrefixes: stringList(entry.idPrefixes, 50, 60) });
    }
  }
  for (const r of out) {
    if (!SUPPORTED_BY_LUMIO.has(r.name)) warnings.push(t('manifest.warn.unusedResource', { name: r.name }));
  }
  return out;
}

function normalizeCatalogs(raw: unknown, errors: string[], warnings: string[]): CatalogDescriptor[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    errors.push(t('manifest.error.catalogsArray'));
    return [];
  }
  const seen = new Set<string>();
  const out: CatalogDescriptor[] = [];
  for (const item of raw.slice(0, MAX_CATALOGS)) {
    if (!isRecord(item)) continue;
    const type = text(item.type, 40);
    const id = text(item.id, 120);
    if (!type || !id) {
      warnings.push(t('manifest.warn.catalogMissing'));
      continue;
    }
    const key = `${type}/${id}`;
    if (seen.has(key)) {
      warnings.push(t('manifest.warn.duplicateCatalog', { key }));
      continue;
    }
    seen.add(key);
    const extra = item.extra !== undefined ? normalizeExtra(item.extra, warnings, `catalog ${id}`) : legacyExtra(item);
    out.push({ type, id, name: text(item.name, 80) ?? id, extra });
  }
  if (raw.length > MAX_CATALOGS) warnings.push(t('manifest.warn.catalogLimit', { max: MAX_CATALOGS }));
  return out;
}

function normalizeConfig(raw: unknown): ConfigField[] {
  if (!Array.isArray(raw)) return [];
  const types = new Set(['text', 'number', 'password', 'checkbox', 'select']);
  return raw
    .filter(isRecord)
    .map((f) => ({
      key: text(f.key, 60) ?? '',
      type: (types.has(String(f.type)) ? f.type : 'text') as ConfigField['type'],
      title: text(f.title, 120),
      default: text(f.default, 200),
      options: stringList(f.options, 100) ?? undefined,
      required: f.required === true,
    }))
    .filter((f) => f.key);
}

export function validateManifest(raw: unknown): ManifestValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isRecord(raw)) return { ok: false, errors: [t('manifest.error.notObject')], warnings };

  const id = text(raw.id, 120);
  const name = text(raw.name, 80);
  const version = text(raw.version, 40);
  if (!id) errors.push(t('manifest.error.missing', { field: 'id' }));
  if (!name) errors.push(t('manifest.error.missing', { field: 'name' }));
  if (!version) errors.push(t('manifest.error.missing', { field: 'version' }));
  else if (!/^\d+\.\d+\.\d+/.test(version)) warnings.push(t('manifest.warn.version', { version }));

  const description = text(raw.description, 600);
  if (!description) warnings.push(t('manifest.warn.noDescription'));

  const types = stringList(raw.types, 50, 40);
  if (!types || types.length === 0) errors.push(t('manifest.error.missing', { field: 'types' }));

  const resources = normalizeResources(raw.resources, errors, warnings);
  const catalogs = normalizeCatalogs(raw.catalogs, errors, warnings);
  if (raw.catalogs === undefined) warnings.push(t('manifest.warn.noCatalogsField'));

  const hasCatalogResource = resources.some((r) => r.name === 'catalog');
  if (hasCatalogResource && catalogs.length === 0) warnings.push(t('manifest.warn.catalogNoList'));
  if (!hasCatalogResource && catalogs.length > 0) warnings.push(t('manifest.warn.listNoResource'));

  const hints = isRecord(raw.behaviorHints) ? raw.behaviorHints : {};
  const behaviorHints = {
    adult: hints.adult === true,
    p2p: hints.p2p === true,
    configurable: hints.configurable === true,
    configurationRequired: hints.configurationRequired === true,
  };

  if (errors.length > 0) return { ok: false, errors, warnings };

  const manifest: Manifest = {
    id: id!,
    version: version!,
    name: name!,
    description: description ?? '',
    resources,
    types: types as ContentType[],
    idPrefixes: stringList(raw.idPrefixes, 50, 60),
    catalogs,
    config: normalizeConfig(raw.config),
    behaviorHints,
    logo: safeImageUrl(raw.logo),
    background: safeImageUrl(raw.background),
    contactEmail: text(raw.contactEmail, 120),
  };
  return { ok: true, manifest, errors, warnings };
}

/* ---------------------------------------------------------------- capability detection */

export function findResource(manifest: Manifest, name: string): ResourceDescriptor | undefined {
  return manifest.resources.find((r) => r.name === name);
}

/**
 * Does this addon claim to serve `resource` for `type` and `id`?
 * Mirrors the protocol's rules: resource-level types/idPrefixes override manifest-level ones.
 */
export function supportsResource(manifest: Manifest, resource: string, type: string, id?: string): boolean {
  const r = findResource(manifest, resource);
  if (!r) return false;
  const types = r.types ?? manifest.types;
  if (!types.includes(type)) return false;
  const prefixes = r.idPrefixes ?? manifest.idPrefixes;
  if (id && prefixes && prefixes.length > 0) return prefixes.some((p) => id.startsWith(p));
  return true;
}

export function resourceNames(manifest: Manifest): string[] {
  return [...new Set(manifest.resources.map((r) => r.name))];
}
