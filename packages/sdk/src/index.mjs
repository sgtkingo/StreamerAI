import { Buffer } from "node:buffer";
import { createPublicKey, verify } from "node:crypto";
import { isIP } from "node:net";
import { URL } from "node:url";
import { TextDecoder } from "node:util";

export const MAX_PACKAGE_BYTES = 1024 * 1024;
export const MAX_CATALOG_BYTES = 1024 * 1024;

function check(condition, field) {
  if (!condition) throw new TypeError("Invalid " + field + ".");
}

function fields(value, name, keys) {
  check(
    value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key)),
    name + " fields (expected " + keys.join(", ") + ")",
  );
}

function text(value, field, max) {
  check(
    typeof value === "string" &&
      value.length > 0 &&
      value.length <= max &&
      value.trim() === value &&
      value.isWellFormed() &&
      !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value),
    field,
  );
}

function identity({ id, version }) {
  check(
    typeof id === "string" && /^[a-z][a-z0-9-]{0,79}$/.test(id),
    "service ID",
  );
  check(
    typeof version === "string" &&
      /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version),
    "service version (expected X.Y.Z)",
  );
}

/** A DNS name is insufficient to identify a public destination. Pin verified IPs when fetching. */
export function assertPublicUrl(value) {
  text(value, "HTTPS URL", 2048);
  check(
    /^https:\/\/[a-z0-9.-]+(?::443)?(?:\/[^\s?#\\]*)?$/i.test(value),
    "HTTPS URL",
  );
  const url = new URL(value);
  const host = url.hostname;
  check(
    host.length <= 253 &&
      !isIP(host) &&
      host.includes(".") &&
      !/(?:^|\.)(?:localhost|local|internal|lan|home\.arpa|onion)$/i.test(
        host,
      ) &&
      host
        .split(".")
        .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)),
    "public DNS name",
  );
  return url;
}

export function parseManifest(value) {
  fields(value, "manifest", [
    "schemaVersion",
    "id",
    "name",
    "version",
    "author",
    "description",
    "category",
    "sdkVersion",
    "permissions",
  ]);
  check(
    value.schemaVersion === 1 && value.sdkVersion === 1,
    "manifest or SDK version",
  );
  identity(value);
  text(value.name, "service name", 120);
  text(value.author, "author", 120);
  text(value.description, "description", 500);
  check(
    ["subtitle", "metadata", "media"].includes(value.category),
    "service category",
  );
  fields(value.permissions, "permissions", ["origins"]);
  const { origins } = value.permissions;
  check(Array.isArray(origins) && origins.length <= 1, "origin count");
  if (origins.length === 1) {
    check(
      assertPublicUrl(origins[0]).origin === origins[0],
      "permission origin (expected canonical HTTPS origin without path)",
    );
  } else {
    check(value.category === "subtitle", "missing endpoint permission");
  }
  return value;
}

function checkTrack(track) {
  fields(track, "subtitle track", [
    "title",
    "year",
    "season",
    "episode",
    "language",
    "releaseName",
    "format",
    "content",
  ]);
  text(track.title, "subtitle title", 240);
  text(track.releaseName, "subtitle release name", 500);
  check(
    track.year === null ||
      (Number.isInteger(track.year) &&
        track.year >= 1870 &&
        track.year <= 2200),
    "subtitle year",
  );
  check(
    (track.season === null && track.episode === null) ||
      (Number.isSafeInteger(track.season) &&
        track.season >= 0 &&
        Number.isSafeInteger(track.episode) &&
        track.episode > 0),
    "subtitle season or episode",
  );
  text(track.language, "subtitle language", 16);
  check(
    /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(track.language),
    "subtitle language",
  );
  check(track.format === "srt" || track.format === "vtt", "subtitle format");
  check(
    typeof track.content === "string" &&
      track.content.trim().length > 0 &&
      track.content.isWellFormed() &&
      !track.content.includes("\0"),
    "subtitle content",
  );
}

// Media packages select a host implementation. They cannot supply URLs or code.
const mediaServices = new Map([
  [
    "webshare",
    {
      name: "Webshare",
      origin: "https://webshare.cz",
      protocol: "webshare-v1",
      downloads: true,
      siblingSubtitles: true,
    },
  ],
  [
    "hellspy",
    {
      name: "Hellspy",
      origin: "https://api.hellspy.to",
      protocol: "hellspy-v1",
      downloads: false,
      siblingSubtitles: false,
    },
  ],
]);

function checkMediaService(manifest, adapter) {
  const service = mediaServices.get(manifest.id);
  check(
    service &&
      manifest.category === "media" &&
      manifest.name === service.name &&
      manifest.permissions.origins[0] === service.origin,
    "media service identity or permission",
  );
  fields(adapter, "media adapter", [
    "type",
    "protocol",
    "searchLimit",
    "downloads",
    "siblingSubtitles",
  ]);
  check(
    adapter.type === "media-service" &&
      adapter.protocol === service.protocol &&
      adapter.downloads === service.downloads &&
      adapter.siblingSubtitles === service.siblingSubtitles,
    "media protocol or capabilities",
  );
  check(
    Number.isInteger(adapter.searchLimit) &&
      adapter.searchLimit >= 1 &&
      adapter.searchLimit <= 100,
    "media search limit",
  );
}

