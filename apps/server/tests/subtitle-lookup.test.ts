import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readRuntimeConfig } from "../src/runtime-config.js";
import { openStreamerDatabase } from "@streamer-ai/database";
import {
  PlaybackMediaInfoSchema,
  type PlaybackPreferences,
} from "@streamer-ai/contracts";
import {
  AgentRouter,
  agentSelectionKey,
} from "../src/integrations/agent-router.js";
import { writeHouseholdSetting } from "../src/stores/household-settings.js";
import type { SubtitleTranscriber } from "../src/services/subtitle-transcription.js";
import { createApp } from "../src/app.js";
import { InMemoryPlaybackTicketStore } from "../src/services/playback-ticket-store.js";
import { NonPersistentMemoryIntegrationStateStore } from "../src/stores/integration-state-store.js";
import { NonPersistentMemorySecretStore } from "../src/stores/secret-store.js";
import { PreviewContentProvider } from "../src/index.js";
import {
  accountSecretKey,
  OPENSUBTITLES_SECRET_KEY,
  WEBSHARE_WST_SECRET_KEY,
  WEBSHARE_SUBTITLES_SECRET_KEY,
} from "../src/stores/account-integrations.js";
import type { ProviderFetch } from "../src/integrations/tmdb-api-client.js";

const audio = {
  streamIndex: 1,
  codec: "aac",
  channels: 2,
  channelLayout: "stereo",
  language: "eng",
  title: null,
};
const embedded = {
  streamIndex: 3,
  codec: "subrip",
  language: "ces-CZ",
  title: null,
};
const subtitle = "Film.2020.cz.srt";

function item(id: string, name: string) {
  return `<file><ident>${id}</ident><name>${name}</name><type>srt</type><size>400</size></file>`;
}

const close: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of close.splice(0)) await cleanup();
});

