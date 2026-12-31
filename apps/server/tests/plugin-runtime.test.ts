import { it, expect, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { createPluginAdapter } from "../src/plugins/adapters.js";
import { readRuntimeConfig } from "../src/runtime-config.js";
import { InMemoryPlaybackTicketStore } from "../src/services/playback-ticket-store.js";
import { pluginFixture } from "./plugin-fixture.js";

const url = "/api/v1/plugins";
const actions = url + "/actions";
it("installs a verified pack, discovers and parses its subtitles, then disables it across playback grants", async () => {
  const { pkg, install, transport, officialKey, now } = pluginFixture();
  if (pkg.adapter.type !== "subtitle-pack") throw Error();
  Object.assign(pkg.adapter.tracks[0]!, {
    title: "The Lake House",
    year: 2006,
  });
  const tickets = new InMemoryPlaybackTicketStore(now);
  const app = createApp({
    environment: "test",
    logger: false,
    now,
    plugins: { officialKey, transport },
    playbackTicketStore: tickets,
    playbackMediaEngine: {
      probe: vi.fn().mockResolvedValue({
        durationSeconds: 120,
        videoCodec: "h264",
        videoPixelFormat: "yuv420p",
        audioTracks: [],
        subtitleTracks: [],
      }),
      stream: vi.fn(),
      thumbnail: vi.fn(),
      subtitle: vi.fn(),
    },
  });
  const act = (payload: object) =>
    app.inject({ method: "POST", url: actions, payload });
  const grant = (grantId: string) =>
    tickets.issue({
      grantId,
      titleId: "sai:preview:lake-house",
      providerId: "webshare",
      profileId: "default",
      variantId: "v1",
      directUrl: "https://media.example.org/stream",
      expiresAt: "2026-12-19T10:10:00Z",
    });
  const catalog = async () =>
    (await app.inject({ url: "/api/v1/integrations" })).json().items;
  try {
    expect((await act({ action: "refresh" })).statusCode).toBe(200);
    const result = await act(install());
    expect(result.statusCode).toBe(200);
    expect(result.json().installed[0]).toMatchObject({
      enabled: true,
      repo: "official",
      publisher: "community",
    });
    expect(result.body).not.toContain("Hello");
    expect(await catalog()).toContainEqual(
      expect.objectContaining({
        id: pkg.manifest.id,
        category: "subtitle",
        managed: true,
        configured: true,
      }),
    );
    const base = grant("grant-subtitles-1");
    const manifest = await app.inject({ url: base + "/manifest" });
    const [track] = manifest.json().externalSubtitleTracks;
    expect(track).toMatchObject({ language: "en", extension: "srt" });
    const cues = await app.inject({
      url: base + "/subtitles/external/" + track.fileId + "/window?startMs=0",
    });
    expect(cues.statusCode, cues.body).toBe(200);
    expect(cues.json().cues).toEqual([
      { startMs: 0, endMs: 1000, text: "Hello" },
    ]);
    expect((await act({ ...install(), action: "disable" })).statusCode).toBe(
      200,
    );
    expect(await catalog()).not.toContainEqual(
      expect.objectContaining({ id: pkg.manifest.id }),
    );
    expect(
      (
        await app.inject({ url: grant("grant-subtitles-2") + "/manifest" })
      ).json().externalSubtitleTracks,
    ).toEqual([]);
  } finally {
    await app.close();
  }
});

it("requires the paired owner and rejects cross-site changes before any downloads", async () => {
  const directory = mkdtempSync(join(tmpdir(), "streamer-plugins-"));
  const { officialKey, transport, now } = pluginFixture();
  const network = vi.fn(transport);
  const app = createApp({
    environment: "test",
    logger: false,
    now,
    plugins: { officialKey, transport: network },
    runtimeConfig: readRuntimeConfig({
      NODE_ENV: "test",
      STREAMERAI_ACCESS_MODE: "paired",
      STREAMERAI_DATA_DIR: directory,
    }),
  });
  const headers = { host: "localhost:5173", origin: "http://localhost:5173" };
  const post = (path: string, payload: object, cookie = "") =>
    app.inject({
      method: "POST",
      url: path,
      payload,
      headers: { ...headers, cookie },
    });
  const cookie = (r: { headers: Record<string, unknown> }) =>
    String(r.headers["set-cookie"]).split(";")[0]!;
  try {
    expect((await app.inject({ url, headers })).statusCode).toBe(401);
    const owner = cookie(await post("/api/v1/installation/setup", {}));
    await post("/api/v1/auth/local", { masterPin: "01234567" }, owner);
    const viewer = cookie(
      await post("/api/v1/installation/authorize", {
        masterPin: "01234567",
        admin: false,
      }),
    );
    expect(
      (await app.inject({ url, headers: { ...headers, cookie: viewer } }))
        .statusCode,
    ).toBe(403);
    expect(
      (await post(actions, { action: "refresh" }, viewer)).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: actions,
          headers: {
            ...headers,
            cookie: owner,
            origin: "https://evil.example",
          },
          payload: { action: "refresh" },
        })
      ).statusCode,
    ).toBe(403);
    const reserve = { action: "reserve", id: "imdb" };
    expect((await post(actions, reserve, viewer)).statusCode).toBe(403);
    const reserved = await post(actions, reserve, owner);
    expect(reserved.json().planned).toContainEqual(
      expect.objectContaining({ id: "imdb", reserved: true }),
    );
    expect(network).not.toHaveBeenCalled();
    const refreshed = await post(actions, { action: "refresh" }, owner);
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.headers["cache-control"]).toContain("no-store");
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("projects only allowed inputs, validates remote metadata identity and aborts retired plugins", async () => {
  const { pkg, now } = pluginFixture();
  pkg.manifest.category = "metadata";
  pkg.manifest.permissions.origins = ["https://service.example"];
  pkg.adapter = { type: "http-json", endpoint: "https://service.example/api" };
  const lifetime = new AbortController();
  const context = {
    profileId: "profile-private",
    requestId: "private-id",
    secretRef: "private-secret",
    locale: "en" as const,
    deadlineAt: "2026-12-19T10:01:00Z",
  };
  const meta = {
    providerId: pkg.manifest.id,
    connectorVersion: "1.0.0",
    confidence: 1,
    validationState: "verified",
    retrievedAt: now().toISOString(),
    expiresAt: null,
  };
  const ref = {
    providerId: pkg.manifest.id,
    externalId: "movie-42",
    entityType: "movie" as const,
  };
  const result = {
    ref,
    kind: "movie",
    title: "Film",
    originalTitle: null,
    year: 2026,
    confidence: 1,
    provenance: meta,
  };
  const network = vi
    .fn()
    .mockResolvedValueOnce(Buffer.from(JSON.stringify([result])))
    .mockResolvedValueOnce(
      Buffer.from(
        JSON.stringify([{ ...result, ref: { ...ref, providerId: "tmdb" } }]),
      ),
    );
  const adapter = createPluginAdapter(pkg, network, now, lifetime.signal);
  if (adapter.family !== "metadata") throw Error();
  const request = {
    query: "Film",
    year: 2026,
    kind: "movie" as const,
    person: null,
    locale: "en",
    limit: 10,
  };
  expect(await adapter.provider.search(request, context)).toEqual([result]);
  expect(JSON.parse(network.mock.calls[0]![1].body)).toEqual({
    schemaVersion: 1,
    operation: "search",
    locale: "en",
    request,
  });
  await expect(adapter.provider.search(request, context)).rejects.toMatchObject(
    { failure: { category: "INVALID_RESPONSE" } },
  );
  lifetime.abort();
  await expect(adapter.provider.search(request, context)).rejects.toThrow();
  expect(network).toHaveBeenCalledTimes(2);
});
