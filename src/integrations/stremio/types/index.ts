/**
 * Typed model of the Stremio Addon Protocol, as documented in
 * https://github.com/Stremio/stremio-addon-sdk/tree/master/docs/api
 *
 * "Raw*" types describe untrusted JSON as an addon may send it. The non-raw types are
 * LUMIO's normalised, validated shapes — the only ones the UI ever sees.
 */

export type ContentType = 'movie' | 'series' | 'channel' | 'tv' | (string & {});
export type ResourceName = 'catalog' | 'meta' | 'stream' | 'subtitles' | 'addon_catalog' | (string & {});

/* ---------------------------------------------------------------- manifest */

export interface ExtraDescriptor {
  name: string;
  isRequired: boolean;
  options: string[];
  optionsLimit: number;
}

export interface CatalogDescriptor {
  type: ContentType;
  id: string;
  name: string;
  extra: ExtraDescriptor[];
}

export interface ResourceDescriptor {
  name: ResourceName;
  /** null = inherit manifest.types */
  types: ContentType[] | null;
  /** null = inherit manifest.idPrefixes */
  idPrefixes: string[] | null;
}

export interface ConfigField {
  key: string;
  type: 'text' | 'number' | 'password' | 'checkbox' | 'select';
  title?: string;
  default?: string;
  options?: string[];
  required: boolean;
}

export interface ManifestBehaviorHints {
  adult: boolean;
  p2p: boolean;
  configurable: boolean;
  configurationRequired: boolean;
}

export interface Manifest {
  id: string;
  version: string;
  name: string;
  description: string;
  resources: ResourceDescriptor[];
  types: ContentType[];
  idPrefixes: string[] | null;
  catalogs: CatalogDescriptor[];
  config: ConfigField[];
  behaviorHints: ManifestBehaviorHints;
  logo?: string;
  background?: string;
  contactEmail?: string;
}

/** An installed addon: where it lives + what it declared. */
export interface AddonDescriptor {
  transportUrl: string;
  manifest: Manifest;
}

/* ---------------------------------------------------------------- meta */

export type PosterShape = 'poster' | 'landscape' | 'square';

export interface MetaLink {
  name: string;
  category: string;
  url?: string;
}

export interface MetaPreview {
  id: string;
  type: ContentType;
  name: string;
  poster?: string;
  posterShape: PosterShape;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  year?: number;
  imdbRating?: number;
  genres: string[];
  runtime?: string;
  /** Which addon produced this item (for attribution and demo labelling). */
  sourceAddonId?: string;
}

export interface Video {
  id: string;
  title: string;
  released?: string;
  thumbnail?: string;
  overview?: string;
  season?: number;
  episode?: number;
  available?: boolean;
}

export interface MetaDetail extends MetaPreview {
  cast: string[];
  directors: string[];
  writers: string[];
  links: MetaLink[];
  videos: Video[];
  language?: string;
  country?: string;
  awards?: string;
  website?: string;
  trailerYtIds: string[];
  defaultVideoId?: string;
  isLive: boolean;
}

/* ---------------------------------------------------------------- streams & subtitles */

export interface RawStream {
  url?: string;
  ytId?: string;
  infoHash?: string;
  fileIdx?: number;
  externalUrl?: string;
  nzbUrl?: string;
  name?: string;
  title?: string;
  description?: string;
  subtitles?: RawSubtitle[];
  sources?: string[];
  behaviorHints?: {
    notWebReady?: boolean;
    bingeGroup?: string;
    countryWhitelist?: string[];
    proxyHeaders?: { request?: Record<string, string>; response?: Record<string, string> };
    videoHash?: string;
    videoSize?: number;
    filename?: string;
  };
}

export interface RawSubtitle {
  id?: string;
  url?: string;
  lang?: string;
}

export interface Subtitle {
  id: string;
  url: string;
  lang: string;
  addonId: string;
  addonName: string;
}

export interface AddonStreams {
  addonId: string;
  addonName: string;
  streams: RawStream[];
  error?: string;
}

/* ---------------------------------------------------------------- catalog requests */

export interface CatalogExtraArgs {
  genre?: string;
  search?: string;
  skip?: number;
  [key: string]: string | number | undefined;
}

export interface CatalogRef {
  /** Stable key: `${addonId}/${type}/${catalogId}` */
  key: string;
  addon: AddonDescriptor;
  catalog: CatalogDescriptor;
}
