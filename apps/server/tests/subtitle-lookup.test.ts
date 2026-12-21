import { afterEach, describe, expect, it, vi } from "vitest";
import { openStreamerDatabase } from "@streamer-ai/database";
import {
  PlaybackMediaInfoSchema,
  type PlaybackPreferences,
} from "@streamer-ai/contracts";
import { createApp } from "../src/app.js";
import { InMemoryPlaybackTicketStore } from "../src/services/playback-ticket-store.js";
import { NonPersistentMemoryIntegrationStateStore } from "../src/stores/integration-state-store.js";
import { NonPersistentMemorySecretStore } from "../src/stores/secret-store.js";
import { WEBSHARE_WST_SECRET_KEY } from "../src/stores/account-integrations.js";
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

async function setup() {
  const database = openStreamerDatabase({ filename: ":memory:" });
  const tickets = new InMemoryPlaybackTicketStore();
  const state = new NonPersistentMemoryIntegrationStateStore();
  const secrets = new NonPersistentMemorySecretStore();
  await state.set({
    integrationId: "webshare",
    configured: true,
    status: "connected",
    updatedAt: new Date().toISOString(),
  });
  await secrets.set(WEBSHARE_WST_SECRET_KEY, "private-wst");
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
  const app = createApp({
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
      subtitle: vi.fn(),
    },
  });
  close.push(async () => {
    await app.close();
    database.close();
  });
  await app.ready();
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
  const grant = (providerId = "webshare", sourceFilename = "Film.2020.mkv") =>
    tickets.issue({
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
  return { app, set, grant, info, probe, fetch, state };
}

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
    set({ autoFindSubtitles: false });
    await skip(grant());
    set({ autoFindSubtitles: true }, "off");
    await skip(grant());
    set({ autoFindSubtitles: true });
    info.audioTracks = [{ ...audio, language: "und" }];
    await skip(grant());
    info.audioTracks = [audio];
    await skip(grant("local-files", "private/Film.2020.mkv"));
    await skip(grant("local-files", "Film?key=private.mkv"));
    await state.delete("webshare");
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
    await state.delete("webshare");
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
    set({ autoFindSubtitles: false });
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