export function parsePackage(value) {
  fields(value, "service package", ["manifest", "adapter"]);
  const manifest = parseManifest(value.manifest);
  const { permissions, category } = manifest;
  const { adapter } = value;
  if (category === "media" || mediaServices.has(manifest.id)) {
    checkMediaService(manifest, adapter);
  } else if (adapter?.type === "http-json") {
    fields(adapter, "HTTP adapter", ["type", "endpoint"]);
    check(
      assertPublicUrl(adapter.endpoint).origin === permissions.origins[0],
      "endpoint permission",
    );
  } else {
    check(
      adapter?.type === "subtitle-pack" &&
        category === "subtitle" &&
        !permissions.origins.length,
      "offline subtitle adapter or permissions",
    );
    fields(adapter, "subtitle pack", ["type", "tracks"]);
    check(
      Array.isArray(adapter.tracks) &&
        adapter.tracks.length > 0 &&
        adapter.tracks.length <= 500,
      "subtitle track count",
    );
    for (const track of adapter.tracks) checkTrack(track);
  }
  check(
    Buffer.byteLength(JSON.stringify(value)) <= MAX_PACKAGE_BYTES,
    "service package size",
  );
  return value;
}

export function parseCatalogEntry(value) {
  fields(value, "catalog entry", ["manifest", "publisher", "artifact"]);
  parseManifest(value.manifest);
  check(["community", "official"].includes(value.publisher), "publisher");
  fields(value.artifact, "artifact", ["url", "sha256", "bytes"]);
  const { url, sha256, bytes } = value.artifact;
  assertPublicUrl(url);
  check(
    typeof sha256 === "string" && /^[a-f0-9]{64}$/.test(sha256),
    "artifact SHA-256",
  );
  check(
    Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_PACKAGE_BYTES,
    "artifact size",
  );
  return value;
}

export function parseCatalog(value) {
  fields(value, "catalog", [
    "schemaVersion",
    "revision",
    "expiresAt",
    "plugins",
    "revoked",
  ]);
  check(
    value.schemaVersion === 1 &&
      Number.isSafeInteger(value.revision) &&
      value.revision >= 1,
    "catalog revision or schema",
  );
  const { expiresAt, plugins, revoked } = value;
  check(
    typeof expiresAt === "string" &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(expiresAt) &&
      Number.isFinite(Date.parse(expiresAt)) &&
      new Date(expiresAt).toISOString() ===
        expiresAt.replace(/(:\d\d)Z$/, "$1.000Z"),
    "catalog expiration",
  );
  check(Array.isArray(plugins) && Array.isArray(revoked), "catalog lists");
  const ids = new Set();
  for (const item of plugins) {
    const { manifest } = parseCatalogEntry(item);
    check(!ids.has(manifest.id), "duplicate service");
    ids.add(manifest.id);
  }
  const versions = new Set();
  for (const item of revoked) {
    fields(item, "revocation", ["id", "version"]);
    identity(item);
    const key = item.id + "@" + item.version;
    check(!versions.has(key), "duplicate revocation");
    versions.add(key);
  }
  check(
    Buffer.byteLength(JSON.stringify(value)) <= MAX_CATALOG_BYTES,
    "catalog size",
  );
  return value;
}

export function isRevoked(catalog, id, version) {
  return catalog.revoked.some(
    (item) => item.id === id && item.version === version,
  );
}

function decode(value, limit, field) {
  check(
    typeof value === "string" &&
      value.length > 0 &&
      value.length <= 4 * Math.ceil(limit / 3),
    field,
  );
  const bytes = Buffer.from(value, "base64");
  check(bytes.length <= limit && bytes.toString("base64") === value, field);
  return bytes;
}

function catalogKey(publicKey) {
  const der = decode(publicKey, 44, "catalog public key");
  let key;
  try {
    key = createPublicKey({ type: "spki", format: "der", key: der });
  } catch {
    throw new TypeError("Invalid catalog public key.");
  }
  check(
    key.asymmetricKeyType === "ed25519" &&
      key.export({ type: "spki", format: "der" }).equals(der),
    "Ed25519 catalog public key",
  );
  return key;
}

export function validatePublicKey(value) {
  catalogKey(value);
  return value;
}

export function verifyCatalog(envelope, publicKey, now = Date.now()) {
  fields(envelope, "signed envelope", ["payload", "signature"]);
  const bytes = decode(envelope.payload, MAX_CATALOG_BYTES, "catalog payload");
  const signature = decode(envelope.signature, 64, "catalog signature");
  const key = catalogKey(publicKey);
  check(
    signature.length === 64 && verify(null, bytes, key, signature),
    "catalog signature",
  );
  const catalog = parseCatalog(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
  );
  check(
    Number.isFinite(now) && now < Date.parse(catalog.expiresAt),
    "expired catalog or clock",
  );
  return catalog;
}
