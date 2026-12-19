// Run in a disposable server image with a reviewed marketplace checkout at
// /catalog and an empty /tmp. Only --live needs network access.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { collect, payload, signedCatalog } from "/catalog/scripts/catalog.js";
import { createApp } from "/app/dist/app.js";
import { pluginTransport } from "/app/dist/plugins/transport.js";
import { InMemoryPlaybackTicketStore } from "/app/dist/services/playback-ticket-store.js";
import { openStreamerDatabase } from "@streamer-ai/database";

const live = process.argv.includes("--live");
const catalog = collect();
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
    assert.equal(url, artifact.url);
    return live ? pluginTransport(url, options) : sample.bytes;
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

await check(async ({ action }) => {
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
});

offline = true;
await check(async ({ app, database, tickets, action }) => {
  const state = (await app.inject({ url: base })).json();
  assert.equal(state.installed[0].manifest.id, identity.id);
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
    providerId: "webshare",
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
  assert.deepEqual(
    (await action({ action: "uninstall", ...identity })).installed,
    [],
  );
});
assert.equal(requests, 2);
console.log(
  "Passed signed catalog, package install, offline restart, playback captions and uninstall.",
);