async function setup(
  installWebshare = true,
  subtitleTranscriber?: SubtitleTranscriber,
  dataDir?: string,
) {
  // Windows runners can expose TEMP through an 8.3 alias.
  const dir =
    dataDir ??
    (await mkdtemp(join(await realpath(tmpdir()), "streamer-subtitles-")));
  const database = openStreamerDatabase({ filename: ":memory:" });
  const tickets = new InMemoryPlaybackTicketStore();
  const state = new NonPersistentMemoryIntegrationStateStore();
  const secrets = new NonPersistentMemorySecretStore();
  await state.set({
    integrationId: installWebshare ? "webshare-subtitles" : "webshare",
    configured: true,
    status: "connected",
    updatedAt: new Date().toISOString(),
  });
  await secrets.set(
    installWebshare ? WEBSHARE_SUBTITLES_SECRET_KEY : WEBSHARE_WST_SECRET_KEY,
    "private-wst",
  );
  const fetch = vi.fn<ProviderFetch>(async (url) => {
    const xml = (body: string) =>
      new Response(`<response><status>OK</status>${body}</response>`);
    const files = `
      ${item("english", "Film.2020.en.srt")}
      ${item("wrong", "Film.2021.cs.srt")}
      ${item("forced", "Film.2020.cs.forced.srt")}
      ${item("private-czech-id", subtitle)}
      ${item("slovak", "Film.2020.sk.srt")}
    `;
    if (url.endsWith("/similar_files/"))
      return xml(`<subtitles>${files}</subtitles>`);
    if (url.endsWith("/search/"))
      return xml(
        `<total>6</total>${files}<file><ident>locked</ident><name>Film.2020.cs.srt</name><type>srt</type><size>400</size><password>1</password></file>`,
      );
    if (url.endsWith("/file_info/"))
      return xml(
        `<name>${subtitle}</name><type>srt</type><size>400</size><available>1</available><password>0</password><copyrighted>0</copyrighted>`,
      );
    if (url.endsWith("/file_link/"))
      return xml("<link>https://dl.wsfiles.cz/secret-link</link>");
    if (url === "https://dl.wsfiles.cz/secret-link")
      return new Response("1\n00:00:02,000 --> 00:00:04,000\nAhoj\n");
    throw new Error("Unexpected request");
  });
  const info = {
    durationSeconds: 240,
    videoCodec: "h264",
    videoPixelFormat: "yuv420p",
    audioTracks: [audio],
    subtitleTracks: [] as Array<typeof embedded & { forced?: boolean }>,
  };
  const probe = vi.fn(async () => info);
  const inference =
    vi.fn<import("../src/integrations/ollama-preflight.js").InferenceFetch>();
  const extract = vi.fn(async () =>
    Buffer.from(
      "WEBVTT\n\n00:00:02.000 --> 00:00:04.000\nHello!\n\n00:00:05.000 --> 00:00:07.000\nGoodbye!\n",
    ),
  );
  const wikipediaFetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(new Response("", { status: 503 }));
  const app = createApp({
    ...(dir
      ? {
          runtimeConfig: readRuntimeConfig({
            NODE_ENV: "test",
            STREAMERAI_DATA_DIR: dir,
          }),
        }
      : {}),
    wikipediaFetch,
    inferenceFetch: inference,
    subtitleTranscriber,
    database,
    environment: "test",
    logger: false,
    providerFetch: fetch,
    secretStore: secrets,
    integrationStateStore: state,
    playbackTicketStore: tickets,
    playbackMediaEngine: {
      probe,
      stream: vi.fn(),
      thumbnail: vi.fn(),
      subtitle: extract,
    },
  });
  close.push(async () => {
    await app.close();
    database.close();
    if (dir && !dataDir) await rm(dir, { recursive: true, force: true });
  });
  await app.ready();
  const catalog = (await app.inject("/api/v1/plugins")).json();
  const bundle = async (id: string, install = true) => {
    const service = catalog.bundled.find((s: { id: string }) => s.id === id);
    const change = await app.inject({
      method: "POST",
      url: "/api/v1/plugins/actions",
      payload: {
        action: install ? "install-bundled" : "uninstall-bundled",
        id,
        version: service.version,
      },
    });
    expect(change.statusCode).toBe(200);
  };
  if (installWebshare) await bundle("webshare-subtitles");
  const connect = () =>
    app.inject({
      method: "POST",
      url: "/api/v1/integrations/opensubtitles/connect",
      payload: { token: "test-secret-key" },
    });
  const enableOpen = async (kind: "movie" | "series" = "movie") => {
    await bundle("opensubtitles");
    fetch.mockResolvedValueOnce(Response.json({ data: [] }));
    expect((await connect()).statusCode).toBe(200);
    fetch.mockClear();
    const title = new PreviewContentProvider()
      .bootstrapTitles()
      .find((item) => item.kind === kind)!;
    database.titles.upsert({ ...title, id: "film", title: "Film", year: 2020 });
  };
  const set = (
    playback: Partial<PlaybackPreferences>,
    subtitles: string | null = null,
  ) =>
    database.profiles.update("default", {
      preferences: {
        playback,
        titleLanguages: { film: { audio: null, subtitles } },
      },
    });
  set({ autoFindSubtitles: true });
  let id = 0;
  const grant = (
    providerId = "webshare",
    sourceFilename = "Film.2020.mkv",
    episode?: { seasonNumber: number; episodeNumber: number },
  ) =>
    tickets.issue({
      ...episode,
      grantId: `lookup-${++id}`,
      profileId: "default",
      providerId,
      titleId: "film",
      variantId: "private-media-id",
      sourceFilename,
      supportsHttpRange: true,
      directUrl:
        providerId === "local-files"
          ? "file:///C:/private/Film.2020.mkv"
          : "https://media.example/private",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
  return {
    app,
    dir,
    set,
    grant,
    info,
    probe,
    inference,
    extract,
    wikipediaFetch,
    database,
    fetch,
    state,
    bundle,
    secrets,
    connect,
    enableOpen,
  };
}

function result(
  language = "cs",
  release = "Film.2020",
  year = 2020,
  fileId = 9876543,
) {
  return {
    attributes: {
      language,
      release,
      feature_details: { title: "Film", year },
      files: [{ file_id: fileId, file_name: release + ".srt" }],
    },
  };
}
const apiRoot = "https://api.opensubtitles.com/api/v1/";

describe("audio transcription during playback", () => {
  function stub() {
    return {
      status: () => ({
        ready: true,
        state: "ready" as const,
        supported: true,
        totalBytes: 10,
        receivedBytes: 10,
        modelBytes: 7,
      }),
      prepare: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
      close: async () => undefined,
      transcribe: vi.fn<SubtitleTranscriber["transcribe"]>(async function* () {
        yield {
          type: "progress" as const,
          through: 20,
          cues: [{ start: 0, end: 4, text: "Local transcript" }],
        };
        yield { type: "complete" as const };
      }),
    };
  }
  const body = { audioStreamIndex: 1 };
  it.each(["off", "en"])(
    "skips automatic translation for title preference %s",
    async (language) => {
      const { app, grant, set, inference } = await setup(false, stub());
      set({ autoFindSubtitles: true }, language);
      await app.inject({
        method: "PUT",
        url: "/api/v1/admin/subtitle-translation",
        payload: {
          enabled: true,
          model: "test:4b",
          batchSize: 8,
          translateDuringTranscription: true,
        },
      });
      const base = grant();
      await app.inject(base + "/manifest?audioStreamIndex=1");
      const result = await app.inject({
        method: "POST",
        url: base + "/subtitles/transcribe",
        payload: body,
      });
      expect(result.body).toContain("Local transcript");
      expect(inference).not.toHaveBeenCalled();
      await app.close();
    },
  );
  it.each([true, false])(
    "streams a translation while generating and preserves the original (success %s)",
    async (success) => {
      const worker = stub();
      const { app, grant, info, inference, set } = await setup(false, worker);
      set({ autoFindSubtitles: true }, "sk");
      info.durationSeconds = 20;
      await app.inject({
        method: "PUT",
        url: "/api/v1/admin/subtitle-translation",
        payload: {
          enabled: true,
          model: "test:4b",
          batchSize: 8,
          manualOnly: true,
          translateDuringTranscription: true,
        },
      });
      const base = grant();
      const manifest = async () =>
        PlaybackMediaInfoSchema.parse(
          (await app.inject(base + "/manifest?audioStreamIndex=1")).json(),
        );
      await manifest();
      inference
        .mockResolvedValueOnce(
          Response.json({ model_info: { "general.architecture": "qwen35" } }),
        )
        .mockResolvedValueOnce(
          success
            ? Response.json({
                message: {
                  content: JSON.stringify([{ id: 0, text: "Místní přepis" }]),
                },
              })
            : new Response(null, { status: 500 }),
        );
      const generate = async () =>
        (
          await app.inject({
            method: "POST",
            url: base + "/subtitles/transcribe",
            payload: body,
          })
        ).body
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
      const events = await generate();
      expect(inference).toHaveBeenCalledTimes(2);
      expect(events.at(-1)).toEqual({ type: "complete" });
      if (success)
        expect(events[1]).toEqual({
          type: "translation",
          texts: ["Místní přepis"],
        });
      expect((await manifest()).subtitleTranslation).toMatchObject({
        to: "sk",
        storage: success ? "saved" : "background",
      });
      expect((await generate())[0].cues[0].text).toBe("Local transcript");
      expect(worker.transcribe).toHaveBeenCalledOnce();
      expect(inference).toHaveBeenCalledTimes(2);
      await app.close();
    },
  );
  it("translates a completed transcript on demand, saves SRT and invalidates it on regeneration", async () => {
    const worker = stub();
    const { app, grant, info, inference } = await setup(false, worker);
    info.durationSeconds = 20;
    await app.inject({
      method: "PUT",
      url: "/api/v1/admin/subtitle-translation",
      payload: { enabled: true, model: "test:4b", batchSize: 8 },
    });
    const base = grant();
    const manifest = async () =>
      PlaybackMediaInfoSchema.parse(
        (await app.inject(base + "/manifest?audioStreamIndex=1")).json(),
      );
    expect((await manifest()).subtitleTranslation).toBeUndefined();
    const generate = () =>
      app.inject({
        method: "POST",
        url: base + "/subtitles/transcribe",
        payload: { ...body, mode: "regenerate" },
      });
    expect((await generate()).statusCode).toBe(200);
    const plan = (await manifest()).subtitleTranslation;
    expect(plan).toMatchObject({
      from: "en",
      to: "cs",
      manualOnly: true,
      trackId: expect.stringMatching(/^transcribed:1:/),
    });
    const url =
      base +
      "/subtitles/generated/" +
      encodeURIComponent(plan!.trackId) +
      "/window?startMs=0&durationMs=30000&translate=";
    expect((await app.inject(url + "de")).statusCode).not.toBe(200);
    expect(inference).not.toHaveBeenCalled();
    inference
      .mockResolvedValueOnce(
        Response.json({ model_info: { "general.architecture": "qwen35" } }),
      )
      .mockResolvedValueOnce(
        Response.json({
          message: {
            content: JSON.stringify([{ id: 0, text: "Místní přepis" }]),
          },
        }),
      );
    const translated = await app.inject(url + "cs");
    expect(translated.json().cues).toMatchObject([
      { startMs: 0, endMs: 4000, text: "Místní přepis" },
    ]);
    expect((await manifest()).subtitleTranslation?.storage).toBe("saved");
    expect(worker.transcribe).toHaveBeenCalledOnce();
    worker.transcribe.mockImplementationOnce(async function* () {
      yield {
        type: "progress" as const,
        through: 20,
        cues: [{ start: 0, end: 5, text: "Changed" }],
      };
      yield { type: "complete" as const };
    });
    await generate();
    expect((await manifest()).subtitleTranslation?.storage).toBe("background");
    expect((await app.inject(url + "cs")).statusCode).toBe(404);
  });
  it("only transcribes the audio track offered by an active grant and never downloads on playback", async () => {
    const worker = stub();
    const { app, grant, info } = await setup(false, worker);
    const base = grant();
    const start = (payload = body) =>
      app.inject({
        method: "POST",
        url: base + "/subtitles/transcribe",
        payload,
      });
    expect((await start()).statusCode).toBe(409);
    expect((await app.inject(base + "/manifest")).json().transcription).toBe(
      "ready",
    );
    expect((await start({ audioStreamIndex: 900 })).statusCode).toBe(409);
    expect(worker.transcribe).not.toHaveBeenCalled();
    const result = await start();
    expect(result.statusCode).toBe(200);
    expect(result.headers["content-type"]).toContain("application/x-ndjson");
    expect(result.headers["cache-control"]).toContain("no-store");
    expect(
      result.body
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toMatchObject([
      { type: "progress", through: 20, cues: [{ text: "Local transcript" }] },
      { type: "complete" },
    ]);
    expect(worker.transcribe.mock.calls[0]![1]).toEqual(audio);
    expect(worker.prepare).not.toHaveBeenCalled();
    info.subtitleTracks.push(embedded);
    const second = grant("webshare", "Different.mkv");
    expect((await start()).statusCode).toBe(404);
    expect(
      (await app.inject(second + "/manifest")).json().transcription,
    ).toBeUndefined();
    expect(
      (
        await app.inject({
          method: "POST",
          url: second + "/subtitles/transcribe",
          payload: body,
        })
      ).statusCode,
    ).toBe(409);
    expect(worker.transcribe).toHaveBeenCalledOnce();
  });
  it("reuses completed subtitles after restart and only replaces them on successful regeneration", async () => {
    const worker = stub();
    const first = await setup(false, worker);
    const start = async (
      server: typeof first,
      mode?: string,
      audioStreamIndex = 1,
    ) => {
      const base = server.grant();
      const manifest = PlaybackMediaInfoSchema.parse(
        (await server.app.inject(base + "/manifest")).json(),
      );
      const response = await server.app.inject({
        method: "POST",
        url: base + "/subtitles/transcribe",
        payload: { audioStreamIndex, mode },
      });
      return { manifest, text: response.body };
    };
    expect((await start(first)).text).toContain("Local transcript");
    const second = await setup(false, worker, first.dir);
    second.info.audioTracks.push({ ...audio, streamIndex: 2 });
    const replay = await start(second, "saved");
    expect(replay.manifest.savedTranscriptions).toEqual([1]);
    expect(replay.text).toContain("Local transcript");
    expect((await start(second, "saved", 2)).text).toContain("failed");
    expect(worker.transcribe).toHaveBeenCalledOnce();
    worker.transcribe.mockImplementationOnce(async function* () {
      yield {
        type: "progress" as const,
        through: 2,
        cues: [{ start: 0, end: 1, text: "Partial" }],
      };
      throw Error("failed");
    });
    expect((await start(second, "regenerate")).text).toContain("failed");
    worker.transcribe.mockImplementationOnce(async function* () {
      yield { type: "progress" as const, through: 20, cues: [] };
      yield { type: "complete" as const };
    });
    expect((await start(second, "regenerate")).text).toContain("complete");
    expect((await start(second)).text).toContain("Local transcript");
    worker.transcribe.mockImplementationOnce(async function* () {
      yield {
        type: "progress" as const,
        through: 20,
        cues: [{ start: 0, end: 1, text: "Updated" }],
      };
      yield { type: "complete" as const };
    });
    expect((await start(second, "regenerate")).text).toContain("Updated");
    second.info.subtitleTracks.push(embedded);
    expect((await start(second, "saved")).text).toContain("Updated");
    expect(worker.transcribe).toHaveBeenCalledTimes(4);
  });
  it("does not offer transcription for image subtitles, silent videos or unprepared models", async () => {
    const worker = stub();
    const { app, info, grant } = await setup(false, worker);
    const manifest = async () =>
      (await app.inject(grant() + "/manifest")).json();
    Object.assign(info, { hasNonTextSubtitles: true });
    expect((await manifest()).transcription).toBeUndefined();
    Object.assign(info, { hasNonTextSubtitles: false });
    const ready = worker.status();
    worker.status = () => ({ ...ready, ready: false });
    expect((await manifest()).transcription).toBe("setup");
    info.audioTracks.length = 0;
    expect((await manifest()).transcription).toBeUndefined();
    expect(worker.prepare).not.toHaveBeenCalled();
  });
  it("keeps an existing external track and requires explicit model setup", async () => {
    const worker = stub();
    const { grant, app } = await setup(true, worker);
    const m = (await app.inject(grant() + "/manifest")).json();
    expect(m.externalSubtitleTracks.length).toBeGreaterThan(0);
    expect(m.transcription).toBeUndefined();
    expect(worker.prepare).not.toHaveBeenCalled();
    const prep = await app.inject({
      method: "POST",
      url: "/api/v1/admin/transcription/prepare",
      payload: {},
    });
    expect(prep.statusCode).toBe(202);
    expect(worker.prepare).toHaveBeenCalledOnce();
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/admin/transcription/prepare",
          payload: { update: true },
        })
      ).statusCode,
    ).toBe(202);
    expect(worker.prepare).toHaveBeenLastCalledWith(true);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: "/api/v1/admin/transcription/model",
        })
      ).statusCode,
    ).toBe(200);
    expect(worker.remove).toHaveBeenCalledOnce();
  });
  it("cancels work on revoke, rejects concurrent jobs and redacts worker errors", async () => {
    const worker = stub();
    const { app, grant } = await setup(false, worker);
    const base = grant();
    await app.inject(base + "/manifest");
    const start = () =>
      app.inject({
        method: "POST",
        url: base + "/subtitles/transcribe",
        payload: body,
      });
    let aborted = false;
    worker.transcribe.mockImplementationOnce(
      async function* (_source, _audio, signal) {
        yield { type: "progress" as const, through: 1, cues: [] };
        await new Promise<void>((resolve) =>
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              resolve();
            },
            { once: true },
          ),
        );
        throw Error("SECRET_URL");
      },
    );
    const pending = start().then((response) => response.body);
    await vi.waitFor(() => expect(worker.transcribe).toHaveBeenCalledOnce());
    expect((await start()).statusCode).toBe(429);
    await app.inject({ method: "DELETE", url: base });
    const data = await pending;
    expect(aborted).toBe(true);
    expect(data).not.toContain("SECRET_URL");
    expect(data).toContain('"failed"');
  });
});

