import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { createApp } from "/app/dist/app.js";
import { drivers } from "/app/dist/media-drivers/index.js";
import { InMemoryPlaybackTicketStore } from "/app/dist/services/playback-ticket-store.js";

const hostKey = readFileSync("/public/host.pub", "utf8").trim();
const tickets = new InMemoryPlaybackTicketStore();
const providers = new Map();
const app = createApp({
  environment: "test",
  logger: false,
  playbackTicketStore: tickets,
  bundledMediaServices: drivers.map((factory) => (deps) => {
    const service = factory(deps);
    providers.set(service.provider.descriptor().id, service.provider);
    return service;
  }),
});
const act = async (method, url, payload, status = 200) => {
  const response = await app.inject({ method, url, payload });
  assert.equal(response.statusCode, status, url + " " + response.body);
  assert.ok(!response.body.includes(process.env.TEST_PASSWORD));
  return response.json();
};
const settings = {
  host: "storage",
  path: "/library",
  username: "viewer",
  password: process.env.TEST_PASSWORD,
};
const context = {
  profileId: "default",
  requestId: "smoke",
  locale: "en",
  secretRef: null,
  deadlineAt: new Date(Date.now() + 90000).toISOString(),
};
const cases = {
  ftp: { port: 21, allowInsecure: true },
  ftps: { port: 21 },
  sftp: { port: 22, hostKey },
  nas: { port: 445, share: "films" },
};
const failed = [];
try {
  for (const [id, extra] of Object.entries(cases)) {
    try {
      console.log("Checking", id);
      const endpoint = "/api/v1/integrations/" + id;
      const { bundled } = await act("GET", "/api/v1/plugins");
      const service = bundled.find((entry) => entry.id === id);
      assert.equal(service.installed, false);
      const action = (action) =>
        act("POST", "/api/v1/plugins/actions", {
          action,
          id,
          version: service.version,
        });
      await action("install-bundled");
      const input = { ...settings, ...extra };
      if (id === "sftp") {
        const other =
          hostKey.slice(0, -8) +
          (hostKey.at(-8) === "X" ? "Y" : "X") +
          hostKey.slice(-7);
        await act(
          "POST",
          endpoint + "/connect",
          { ...input, hostKey: other },
          502,
        );
      }
      if (id === "ftps") {
        const { address } = await lookup(settings.host, { family: 4 });
        await act(
          "POST",
          endpoint + "/connect",
          { ...input, host: address },
          502,
        );
      }
      const connected = await act("POST", endpoint + "/connect", input);
      assert.equal(connected.fileCount, 1);
      const again = await act("POST", endpoint + "/recheck", {
        profileId: "default",
      });
      assert.equal(again.fileCount, 1);
      const provider = providers.get(id);
      const [film] = await provider.searchText(
        { query: "Test Film", offset: 0, limit: 10 },
        context,
      );
      assert.equal(film.releaseName, "Test Film 2026.mp4");
      const grant = await provider.createPlayback(
        {
          profileId: "default",
          titleId: "sai:preview:lake-house",
          variant: { ...film.ref, variantId: film.ref.candidateId },
          startPositionSeconds: 0,
        },
        context,
      );
      const internal = tickets.get(grant.grantId).directUrl;
      const sample = await fetch(internal, { headers: { range: "bytes=4-7" } });
      assert.equal(sample.status, 206);
      assert.equal(await sample.text(), "ftyp");
      const info = await act("GET", grant.url + "/manifest");
      assert.equal(info.videoCodec, "h264");
      assert.ok(info.durationSeconds >= 2);
      const played = await app.inject({
        url: grant.url + "/media?start=1&refresh=1",
      });
      assert.equal(played.statusCode, 200);
      assert.ok(played.rawPayload.length > 512, "No video data from FFmpeg");
      assert.ok(
        played.rawPayload.subarray(0, 32).includes("ftyp"),
        "Missing MP4 header",
      );
      await act("DELETE", endpoint);
      assert.equal(tickets.get(grant.grantId), null);
      assert.equal((await fetch(internal)).status, 404);
      await action("uninstall-bundled");
      console.log(
        id,
        "passed install, connect, recheck, search, byte range, FFprobe, seek, FFmpeg playback, disconnect and uninstall.",
      );
    } catch (error) {
      failed.push(id);
      console.error(id, error.message);
    }
  }
} finally {
  await app.close();
}
assert.deepEqual(failed, []);
