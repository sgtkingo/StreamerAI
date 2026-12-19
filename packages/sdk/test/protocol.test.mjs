import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import {
  MAX_PACKAGE_BYTES,
  MAX_CATALOG_BYTES,
  assertPublicUrl,
  isRevoked,
  parseManifest,
  parsePackage,
  parseCatalogEntry,
  parseCatalog,
  validatePublicKey,
  verifyCatalog,
} from "@streamer-ai/sdk";

const manifest = {
  schemaVersion: 1,
  sdkVersion: 1,
  id: "river-captions",
  version: "0.1.2",
  category: "subtitle",
  permissions: { origins: [] },
  name: "Říční titulky",
  author: "River",
  description: "Captions in Czech.",
};
const track = {
  title: "River",
  year: 2020,
  season: null,
  episode: null,
  language: "cs",
  releaseName: "River.2020",
  format: "srt",
  content: "1\n00:00:00,000 --> 00:00:02,000\nŘeka.\n",
};
const adapter = { type: "subtitle-pack", tracks: [track] };
const entry = {
  manifest,
  publisher: "community",
  artifact: {
    url: "https://github.com/owner/project/releases/download/v1/river-captions.streamer.json",
    sha256: "a".repeat(64),
    bytes: 432,
  },
};
const catalog = {
  schemaVersion: 1,
  revision: 1,
  expiresAt: "2026-03-01T00:00:00.000Z",
  plugins: [entry],
  revoked: [{ id: manifest.id, version: "0.1.0" }],
};

test("a package may only describe supported service metadata, never code or publisher status", () => {
  assert.deepEqual(parseManifest(manifest), manifest);
  for (const change of [
    { unknown: true },
    { publisher: "official" },
    { runtime: "node" },
    { author: "" },
    { name: " a " },
    { name: "name\u202e" },
    { description: "\n" },
    { id: "../path" },
    { id: "MixedCase" },
    { id: "1" },
    { version: "1.2" },
    { version: "1.0.0-beta" },
    { version: "00.1.2" },
    { version: "1.2.-1" },
    { sdkVersion: 2 },
    { schemaVersion: 0 },
    { category: "agent" },
    { permissions: { origins: [], files: true } },
    { category: "metadata" },
    { permissions: { origins: ["https://service.example/path"] } },
  ])
    assert.throws(() => parseManifest({ ...manifest, ...change }));
  assert.throws(() => parsePackage({ manifest, adapter, entry: "index.js" }));
  assert.throws(() => parsePackage({ manifest, adapter: { type: "js" } }));
});

test("offline packs validate tracks, limits and paired episode identity", () => {
  const valid = { manifest, adapter };
  assert.deepEqual(parsePackage(valid), valid);
  const parseTracks = (tracks) =>
    parsePackage({ manifest, adapter: { ...adapter, tracks } });
  parseTracks([
    { ...track, season: 0, episode: 1, year: null, language: "en-US" },
  ]);
  for (const change of [
    { language: "x" },
    { language: "" },
    { year: 2021.1 },
    { season: 1 },
    { episode: 1 },
    { season: 1, episode: 0 },
    { title: "" },
    { format: "js" },
    { content: " " },
    { content: "\0" },
    { content: "ě".repeat(MAX_PACKAGE_BYTES / 2) },
    { unknown: true },
  ])
    assert.throws(() => parseTracks([{ ...track, ...change }]));
  assert.throws(() => parseTracks([]));
  assert.throws(() => parseTracks(Array(501).fill(track)));
  assert.throws(() =>
    parsePackage({
      manifest: {
        ...manifest,
        permissions: { origins: ["https://service.example"] },
      },
      adapter,
    }),
  );
});

test("a remote adapter declares exactly its endpoint origin", () => {
  const remote = { type: "http-json", endpoint: "https://service.example/v1" };
  for (const category of ["metadata", "media", "subtitle"]) {
    const pkg = {
      manifest: {
        ...manifest,
        category,
        permissions: { origins: ["https://service.example"] },
      },
      adapter: remote,
    };
    assert.deepEqual(parsePackage(pkg), pkg);
    for (const origins of [
      [],
      ["https://other.example"],
      ["https://service.example/"],
      ["https://service.example", "https://other.example"],
    ]) {
      assert.throws(() =>
        parsePackage({
          ...pkg,
          manifest: { ...pkg.manifest, permissions: { origins } },
        }),
      );
    }
    assert.throws(() =>
      parsePackage({ ...pkg, adapter: { ...remote, headers: {} } }),
    );
  }
});