describe("subtitle translation harness", () => {
  const url = "/api/v1/admin/subtitle-translation";
  const config = { enabled: true, model: "test:4b", batchSize: 8 };
  const localModel = () =>
    Response.json({ model_info: { "general.architecture": "qwen35" } });
  const answer = (lines: unknown) =>
    Response.json({ message: { content: JSON.stringify(lines) } });
  it.each([
    ["api", "openai", false],
    ["local", "codex", false],
    ["local", "claude", false],
    ["api", "openai", true],
    ["local", "codex", true],
  ] as const)(
    "uses %s agent %s with auto %s without sending times or tools",
    async (mode, provider, auto) => {
      const { app, info, grant, database, inference } = await setup(false);
      info.subtitleTracks.push({ ...embedded, language: "eng" });
      const select = (model: string) =>
        writeHouseholdSetting(database, agentSelectionKey, "default", {
          mode,
          provider,
          model,
        });
      select("test-model");
      const record = new PreviewContentProvider()
        .bootstrapTitles()
        .find((item) => item.kind === "series")!;
      database.titles.upsert({
        ...record,
        id: "film",
        title: "A verified series",
        originalTitle: null,
        year: 2021,
        synopsis: "A short synopsis.",
        metadataProvider: "tmdb",
        metadataProvenance: {
          providerId: "tmdb",
          retrievedAt: new Date().toISOString(),
          connectorVersion: "1",
          confidence: 1,
          validationState: "verified",
          expiresAt: null,
        },
      });
      const generate = vi
        .spyOn(AgentRouter.prototype, "generateStructured")
        .mockResolvedValue({
          finishReason: "completed",
          model: "test-model",
          inputTokens: null,
          outputTokens: null,
          output: {
            lines: [
              { id: 0, text: "Ahoj!" },
              { id: 1, text: "Sbohem!" },
            ],
          },
          provenance: {
            providerId: provider!,
            retrievedAt: new Date().toISOString(),
            connectorVersion: "1",
            confidence: 1,
            validationState: "unverified",
            expiresAt: null,
          },
        });
      try {
        await app.inject({
          method: "PUT",
          url,
          payload: {
            ...config,
            engine: "agent",
            ...(auto
              ? { agentAuto: true, manualOnly: true }
              : { manualOnly: false }),
            ...(mode !== "api" && { titleContext: false }),
          },
        });
        const base = grant("webshare", undefined, {
          seasonNumber: 2,
          episodeNumber: 3,
        });
        const offered = (await app.inject(base + "/manifest")).json()
          .subtitleTranslation;
        expect(offered.manualOnly).toBe(auto ? undefined : true);
        expect(offered.storage).toBe("background");
        expect(offered).toMatchObject({
          agent: provider,
          to: "cs",
        });
        const path = base + "/subtitles/3/window?startMs=0&translate=cs";
        expect((await app.inject(path)).statusCode).not.toBe(200);
        expect(generate).not.toHaveBeenCalled();
        const selected = path + "&agent=" + provider;
        expect((await app.inject(selected)).json().cues[0]).toMatchObject({
          text: "Ahoj!",
          startMs: 2000,
        });
        expect(generate).toHaveBeenCalledOnce();
        const [input, ctx] = generate.mock.calls[0]!;
        expect(input).toMatchObject({
          model: "test-model",
          allowedToolNames: [],
          outputSchemaName: "subtitle_translation",
        });
        expect(JSON.stringify(input.messages)).not.toMatch(
          /startMs|Film.2020|private/,
        );
        const data = JSON.parse(input.messages[1]!.content);
        if (mode === "api")
          expect(data.work).toMatchObject({
            title: "A verified series",
            season: 2,
            episode: 3,
            year: 2021,
          });
        else expect(data.work).toBeUndefined();
        expect(ctx.profileId).toBe("default");
        select("other-model");
        expect((await app.inject(selected)).statusCode).not.toBe(200);
        expect(generate).toHaveBeenCalledOnce();
        expect(inference).not.toHaveBeenCalled();
      } finally {
        generate.mockRestore();
      }
    },
  );

  it("keeps the dictionary through unrelated saves and rejects invalid replacements atomically", async () => {
    const { app } = await setup(false);
    const dictionary = [
      { from: "en", to: "cs", source: "Home", target: "Domov" },
    ];
    const put = (settings: Record<string, unknown>) =>
      app.inject({ method: "PUT", url, payload: { ...config, ...settings } });
    expect((await put({ customDictionary: true })).statusCode).toBe(400);
    expect(
      (await put({ dictionary, customDictionary: true })).json().dictionary,
    ).toEqual(dictionary);
    expect(
      (
        await put({
          enabled: false,
          dictionary: [...dictionary, ...dictionary],
        })
      ).statusCode,
    ).toBe(400);
    expect((await app.inject(url)).json()).toMatchObject({
      enabled: true,
      customDictionary: true,
      dictionary,
    });
    expect((await put({ customDictionary: false })).json().dictionary).toEqual(
      dictionary,
    );
    expect(
      (await put({ dictionary: null, customDictionary: true })).statusCode,
    ).toBe(400);
    expect((await put({ dictionary: null })).statusCode).toBe(200);
    expect((await app.inject(url)).json()).not.toHaveProperty("dictionary");
  });

  it.each([true, false])(
    "sends only relevant custom terms with title sharing %s",
    async (titleContext) => {
      const { app, grant, info, inference, wikipediaFetch, extract } =
        await setup(false);
      info.subtitleTracks.push({ ...embedded, language: "eng" });
      const dictionary = [
        { from: "en", to: "cs", source: "Gollum", target: "Smíšek" },
        {
          from: "en",
          to: "cs",
          source: "Gollum",
          target: "Jiný",
          tmdbId: "120",
        },
        { from: "en", to: "de", source: "Gollum", target: "Anderer" },
        { from: "en", to: "cs", source: "Private", target: "Soukromé" },
      ];
      const saved = await app.inject({
        method: "PUT",
        url,
        payload: {
          ...config,
          titleContext,
          customDictionary: true,
          dictionary,
        },
      });
      expect(saved.statusCode).toBe(200);
      extract.mockResolvedValueOnce(
        Buffer.from(
          "WEBVTT\n\n00:00:02.000 --> 00:00:04.000\nGollum is hiding.\n",
        ),
      );
      const base = grant();
      await app.inject(base + "/manifest");
      const lines = [{ id: 0, text: "Smíšek se skrývá." }];
      inference
        .mockResolvedValueOnce(localModel())
        .mockResolvedValueOnce(answer(lines));
      expect(
        (await app.inject(base + "/subtitles/3/window?startMs=0&translate=cs"))
          .statusCode,
      ).toBe(200);
      const prompt = JSON.parse(inference.mock.calls[1]![1].body!).messages;
      expect(prompt[0].content).toContain("translation pairs");
      const input = JSON.parse(prompt[1].content);
      expect(input.lines[0].names).toEqual(["Gollum → Smíšek"]);
      expect(input.work).toBeUndefined();
      expect(prompt[1].content).not.toMatch(/Private|tmdb|Jiný|Anderer/);
      expect(wikipediaFetch).not.toHaveBeenCalled();
    },
  );

  it("lists available language directions without exposing IDs or substituting another catalog", async () => {
    const { app } = await setup(false);
    const path = url + "/glossary";
    const preview = (await app.inject(path)).json();
    expect(preview).toMatchObject({
      from: "en",
      to: "cs",
      availablePairs: expect.arrayContaining([{ from: "en", to: "cs" }]),
    });
    expect((await app.inject(path + "?from=en&to=cs")).json()).toEqual(preview);
    const reverse = (await app.inject(path + "?from=cs&to=en")).json();
    expect(reverse.movies).toEqual([]);
    expect(reverse.series).toEqual([
      expect.objectContaining({
        title: "Harry Potter",
        year: 2026,
        terms: expect.arrayContaining([
          { source: "Bradavice", target: "Hogwarts" },
        ]),
      }),
    ]);
    expect(preview.series[0]).not.toHaveProperty("tmdb");
    expect((await app.inject(path + "?from=cs&to=de")).statusCode).toBe(404);
    for (const query of ["from=cs", "from=zz&to=cs", "from=en&to=en"])
      expect((await app.inject(path + "?" + query)).statusCode).toBe(400);
    expect(preview.movies[0]).not.toHaveProperty("tmdb");
  });

  it.each([
    ["eng", "cs", "Privet Drive", "Zobí ulice", 1],
    ["ces", "en", "Zobí ulice", "Privet Drive", 2],
  ] as const)(
    "uses the series glossary in episode %s → %s",
    async (language, to, source, target, episodeNumber) => {
      const {
        app,
        grant,
        info,
        inference,
        wikipediaFetch,
        database,
        extract,
        set,
      } = await setup(false);
      set({ autoFindSubtitles: true }, to);
      info.subtitleTracks.push({ ...embedded, language });
      const record = new PreviewContentProvider()
        .bootstrapTitles()
        .find((item) => item.kind === "series")!;
      database.titles.upsert({
        ...record,
        id: "film",
        title: "Harry Potter",
        originalTitle: null,
        year: 2026,
        metadataProvider: "tmdb",
        metadataRef: {
          providerId: "tmdb",
          externalId: "224377",
          entityType: "series",
        },
        metadataProvenance: {
          providerId: "tmdb",
          retrievedAt: new Date().toISOString(),
          connectorVersion: "1",
          confidence: 1,
          validationState: "verified",
          expiresAt: null,
        },
      });
      expect(
        (
          await app.inject({
            method: "PUT",
            url,
            payload: {
              ...config,
              titleContext: true,
              movieGlossary: true,
              wikipedia: false,
            },
          })
        ).statusCode,
      ).toBe(200);
      extract.mockResolvedValueOnce(
        Buffer.from(
          "WEBVTT\n\n00:00:02.000 --> 00:00:04.000\n" + source + "!\n",
        ),
      );
      const base = grant("webshare", undefined, {
        seasonNumber: 1,
        episodeNumber,
      });
      await app.inject(base + "/manifest");
      inference
        .mockResolvedValueOnce(localModel())
        .mockResolvedValueOnce(
          answer({ lines: [{ id: 0, text: target + "!" }], terms: [] }),
        );
      const response = await app.inject(
        base + "/subtitles/3/window?startMs=0&translate=" + to,
      );
      expect(response.statusCode).toBe(200);
      const input = JSON.parse(
        JSON.parse(inference.mock.calls[1]![1].body!).messages[1].content,
      );
      expect(input.work).toMatchObject({
        kind: "series",
        season: 1,
        episode: episodeNumber,
      });
      expect(input.lines[0].names).toEqual([source + " → " + target]);
      expect(JSON.stringify(input)).not.toMatch(/224377|Q117662601|Hermione/);
      expect(wikipediaFetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    [undefined, true, 2001, true],
    [true, true, 2001, true],
    [false, true, 2001, false],
    [true, false, 2001, false],
    [true, true, 2002, false],
  ] as const)(
    "uses offline hints only when requested and matched (pack %s, context %s, year %d)",
    async (movieGlossary, titleContext, year, expected) => {
      const { app, grant, info, inference, wikipediaFetch, database, extract } =
        await setup(false);
      info.subtitleTracks.push({ ...embedded, language: "eng" });
      const record = new PreviewContentProvider()
        .bootstrapTitles()
        .find((item) => item.kind === "movie")!;
      database.titles.upsert({
        ...record,
        id: "film",
        title: "Společenstvo",
        originalTitle: null,
        year,
        metadataProvider: "tmdb",
        metadataRef: {
          providerId: "tmdb",
          externalId: "120",
          entityType: "movie",
        },
        metadataProvenance: {
          providerId: "tmdb",
          retrievedAt: new Date().toISOString(),
          connectorVersion: "1",
          confidence: 1,
          validationState: "verified",
          expiresAt: null,
        },
      });
      const preview = await app.inject(url + "/glossary");
      expect(preview.statusCode).toBe(200);
      expect(preview.json().movies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            year: 2001,
            terms: expect.arrayContaining([
              { source: "Gollum", target: "Glum" },
            ]),
          }),
        ]),
      );
      extract.mockResolvedValueOnce(
        Buffer.from(
          "WEBVTT\n\n00:00:02.000 --> 00:00:04.000\nGollum is hiding.\n",
        ),
      );
      const saved = await app.inject({
        method: "PUT",
        url,
        payload: { ...config, titleContext, movieGlossary, wikipedia: false },
      });
      expect(saved.statusCode).toBe(200);
      expect((await app.inject(url)).json().movieGlossary).toBe(
        movieGlossary ?? true,
      );
      const base = grant();
      await app.inject(base + "/manifest");
      const lines = [{ id: 0, text: "Glum se skrývá." }];
      inference
        .mockResolvedValueOnce(localModel())
        .mockResolvedValueOnce(
          answer(titleContext ? { lines, terms: [] } : lines),
        );
      const reply = await app.inject(
        base + "/subtitles/3/window?startMs=0&translate=cs",
      );
      expect(reply.statusCode).toBe(200);
      const input = JSON.parse(
        JSON.parse(inference.mock.calls[1]![1].body!).messages[1].content,
      );
      expect(input.lines[0].names).toEqual(
        expected ? ["Gollum → Glum"] : undefined,
      );
      expect(JSON.stringify(input)).not.toMatch(
        /metadataRef|tmdb|Q127367|Samwise|Film\.2020/,
      );
      expect(wikipediaFetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    [false, true, true, 0],
    [true, false, true, 0],
    [true, true, false, 0],
    [true, true, true, 1],
  ] as const)(
    "gates the catalog lookup (context %s, Wikipedia %s, harness %s)",
    async (titleContext, wikipedia, enabled, count) => {
      const { app, grant, info, inference, wikipediaFetch, database } =
        await setup(false);
      info.subtitleTracks.push({ ...embedded, language: "eng" });
      const record = new PreviewContentProvider()
        .bootstrapTitles()
        .find((item) => item.kind === "movie")!;
      database.titles.upsert({
        ...record,
        id: "film",
        title: "Výprava",
        originalTitle: "The Journey",
        year: 2021,
        synopsis: "<i>A private synopsis.</i>",
        metadataProvider: "tmdb",
        metadataProvenance: {
          providerId: "tmdb",
          retrievedAt: new Date().toISOString(),
          connectorVersion: "1",
          confidence: 1,
          validationState: "verified",
          expiresAt: null,
        },
      });
      database.settings.set(
        "agent.harness." + database.profiles.getRequired("default").accountId,
        { enabled, wikipedia: true },
      );
      await app.inject({
        method: "PUT",
        url,
        payload: { ...config, titleContext, wikipedia },
      });
      const base = grant();
      await app.inject(base + "/manifest");
      expect(wikipediaFetch).not.toHaveBeenCalled();
      const lines = [
        { id: 0, text: "Ahoj" },
        { id: 1, text: "Sbohem" },
      ];
      inference
        .mockResolvedValueOnce(localModel())
        .mockResolvedValueOnce(
          answer(titleContext ? { lines, terms: [] } : lines),
        );
      const reply = await app.inject(
        base + "/subtitles/3/window?startMs=0&translate=cs",
      );
      expect(reply.statusCode).toBe(200);
      expect(wikipediaFetch).toHaveBeenCalledTimes(count);
      if (count) {
        const request = String(wikipediaFetch.mock.calls[0]![0]);
        expect(new URL(request).searchParams.get("srsearch")).toBe(
          "The Journey 2021",
        );
        expect(request).not.toMatch(/Hello|Goodbye|synopsis|private|Film.2020/);
      }
      const input = JSON.parse(
        JSON.parse(inference.mock.calls[1]![1].body!).messages[1].content,
      );
      if (titleContext)
        expect(input.work).toEqual({
          kind: "movie",
          title: "Výprava",
          originalTitle: "The Journey",
          year: 2021,
          synopsis: "A private synopsis.",
        });
      else expect(input.work).toBeUndefined();
      expect(JSON.stringify(input)).not.toMatch(
        /private-media-id|startMs|Film.2020|secret-link/,
      );
    },
  );
  it("distinguishes fresh setup from an explicit subtitle opt-out without loading the dictionary into onboarding", async () => {
    const { app } = await setup(false);
    const setupUrl = url + "?setup=1";
    expect((await app.inject(setupUrl)).json()).toMatchObject({
      configured: false,
      enabled: false,
    });
    const dictionary = [
      { from: "en", to: "cs", source: "Home", target: "Domov" },
    ];
    const saved = await app.inject({
      method: "PUT",
      url,
      payload: { ...config, engine: "agent", enabled: false, dictionary },
    });
    expect(saved.statusCode).toBe(200);
    const current = (await app.inject(setupUrl)).json();
    expect(current).toMatchObject({ configured: true, enabled: false });
    expect(current).not.toHaveProperty("dictionary");
    expect((await app.inject(url)).json().dictionary).toEqual(dictionary);
  });
  it("keeps translation settings from builds with the former confirmation switch", async () => {
    const { app, database } = await setup(false);
    database.settings.set(
      "agent.subtitle-translation." +
        database.profiles.getRequired("default").accountId,
      {
        ...config,
        engine: "agent",
        agentAuto: true,
        confirmPaidTranslation: true,
      },
    );
    const settings = (await app.inject(url)).json();
    expect(settings).toMatchObject({
      ...config,
      engine: "agent",
      agentAuto: true,
    });
    expect(settings).not.toHaveProperty("confirmPaidTranslation");
  });
  it("resumes a partial translation, publishes one SRT and replays after restart without the source track or AI", async () => {
    const dir = await mkdtemp(join(tmpdir(), "streamer-translation-"));
    close.push(() => rm(dir, { recursive: true, force: true }));
    const path = "/subtitles/translated/cs";
    const start = async () => {
      const session = await setup(false, undefined, dir);
      session.info.durationSeconds = 65;
      session.info.subtitleTracks.push({ ...embedded, language: "eng" });
      await session.app.inject({ method: "PUT", url, payload: config });
      const base = session.grant();
      expect(
        (await session.app.inject(base + "/manifest")).json()
          .subtitleTranslation.storage,
      ).toBe("background");
      return { ...session, base };
    };
    const first = await start();
    const part = (n: number) =>
      "/subtitles/3/window?translate=cs&durationMs=30000&startMs=" + n;
    first.inference.mockResolvedValueOnce(localModel()).mockResolvedValueOnce(
      answer([
        { id: 0, text: "Ahoj!" },
        { id: 1, text: "Sbohem!" },
      ]),
    );
    const translated = await first.app.inject(first.base + part(0));
    expect(translated.headers["x-subtitle-translation"]).toBe("partial");
    expect((await first.app.inject(first.base + path)).statusCode).toBe(404);
    const second = await start();
    expect(
      (await second.app.inject(second.base + "/manifest")).json()
        .subtitleTranslation.completedStarts,
    ).toEqual([0]);
    expect(
      (await second.app.inject(second.base + part(0))).json().cues[0].text,
    ).toBe("Ahoj!");
    expect(
      (await second.app.inject(second.base + part(60000))).headers[
        "x-subtitle-translation"
      ],
    ).toBe("partial");
    expect(
      (await second.app.inject(second.base + part(30000))).headers[
        "x-subtitle-translation"
      ],
    ).toBe("saved");
    expect(second.inference).not.toHaveBeenCalled();
    const folder = join(dir, "generated-subtitles", "translations");
    const files = (await readdir(folder)).filter((f) => f.endsWith(".srt"));
    expect(files).toHaveLength(1);
    expect(await readFile(join(folder, files[0]!), "utf8")).toContain(
      "00:00:02,000 --> 00:00:04,000\nAhoj!",
    );
    const replay = await setup(false, undefined, dir);
    replay.info.durationSeconds = 65;
    const base = replay.grant();
    expect((await replay.app.inject(base + path)).statusCode).toBe(404);
    const manifest = PlaybackMediaInfoSchema.parse(
      (await replay.app.inject(base + "/manifest")).json(),
    );
    expect(manifest.subtitleTranslation).toEqual({
      from: "en",
      to: "cs",
      trackId: "saved",
      storage: "saved",
    });
    expect((await replay.app.inject(base + path)).json()).toEqual(
      translated.json().cues,
    );
    expect(
      (await replay.app.inject(base + "/subtitles/translated/de")).statusCode,
    ).toBe(404);
    const episode = replay.grant("webshare", undefined, {
      seasonNumber: 1,
      episodeNumber: 2,
    });
    expect(
      (await replay.app.inject(episode + "/manifest")).json()
        .subtitleTranslation,
    ).toBeUndefined();
    expect((await replay.app.inject(base + path)).statusCode).toBe(404);
    expect((await replay.app.inject(episode + path)).statusCode).toBe(404);
    expect(replay.extract).not.toHaveBeenCalled();
    expect(replay.inference).not.toHaveBeenCalled();
  });

  it("only translates a missing language on an authorized track, preserving cue times and the original", async () => {
    const { app, grant, info, inference, set } = await setup(false);
    info.subtitleTracks.push({ ...embedded, language: "eng" });
    const save = (payload: typeof config) =>
      app.inject({ method: "PUT", url, payload });
    expect((await app.inject(url)).json()).toMatchObject({
      enabled: false,
      engine: "agent",
    });
    expect(
      (await app.inject(grant() + "/manifest")).json().subtitleTranslation,
    ).toBeUndefined();
    expect((await save({ ...config, model: "test:cloud" })).statusCode).toBe(
      400,
    );
    expect((await save({ ...config, batchSize: 0 })).statusCode).toBe(400);
    expect((await save(config)).json()).toEqual(config);
    expect((await app.inject(url)).json()).toEqual({
      ...config,
      movieGlossary: true,
      titleContext: true,
      wikipedia: true,
    });
    set({ autoFindSubtitles: true }, "off");
    expect(
      (await app.inject(grant() + "/manifest")).json().subtitleTranslation,
    ).toMatchObject({ manualOnly: true, from: "en", to: "cs" });
    set({ autoFindSubtitles: true }, "cs");
    const base = grant();
    const manifest = PlaybackMediaInfoSchema.parse(
      (await app.inject(base + "/manifest")).json(),
    );
    expect(manifest.subtitleTranslation).toEqual({
      storage: "background",
      from: "en",
      to: "cs",
      trackId: "embedded:3",
    });
    const window = base + "/subtitles/3/window?startMs=0&durationMs=30000";
    expect((await app.inject(window + "&translate=de")).statusCode).not.toBe(
      200,
    );
    expect(inference).not.toHaveBeenCalled();
    inference
      .mockResolvedValueOnce(localModel())
      .mockResolvedValueOnce(answer([{ id: 1, text: "bad order" }]))
      .mockResolvedValueOnce(answer([{ id: 0, text: "Ahoj!" }]))
      .mockResolvedValueOnce(answer([{ id: 1, text: "Sbohem!" }]));
    const translated = await app.inject(window + "&translate=cs");
    expect(translated.json().cues).toMatchObject([
      { startMs: 2000, endMs: 4000, text: "Ahoj!" },
      { startMs: 5000, endMs: 7000, text: "Sbohem!" },
    ]);
    const [endpoint, options] = inference.mock.calls[1]!;
    expect(endpoint).toMatch(/\/api\/chat$/);
    expect(options.redirect).toBe("manual");
    expect(JSON.parse(options.body!)).toMatchObject({
      model: "test:4b",
      think: false,
      stream: false,
    });
    expect(options.body).not.toMatch(/private|startMs|endMs|Film.2020/);
    await app.inject(window + "&translate=cs");
    expect((await app.inject(window)).json().cues[0].text).toBe("Hello!");
    expect(inference).toHaveBeenCalledTimes(4);
    await save({ ...config, enabled: false });
    expect((await app.inject(window + "&translate=cs")).statusCode).not.toBe(
      200,
    );
    expect(inference).toHaveBeenCalledTimes(4);
  });
  it("skips forced-only sources and aborts active inference on grant revocation", async () => {
    const { app, grant, info, inference } = await setup(false);
    await app.inject({ method: "PUT", url, payload: config });
    info.subtitleTracks.push({ ...embedded, language: "eng", forced: true });
    expect(
      (await app.inject(grant() + "/manifest")).json().subtitleTranslation,
    ).toBeUndefined();
    info.subtitleTracks[0]!.forced = false;
    const base = grant();
    await app.inject(base + "/manifest");
    inference
      .mockResolvedValueOnce(localModel())
      .mockImplementationOnce(
        async (_url, { signal }) =>
          new Promise((_resolve, reject) =>
            signal.addEventListener(
              "abort",
              () => reject(new Error("cancelled")),
              { once: true },
            ),
          ),
      );
    const request = app
      .inject(base + "/subtitles/3/window?startMs=0&translate=cs")
      .then((response) => response.statusCode);
    await vi.waitFor(() => expect(inference).toHaveBeenCalledTimes(2));
    await app.inject({ method: "DELETE", url: base });
    expect(await request).not.toBe(200);
    expect(inference.mock.calls[1]![1].signal.aborted).toBe(true);
    expect(inference).toHaveBeenCalledTimes(2);
  });
  it("never passes cues to an Ollama alias for a remote model", async () => {
    const { app, grant, info, inference } = await setup(false);
    info.subtitleTracks.push({ ...embedded, language: "eng" });
    await app.inject({ method: "PUT", url, payload: config });
    const base = grant();
    await app.inject(base + "/manifest");
    inference.mockResolvedValueOnce(
      Response.json({
        model_info: { "general.architecture": "qwen35" },
        remote_host: "https://example.com",
      }),
    );
    expect(
      (await app.inject(base + "/subtitles/3/window?startMs=0&translate=cs"))
        .statusCode,
    ).toBe(502);
    expect(inference).toHaveBeenCalledOnce();
    expect(inference.mock.calls[0]![0]).toMatch(/\/api\/show$/);
    expect(JSON.parse(inference.mock.calls[0]![1].body!)).toEqual({
      model: config.model,
    });
  });
  it("prefers real subtitles and preserves external originals on a bad model response", async () => {
    const { app, grant, inference, set, fetch } = await setup();
    await app.inject({ method: "PUT", url, payload: config });
    expect(
      (await app.inject(grant() + "/manifest")).json().subtitleTranslation,
    ).toBeUndefined();
    set({ autoFindSubtitles: true }, "de");
    const base = grant();
    const plan = (await app.inject(base + "/manifest")).json()
      .subtitleTranslation;
    expect(plan).toMatchObject({ from: "en", to: "de" });
    const path =
      base +
      "/subtitles/external/" +
      plan.trackId.slice(9) +
      "/window?startMs=0";
    fetch.mockResolvedValueOnce(
      new Response(
        "<response><status>OK</status><name>Film.2020.en.srt</name><type>srt</type><size>400</size><available>1</available><password>0</password><copyrighted>0</copyrighted></response>",
      ),
    );
    inference
      .mockResolvedValueOnce(localModel())
      .mockImplementation(async () => answer([]));
    expect((await app.inject(path + "&translate=de")).statusCode).toBe(502);
    expect(inference).toHaveBeenCalledTimes(3);
    expect((await app.inject(path)).statusCode).toBe(200);
  });
});

