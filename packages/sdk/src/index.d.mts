/** Stable v1 wire protocol for declarative service packages. */
export interface PluginManifest {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: "subtitle" | "metadata" | "media";
  sdkVersion: 1;
  permissions: { origins: string[] };
}

export interface SubtitleTrack {
  title: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  language: string;
  releaseName: string;
  format: "srt" | "vtt";
  content: string;
}

export interface HttpAdapter {
  type: "http-json";
  endpoint: string;
}

export interface SubtitlePack {
  type: "subtitle-pack";
  tracks: SubtitleTrack[];
}

export type MediaServiceAdapter = {
  type: "media-service";
  /** Integer from 1 to 100. The host can impose a smaller upstream limit. */
  searchLimit: number;
} & (
  | {
      protocol: "webshare-v1";
      downloads: true;
      siblingSubtitles: true;
    }
  | {
      protocol: "hellspy-v1";
      downloads: false;
      siblingSubtitles: false;
    }
);

export interface PluginPackage {
  manifest: PluginManifest;
  adapter: HttpAdapter | SubtitlePack | MediaServiceAdapter;
}

export interface CatalogEntry {
  manifest: PluginManifest;
  publisher: "official" | "community";
  artifact: { url: string; sha256: string; bytes: number };
}

export interface PluginCatalog {
  schemaVersion: 1;
  revision: number;
  expiresAt: string;
  plugins: CatalogEntry[];
  revoked: { id: string; version: string }[];
}

export interface CatalogEnvelope {
  payload: string;
  signature: string;
}

export const MAX_PACKAGE_BYTES: number;
export const MAX_CATALOG_BYTES: number;

/** Checks HTTPS URL syntax. Resolve, validate and pin public addresses in the network layer. */
export function assertPublicUrl(value: string): URL;
/** Accept a canonical base64-encoded Ed25519 SPKI public key. */
export function validatePublicKey(value: string): string;
export function parseManifest(value: unknown): PluginManifest;
export function parsePackage(value: unknown): PluginPackage;
export function parseCatalogEntry(value: unknown): CatalogEntry;
/** Structural check only. Use verifyCatalog for signed updates. */
export function parseCatalog(value: unknown): PluginCatalog;
/** Verify signature and expiration. The host tracks revisions and enforces revocations. */
export function verifyCatalog(
  envelope: unknown,
  publicKey: string,
  now?: number,
): PluginCatalog;
export function isRevoked(
  catalog: PluginCatalog,
  id: string,
  version: string,
): boolean;