test("remote addresses require credential-free HTTPS on public DNS names", () => {
  assert.equal(
    assertPublicUrl("https://service.example:443/api").origin,
    "https://service.example",
  );
  for (const input of [
    "https://local",
    "https://service.local",
    "https://service.localhost",
    "https://service.home.arpa",
    "https://127.1",
    "https://2130706433/",
    "https://10.2.3.4",
    "https://[::1]",
    "https://owner:password@service.example/",
    "https://service.example:8443",
    "https://service.example/?key=s",
    "https://service.example/#fragment",
    "file:///tmp",
    "http://service.example/",
    "https://bad-.name",
    "https://service.example./",
    "https://service.example\\other",
    "https://service.example\n",
  ])
    assert.throws(() => assertPublicUrl(input));
});

test("catalog validates identity, hashes, byte counts, revocations and dates", () => {
  assert.deepEqual(parseCatalog(catalog), catalog);
  assert.ok(isRevoked(catalog, manifest.id, "0.1.0"));
  assert.ok(!isRevoked(catalog, manifest.id, manifest.version));
  assert.ok(!isRevoked(catalog, "other", "0.1.0"));
  parseCatalog({ ...catalog, plugins: [], expiresAt: "2026-03-01T00:00:00Z" });
  for (const change of [
    { revision: 0 },
    { revision: 1.5 },
    { schemaVersion: 2 },
    { expiresAt: "2026-02-29T00:00:00Z" },
    { expiresAt: "2026-03-01" },
    { expiresAt: 0 },
    { plugins: [entry, entry] },
    { revoked: [...catalog.revoked, ...catalog.revoked] },
    { revoked: [{ id: "bad" }] },
    { plugins: [{ ...entry, publisher: "custom" }] },
  ])
    assert.throws(() => parseCatalog({ ...catalog, ...change }));
  for (const change of [
    { url: "https://127.0.0.1" },
    { sha256: "abc" },
    { bytes: 0 },
    { bytes: MAX_PACKAGE_BYTES + 1 },
    { extra: true },
  ])
    assert.throws(() =>
      parseCatalogEntry({
        ...entry,
        artifact: { ...entry.artifact, ...change },
      }),
    );
});

function keyPair(type = "ed25519") {
  const { publicKey, privateKey } = generateKeyPairSync(type);
  return {
    key: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKey,
  };
}

test("catalog verification covers exact UTF-8 bytes, expiry, trust key and schema", () => {
  const { key, privateKey } = keyPair();
  assert.equal(validatePublicKey(key), key);
  for (const invalid of ["", "QQ==", key + "\n", keyPair("x25519").key])
    assert.throws(() => validatePublicKey(invalid));
  const encode = (bytes) => ({
    payload: bytes.toString("base64"),
    signature: sign(null, bytes, privateKey).toString("base64"),
  });
  const envelope = encode(Buffer.from(JSON.stringify(catalog, null, 2)));
  const expires = Date.parse(catalog.expiresAt);
  assert.deepEqual(verifyCatalog(envelope, key, expires - 1), catalog);
  assert.throws(() => verifyCatalog(envelope, key, expires));
  assert.throws(() => verifyCatalog(envelope, keyPair().key, 0));
  for (const invalid of [
    { ...envelope, publicKey: key },
    { ...envelope, payload: envelope.payload + "\n" },
    { ...envelope, signature: envelope.signature.slice(0, -1) },
    {
      ...envelope,
      payload: Buffer.from(JSON.stringify(catalog)).toString("base64"),
    },
    encode(Buffer.from(JSON.stringify({ ...catalog, revision: 0 }))),
    encode(Buffer.from([0xff])),
    encode(Buffer.alloc(MAX_CATALOG_BYTES + 1)),
  ])
    assert.throws(() => verifyCatalog(invalid, key, 0));
});
