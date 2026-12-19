// Run in a disposable server image with a reviewed marketplace checkout at
// /catalog and an empty /tmp. Only --live needs network access.
// Pass --media with the trusted media-drivers image mounted read-only.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { collect, payload, signedCatalog } from "/catalog/scripts/catalog.js";
import { createApp } from "/app/dist/app.js";
import { pluginTransport } from "/app/dist/plugins/transport.js";
import { InMemoryPlaybackTicketStore } from "/app/dist/services/playback-ticket-store.js";
import { openStreamerDatabase } from "@streamer-ai/database";

const live = process.argv.includes("--live");
const catalog = collect();
const media = process.argv.includes("--media")
  ? catalog.assets.filter((item) => item.entry.manifest.category === "media")
  : [];
if (process.argv.includes("--media"))
  assert.deepEqual(media.map(({ entry }) => entry.manifest.id).sort(), [
    "hellspy",
    "webshare",
  ]);
const mediaIds = media.map(({ entry }) => ({
  id: entry.manifest.id,
  version: entry.manifest.version,
  sha256: entry.artifact.sha256,
}));
const sample = catalog.assets.find(
  (item) => item.entry.manifest.id === "caption-check",
);
assert.ok(sample);
const { manifest, artifact } = sample.entry;
function fixture() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const officialKey = publicKey
    .export({ format: "der", type: "spki" })
    .toString("base64");
  const envelope = signedCatalog(
    payload(catalog),
    privateKey.export({ type: "pkcs8", format: "pem" }),
    officialKey,
  );
  return { officialKey, envelope };
}
const source = live
  ? { officialKey: process.env.STREAMERAI_MARKETPLACE_PUBLIC_KEY }
  : fixture();
assert.ok(source.officialKey, "Provide the reviewed public key for --live.");
const filename = "/tmp/marketplace-smoke.sqlite";
const base = "/api/v1/plugins";
// Exercise caption playback in the standalone server image too. A synthetic
// grant must belong to a registered provider even if the media engine is fake.
const video = {
  id: "smoke-video",
  family: "media",
  displayName: "Test video",
  connectorVersion: "1.0.0",
  capabilities: ["direct-play"],
  supportedLocales: ["en"],
  setupMode: "none",
  credentialFields: [],
  canAutoDetect: false,
  supportsRecheck: false,
  supportsDisconnect: false,
  documentationUrl: null,
  privacySummary: "Static fixture with no network requests.",
};
const identity = {
  id: manifest.id,
  version: manifest.version,
  sha256: artifact.sha256,
};
let offline = false;
let requests = 0;
const plugins = {
  officialKey: source.officialKey,
  transport: async (url, options) => {
    requests++;
    assert.equal(offline, false);
    if (options.purpose === "catalog")
      return live
        ? pluginTransport(url, options)
        : Buffer.from(JSON.stringify(source.envelope));
    assert.equal(options.purpose, "package");
    const asset = [sample, ...media].find(
      (item) => item.entry.artifact.url === url,
    );
    assert.ok(asset);
    return live ? pluginTransport(url, options) : asset.bytes;
  },
};
async function check(run) {
  const database = openStreamerDatabase({ filename });
  const tickets = new InMemoryPlaybackTicketStore();
  const app = createApp({
    environment: "test",
    logger: false,
    database,
    plugins,
    mediaProviders: [{ descriptor: () => video }],
    playbackTicketStore: tickets,
    playbackMediaEngine: {
      probe: async () => ({
        durationSeconds: 6,
        videoCodec: "h264",
        videoPixelFormat: "yuv420p",
        audioTracks: [],
        subtitleTracks: [],
      }),
    },
  });
  const action = async (body) => {
    const response = await app.inject({
      url: base + "/actions",
      method: "POST",
      payload: body,
    });
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  };
  try {
    await run({ app, database, tickets, action });
  } finally {
    await app.close();
    database.close();
  }
}

async function checkMedia(app, installed) {
  const response = await app.inject({ url: "/api/v1/integrations" });
  assert.equal(response.statusCode, 200, response.body);
  for (const { id } of mediaIds) {
    const item = response.json().items.find((service) => service.id === id);
    if (installed) {
      assert.equal(item?.managed, true);
      assert.equal(item.configured, false);
    } else assert.equal(item, undefined);
  }
}

await check(async ({ app, action }) => {
  await checkMedia(app, false);
  const refreshed = await action({ action: "refresh" });
  assert.ok(
    refreshed.available.some(
      (offer) => offer.artifact.sha256 === artifact.sha256,
    ),
  );
  const result = await action({
    action: "install",
    repo: "official",
    ...identity,
  });
  assert.equal(result.installed[0].enabled, true);
  for (const item of mediaIds) {
    const next = await action({ action: "install", repo: "official", ...item });
    const active = next.installed.find(
      (service) => service.manifest.id === item.id,
    );
    assert.equal(active?.enabled, true);
    assert.equal(active.connected, false);
  }
  await checkMedia(app, true);
});

offline = true;
await check(async ({ app, database, tickets, action }) => {
  const state = (await app.inject({ url: base })).json();
  assert.equal(state.installed.length, 1 + media.length);
  assert.ok(state.installed.some((item) => item.manifest.id === identity.id));
  await checkMedia(app, true);
  const {
    createdAt: _created,
    updatedAt: _updated,
    ...title
  } = database.titles.get("sai:preview:lake-house");
  const track = JSON.parse(sample.bytes).adapter.tracks.find(
    (item) => item.language === "en",
  );
  database.titles.upsert({ ...title, title: track.title, year: track.year });
  const grant = tickets.issue({
    grantId: "offline-demo",
    profileId: "default",
    providerId: media.length ? "webshare" : video.id,
    titleId: title.id,
    variantId: "v1",
    directUrl: "https://media.example.org/fixture",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  const result = await app.inject({ url: grant + "/manifest" });
  assert.equal(result.statusCode, 200, result.body);
  const [external] = result.json().externalSubtitleTracks;
  assert.equal(external.language, "en");
  const window = await app.inject({
    url: grant + "/subtitles/external/" + external.fileId + "/window?startMs=0",
  });
  assert.equal(window.statusCode, 200, window.body);
  assert.deepEqual(
    window.json().cues.map((cue) => cue.text),
    ["Red", "Green", "Blue"],
  );
  for (const item of mediaIds) await action({ action: "disable", ...item });
  await checkMedia(app, false);
  for (const item of mediaIds) await action({ action: "uninstall", ...item });
  assert.deepEqual(
    (await action({ action: "uninstall", ...identity })).installed,
    [],
  );
});
assert.equal(requests, 2 + media.length);
console.log(
  "Passed signed catalog, install, offline restart, playback captions and uninstall:",
  [manifest.id, ...mediaIds.map(({ id }) => id)].join(", "),
);