describe("optional subtitle services", () => {
  it("keeps subtitle and video accounts and their install states independent", async () => {
    const { app, secrets, state, bundle, grant, fetch } = await setup(false);
    const id = "webshare-subtitles";
    const form = {
      method: "POST" as const,
      url: "/api/v1/integrations/" + id + "/connect",
      payload: { username: "test", password: "only-for-login" },
    };
    expect((await app.inject(form)).statusCode).toBe(404);
    expect(
      (await app.inject(grant() + "/manifest")).json().externalSubtitleTracks,
    ).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    await bundle(id);
    fetch
      .mockResolvedValueOnce(
        new Response(
          "<response><status>OK</status><salt>salt</salt></response>",
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          "<response><status>OK</status><token>subtitle-only</token></response>",
        ),
      );
    const login = await app.inject(form);
    expect(login.json()).toMatchObject({ ok: true, integrationId: id });
    expect(login.body).not.toMatch(/subtitle-only|only-for-login/);
    await bundle("webshare", false);
    expect(
      await secrets.has(accountSecretKey("local", WEBSHARE_WST_SECRET_KEY)),
    ).toBe(false);
    expect(state.isConfigured(id, "default")).toBe(true);
    const lookup = await app.inject(grant("local-files") + "/manifest");
    expect(lookup.json().externalSubtitleTracks[0].filename).toBe(subtitle);
    expect(new URLSearchParams(fetch.mock.calls[2]![1].body).get("wst")).toBe(
      "subtitle-only",
    );
    await bundle("webshare");
    await secrets.set(
      accountSecretKey("local", WEBSHARE_WST_SECRET_KEY),
      "media-login",
    );
    await bundle(id, false);
    expect(
      await secrets.has(
        accountSecretKey("local", WEBSHARE_SUBTITLES_SECRET_KEY),
      ),
    ).toBe(false);
    expect(
      await secrets.get(accountSecretKey("local", WEBSHARE_WST_SECRET_KEY)),
    ).toBe("media-login");
    expect(
      (await app.inject(grant() + "/manifest")).json().externalSubtitleTracks,
    ).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("validates the key before saving it, hides it and removes it on uninstall", async () => {
    const { app, secrets, bundle, fetch, connect } = await setup(false);
    expect((await connect()).statusCode).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
    await bundle("opensubtitles");
    fetch.mockResolvedValueOnce(new Response("denied", { status: 403 }));
    expect((await connect()).statusCode).toBe(401);
    const key = accountSecretKey("local", OPENSUBTITLES_SECRET_KEY);
    expect(await secrets.has(key)).toBe(false);
    fetch.mockResolvedValueOnce(Response.json({ data: [] }));
    const ok = await connect();
    expect(ok.json()).toMatchObject({
      ok: true,
      integrationId: "opensubtitles",
    });
    expect(await secrets.get(key)).toBe("test-secret-key");
    expect(
      ok.body +
        (await app.inject("/api/v1/plugins")).body +
        (await app.inject("/api/v1/integrations")).body,
    ).not.toContain("test-secret-key");
    expect(fetch.mock.calls[1]![0]).toBe(
      apiRoot + "subtitles?languages=cs&query=streamerai",
    );
    await bundle("opensubtitles", false);
    expect(await secrets.has(key)).toBe(false);
  });
  it("ranks the matching release, keeps other cuts manual and downloads only an authorized file", async () => {
    const { app, grant, fetch, enableOpen } = await setup(false);
    await enableOpen();
    const data = [
      result("cs", "Film.2020.Extra", 2020, 15),
      result("sk"),
      result("cs", "Film.2020", 2021),
      { attributes: { ...result().attributes, foreign_parts_only: true } },
      { attributes: { ...result().attributes, machine_translated: true } },
      result(),
    ];
    fetch.mockResolvedValueOnce(Response.json({ data }));
    const base = grant("local-files");
    const manifest = await app.inject(base + "/manifest");
    expect(manifest.statusCode).toBe(200);
    const tracks = PlaybackMediaInfoSchema.parse(
      manifest.json(),
    ).externalSubtitleTracks!;
    expect(tracks.map((t) => t.matchType)).toEqual(["exact", "fuzzy"]);
    expect(manifest.body).not.toMatch(
      /test-secret-key|9876543|private-media-id/,
    );
    expect(fetch.mock.calls[0]![0]).toBe(
      apiRoot + "subtitles?languages=cs&query=film&type=movie&year=2020",
    );
    expect(fetch.mock.calls[0]![1].headers).toMatchObject({
      "Api-Key": "test-secret-key",
      "User-Agent": expect.stringMatching(/^StreamerAI v/),
    });
    await app.inject(base + "/manifest");
    expect(fetch).toHaveBeenCalledOnce();
    const read = (fileId: string) =>
      app.inject(base + "/subtitles/external/" + fileId + "/window?startMs=0");
    expect((await read("9876543")).statusCode).toBe(404);
    fetch
      .mockResolvedValueOnce(
        Response.json({
          link: "https://www.opensubtitles.com/download/private",
        }),
      )
      .mockResolvedValueOnce(
        new Response("1\n00:00:02,000 --> 00:00:04,000\nAhoj!\n"),
      );
    const subtitles = await read(tracks[0]!.fileId);
    expect(subtitles.json().cues[0].text).toBe("Ahoj!");
    expect(fetch.mock.calls[1]![0]).toBe(apiRoot + "download");
    expect(JSON.parse(fetch.mock.calls[1]![1].body!)).toEqual({
      file_id: 9876543,
      sub_format: "srt",
    });
    expect(fetch.mock.calls[2]![1].headers).not.toHaveProperty("Api-Key");
    await read(tracks[0]!.fileId);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("requires the requested season and episode even when release names match", async () => {
    const { app, grant, fetch, enableOpen } = await setup(false);
    await enableOpen("series");
    const release = "Film.S02E03";
    const episode = (season: number, number: number, fileId: number) => ({
      attributes: {
        ...result("cs", release, 2021, fileId).attributes,
        feature_details: {
          parent_title: "Film",
          year: 2021,
          season_number: season,
          episode_number: number,
        },
      },
    });
    fetch.mockResolvedValueOnce(
      Response.json({
        data: [episode(1, 3, 101), episode(2, 2, 102), episode(2, 3, 103)],
      }),
    );
    const base = grant("hellspy", release + ".mkv", {
      seasonNumber: 2,
      episodeNumber: 3,
    });
    const manifest = await app.inject(base + "/manifest");
    expect(manifest.json().externalSubtitleTracks).toMatchObject([
      { matchType: "exact" },
    ]);
    expect(fetch.mock.calls[0]![0]).toBe(
      apiRoot +
        "subtitles?episode_number=3&languages=cs&query=film&season_number=2&type=episode",
    );
  });
  it("stores installed subtitle services independently of network storage", async () => {
    const { database, bundle } = await setup(false);
    const network = "server.plugins.installed-network.v1";
    const subtitles = "server.plugins.installed-subtitles.v1";
    database.settings.set(network, ["ftp"]);
    await bundle("opensubtitles");
    await bundle("webshare-subtitles");
    expect(database.settings.get(subtitles)).toEqual([
      "opensubtitles",
      "webshare-subtitles",
    ]);
    await bundle("opensubtitles", false);
    expect(database.settings.get(subtitles)).toEqual(["webshare-subtitles"]);
    expect(database.settings.get(network)).toEqual(["ftp"]);
  });
  it("only requests missing languages after Webshare, including a later audio change", async () => {
    const { app, grant, fetch, enableOpen, info, set } = await setup();
    await enableOpen();
    info.audioTracks.push({ ...audio, language: "cs", streamIndex: 2 });
    set({ autoFindSubtitles: true, primaryAudioSubtitleLanguage: "de" });
    info.subtitleTracks.push({ ...embedded, language: "deu" });
    const base = grant() + "/manifest";
    await app.inject(base);
    expect(fetch).not.toHaveBeenCalled();
    await app.inject(base + "?audioStreamIndex=1");
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]![0]).toMatch(/similar_files/);
    set({ autoFindSubtitles: true, primaryAudioSubtitleLanguage: "fr" });
    fetch.mockResolvedValueOnce(
      new Response("<response><status>OK</status></response>"),
    );
    fetch.mockResolvedValueOnce(Response.json({ data: [result("fr")] }));
    const switched = await app.inject(base + "?audioStreamIndex=2");
    expect(switched.json().externalSubtitleTracks[0].language).toBe("fr");
    expect(fetch.mock.calls.at(-1)![0]).toContain("languages=fr");
  });
  it("rejects foreign download URLs and guards the quota when rate limited", async () => {
    const { app, grant, fetch, enableOpen } = await setup(false);
    await enableOpen();
    const base = grant();
    fetch.mockResolvedValueOnce(Response.json({ data: [result()] }));
    const [track] = (await app.inject(base + "/manifest")).json()
      .externalSubtitleTracks;
    fetch.mockResolvedValueOnce(
      Response.json({ link: "https://www.opensubtitles.com.example.net/leak" }),
    );
    expect(
      (
        await app.inject(
          base + "/subtitles/external/" + track.fileId + "/window?startMs=0",
        )
      ).statusCode,
    ).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "retry-after": "60" } }),
    );
    for (let i = 0; i < 2; i++)
      expect(
        (await app.inject(grant() + "/manifest")).json().externalSubtitleTracks,
      ).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe("automatic Webshare subtitle lookup", () => {
  it("searches by title and year, ranks the preferred language and downloads only an authorized selection", async () => {
    const { app, grant, info, fetch } = await setup();
    info.subtitleTracks.push({ ...embedded, forced: true });
    const base = grant("local-files", "Film.2020.1080p.mkv");
    const response = await app.inject(base + "/manifest");
    const tracks = PlaybackMediaInfoSchema.parse(
      response.json(),
    ).externalSubtitleTracks!;
    expect(tracks[0]).toMatchObject({
      language: "cs",
      filename: subtitle,
      forced: false,
      fileId: expect.stringMatching(/^sub_/),
    });
    expect(tracks).toHaveLength(4);
    expect(response.body).not.toMatch(/private|secret-link|Film.2021/);
    expect(fetch).toHaveBeenCalledOnce();
    const parameters = new URLSearchParams(fetch.mock.calls[0]![1].body);
    expect(fetch.mock.calls[0]![0]).toMatch(/\/search\/$/);
    expect(parameters.get("what")).toBe("film 2020");
    expect(parameters.has("category")).toBe(false);
    expect(parameters.get("sort")).toBe("smallest");
    expect(parameters.get("wst")).toBe("private-wst");
    expect(parameters.toString()).not.toContain("private-media-id");
    const window = (fileId: string) =>
      app.inject(base + "/subtitles/external/" + fileId + "/window?startMs=0");
    expect((await window("private-czech-id")).statusCode).toBe(404);
    expect(fetch).toHaveBeenCalledOnce();
    const result = await window(tracks[0]!.fileId);
    expect(result.json().cues).toEqual([
      { startMs: 2000, endMs: 4000, text: "Ahoj" },
    ]);
    expect(new URLSearchParams(fetch.mock.calls[1]![1].body).get("ident")).toBe(
      "private-czech-id",
    );
    await window(tracks[0]!.fileId);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(result.body).not.toContain("secret-link");
  });

  it("skips complete embedded tracks, Off, unknown audio, disconnected accounts and unsafe filenames", async () => {
    const { app, grant, info, fetch, set, state } = await setup();
    const skip = async (path: string) => {
      const response = await app.inject(path + "/manifest");
      expect(response.statusCode).toBe(200);
      expect(response.json().externalSubtitleTracks).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    };
    info.subtitleTracks.push(embedded);
    await skip(grant());
    info.subtitleTracks.length = 0;
    set({ secondaryAudioSubtitleLanguage: "off" });
    await skip(grant());
    set({ autoFindSubtitles: true }, "off");
    await skip(grant());
    set({ autoFindSubtitles: true });
    info.audioTracks = [{ ...audio, language: "und" }];
    await skip(grant());
    info.audioTracks = [audio];
    await skip(grant("local-files", "private/Film.2020.mkv"));
    await skip(grant("local-files", "Film?key=private.mkv"));
    await state.delete("webshare-subtitles");
    await skip(grant("local-files"));
  });

  it("defers lookup until switching to secondary audio and shares one search across requests", async () => {
    const { app, grant, info, fetch, probe } = await setup();
    info.audioTracks.push({ ...audio, language: "cze", streamIndex: 2 });
    const base = grant() + "/manifest";
    expect((await app.inject(base)).json().subtitleLookup).toBe(
      "audio-and-manual",
    );
    expect((await app.inject(base + "?audioStreamIndex=99")).statusCode).toBe(
      400,
    );
    expect(fetch).not.toHaveBeenCalled();
    const responses = await Promise.all(
      [1, 2].map(() => app.inject(base + "?audioStreamIndex=1")),
    );
    for (const result of responses)
      expect(result.json().externalSubtitleTracks[0].filename).toBe(subtitle);
    expect(fetch).toHaveBeenCalledOnce();
    expect(probe).toHaveBeenCalledOnce();
  });

  it("falls back to a general search when similar_files omits the subtitles group", async () => {
    const { app, grant, fetch } = await setup();
    fetch.mockResolvedValueOnce(
      new Response(
        "<response><status>OK</status><similar></similar></response>",
      ),
    );
    const base = grant() + "/manifest";
    const first = (await app.inject(base)).json().externalSubtitleTracks;
    expect(first[0].filename).toBe(subtitle);
    expect((await app.inject(base)).json().externalSubtitleTracks).toEqual(
      first,
    );
    expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      "/api/similar_files/",
      "/api/search/",
    ]);
  });

  it("re-ranks cached tracks after an audio switch when the first 20 hid the new language", async () => {
    const { app, grant, info, fetch, set } = await setup();
    set({ autoFindSubtitles: true, primaryAudioSubtitleLanguage: "sk" });
    info.audioTracks.push({ ...audio, language: "ces", streamIndex: 2 });
    const files = Array.from({ length: 20 }, (_, i) =>
      item(`sk-${i}`, "Film.2020.sk.srt"),
    ).join("");
    fetch.mockResolvedValueOnce(
      new Response(
        `<response><status>OK</status>${files}${item("cs", subtitle)}</response>`,
      ),
    );
    const base = grant("local-files") + "/manifest";
    const first = (await app.inject(base)).json();
    expect(first.subtitleLookup).toBe("audio");
    const tracks = PlaybackMediaInfoSchema.parse(first).externalSubtitleTracks!;
    expect(tracks).toHaveLength(20);
    expect(tracks.every((track) => track.language === "sk")).toBe(true);
    const switched = (await app.inject(base + "?audioStreamIndex=1")).json();
    expect(switched.externalSubtitleTracks[0].language).toBe("cs");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    ["S02E07", "07"],
    ["S02.E107", "107"],
  ] as const)(
    "matches %s across episode naming conventions without sending the release or another provider's ID",
    async (marker, number) => {
      const { app, grant, fetch } = await setup();
      const expected = `Show.2x${number}.cz.srt`;
      fetch.mockResolvedValueOnce(
        new Response(`<response><status>OK</status>
      ${item("wrong", "Show.S02E06.cz.srt")}${item("right", expected)}
    </response>`),
      );
      const response = await app.inject(
        grant("hellspy", `Show.${marker}.1080p.mkv`) + "/manifest",
      );
      expect(response.json().externalSubtitleTracks).toMatchObject([
        { filename: expected },
      ]);
      expect(
        new URLSearchParams(fetch.mock.calls[0]![1].body).get("what"),
      ).toBe(`show S02E${number}`);
    },
  );

  it("honours an explicit title override and rechecks the connection before download", async () => {
    const { app, grant, fetch, set, state } = await setup();
    set({ autoFindSubtitles: false }, "sk");
    const base = grant();
    const [track] = (await app.inject(base + "/manifest")).json()
      .externalSubtitleTracks;
    expect(track.language).toBe("sk");
    await state.delete("webshare-subtitles");
    const response = await app.inject(
      base + "/subtitles/external/" + track.fileId + "/window?startMs=0",
    );
    expect(response.statusCode).toBe(502);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("can still search by title after manually browsing related files for the primary audio", async () => {
    const { app, grant, info, fetch } = await setup();
    info.audioTracks.push({ ...audio, language: "ces", streamIndex: 2 });
    fetch.mockResolvedValueOnce(
      new Response(
        `<response><status>OK</status><subtitles>${item("english", "Film.2020.en.srt")}</subtitles></response>`,
      ),
    );
    const base = grant() + "/manifest";
    const menu = (await app.inject(base + "?subtitles=manual")).json();
    expect(menu.subtitleLookup).toBe("audio");
    expect(menu.externalSubtitleTracks).toMatchObject([{ language: "en" }]);
    const switched = (await app.inject(base + "?audioStreamIndex=1")).json();
    expect(switched.externalSubtitleTracks[0].language).toBe("cs");
    expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      "/api/similar_files/",
      "/api/search/",
    ]);
  });

  it("cancels the metadata request on grant revocation without starting the fallback", async () => {
    const { app, grant, fetch } = await setup();
    const base = grant();
    fetch.mockImplementationOnce(
      async (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    );
    const manifest = app
      .inject(base + "/manifest")
      .then((response) => response.statusCode);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    await app.inject({ method: "DELETE", url: base });
    expect(await manifest).toBe(404);
    expect(fetch.mock.calls[0]![1].signal.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("keeps manual suggestions scoped to the issuing service and isolates provider failure", async () => {
    const { app, grant, fetch, set } = await setup();
    set({ secondaryAudioSubtitleLanguage: "off" });
    const manual = "/manifest?subtitles=manual";
    expect(
      (await app.inject(grant("local-files") + manual)).json()
        .externalSubtitleTracks,
    ).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    expect(
      (await app.inject(grant() + manual)).json().externalSubtitleTracks,
    ).toHaveLength(4);
    set({ autoFindSubtitles: true });
    fetch.mockRejectedValue(new Error("offline"));
    const response = await app.inject(grant() + "/manifest");
    expect(response.statusCode).toBe(200);
    expect(response.json().externalSubtitleTracks).toEqual([]);
  });
});

it("uses household lookup rather than the legacy profile switch and allows manual lookup when disabled", async () => {
  const { app, grant, fetch, set } = await setup();
  const url = "/api/v1/admin/subtitle-lookup";
  expect((await app.inject(url)).json()).toEqual({
    enabled: true,
    local: true,
    folders: [],
  });
  set({ autoFindSubtitles: false });
  expect(
    (await app.inject(grant() + "/manifest")).json().externalSubtitleTracks,
  ).toHaveLength(4);
  fetch.mockClear();
  expect(
    (await app.inject({ method: "PUT", url, payload: { enabled: false } }))
      .statusCode,
  ).toBe(200);
  const base = grant() + "/manifest";
  expect((await app.inject(base)).json().externalSubtitleTracks).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
  expect(
    (await app.inject(base + "?subtitles=manual")).json()
      .externalSubtitleTracks,
  ).toHaveLength(4);
});
it.each([true, false])(
  "revokes local subtitle access on disconnect or folder removal (disconnect: %s)",
  async (disconnect) => {
    const { app, dir, grant, fetch, database } = await setup();
    database.settings.set("server.subtitle-lookup", { local: false });
    const url = "/api/v1/admin/subtitle-lookup";
    expect((await app.inject(url)).json().local).toBe(false);
    const set = (folders: string[]) =>
      app.inject({ method: "PUT", url, payload: { folders } });
    await writeFile(
      join(dir, subtitle),
      "1\n00:00:02,000 --> 00:00:04,000\nMístní\n",
    );
    await writeFile(join(dir, "Film.2021.srt"), "wrong year");
    expect((await set(["../not-allowed"])).statusCode).toBe(400);
    expect((await set([dir])).statusCode).toBe(200);
    const base = grant();
    const response = await app.inject(base + "/manifest");
    expect(response.body).not.toContain(dir);
    const [track] = response.json().externalSubtitleTracks;
    expect(track).toMatchObject({ filename: subtitle, language: "cs" });
    expect(fetch).not.toHaveBeenCalled();
    const path =
      base + "/subtitles/external/" + track.fileId + "/window?startMs=0";
    expect((await app.inject(path)).json().cues[0].text).toBe("Místní");
    if (disconnect) {
      const disconnected = await app.inject({
        method: "PUT",
        url,
        payload: { local: false, folders: [dir] },
      });
      expect(disconnected.json()).toMatchObject({
        local: false,
        folders: [dir],
      });
    } else await set([]);
    expect(
      (
        await app.inject(
          base +
            "/subtitles/external/" +
            track.fileId +
            "/window?startMs=60000",
        )
      ).statusCode,
    ).not.toBe(200);
  },
);
