import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type {
  CatalogTitle,
  PlaybackGrant,
  PlaybackMediaInfo,
  PlaybackPreferences,
  SeriesEpisodeDetail,
} from "@streamer-ai/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamerApi } from "../api/client";
import { DEFAULT_PLAYBACK_PREFERENCES } from "../playback-preferences";
import { VideoPlayer } from "./VideoPlayer";

const baseTitle: CatalogTitle = {
  id: "sai:tmdb:movie:42",
  kind: "movie",
  title: "Example",
  originalTitle: null,
  year: 2024,
  synopsis: "",
  posterUrl: null,
  backdropUrl: null,
  accentColor: "#334455",
  genres: [],
  ratings: [],
  matchPercent: null,
  availability: "available",
  availabilityProvider: "webshare",
  availabilityCheckedAt: "2026-10-04T08:00:00.000Z",
  formats: [
    {
      label: "1080p",
      container: "mkv",
      resolution: "1080p",
      videoCodec: "H.264",
      audioLanguages: ["en"],
      subtitleLanguages: ["cs"],
    },
  ],
  seriesCoverage: null,
  metadataProvider: "tmdb",
  metadataValidatedAt: "2026-10-04T08:00:00.000Z",
  inLibrary: false,
  progressPercent: null,
};

const grant: PlaybackGrant = {
  grantId: "test-grant",
  titleId: baseTitle.id,
  providerId: "webshare",
  variantId: "variant-1",
  url: "/api/v1/playback/grants/test-grant",
  supportsHttpRange: true,
  expiresAt: "2026-10-04T09:00:00.000Z",
  embeddedSubtitles: [],
};

const manifest: PlaybackMediaInfo = {
  durationSeconds: 120,
  videoCodec: "h264",
  videoPixelFormat: "yuv420p",
  audioTracks: [
    {
      streamIndex: 2,
      codec: "eac3",
      channels: 6,
      channelLayout: "5.1(side)",
      language: "en",
      title: "English 5.1",
    },
  ],
  subtitleTracks: [
    {
      streamIndex: 3,
      codec: "subrip",
      language: "cs",
      title: "Czech",
    },
  ],
};

function subtitleWindow(
  startMs: number,
  cues: Array<{ startMs: number; endMs: number; text: string }> = [],
  trackId = "embedded:3",
) {
  return { trackId, startMs, endMs: startMs + 120_000, cues };
}

function api(overrides: Partial<StreamerApi> = {}): StreamerApi {
  return {
    getPlaybackManifest: vi.fn().mockResolvedValue(manifest),
    getTitleDetail: vi.fn().mockResolvedValue({
      title: baseTitle,
      series: null,
      related: [],
    }),
    savePlaybackProgress: async () => undefined,
    closePlayback: async () => undefined,
    ...overrides,
  } as unknown as StreamerApi;
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(
    () => undefined,
  );
});

afterEach(() => {
  Reflect.deleteProperty(HTMLMediaElement.prototype, "setSinkId");
  Reflect.deleteProperty(navigator, "getGamepads");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("VideoPlayer output and episode flow", () => {
  it("adjusts volume with the wheel without stealing zoom or menu scrolling", async () => {
    const { container } = render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{ ...DEFAULT_PLAYBACK_PREFERENCES, defaultVolume: 35 }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const subtitles = await screen.findByRole("button", { name: "Subtitles" });
    const video = container.querySelector("video")!;
    expect(fireEvent.wheel(video, { deltaY: -100 })).toBe(false);
    expect(video.volume).toBe(0.4);
    fireEvent.wheel(video, { deltaY: 100 });
    expect(video.volume).toBe(0.35);
    fireEvent.wheel(video, { deltaY: -100, ctrlKey: true });
    fireEvent.wheel(video, { deltaX: 100, deltaY: 0 });
    fireEvent.click(subtitles);
    fireEvent.wheel(container.querySelector(".video-player__menu")!, {
      deltaY: 100,
    });
    expect(video.volume).toBe(0.35);
  });

  it("only starts transcription on the teal bolt and displays partial captions before completion", async () => {
    const encoder = new TextEncoder();
    let events!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        events = controller;
      },
    });
    const post = vi.fn().mockResolvedValue(new Response(stream));
    vi.stubGlobal("fetch", post);
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            subtitleTracks: [],
            transcription: "ready",
          }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subtitles" }));
    const bolt = await screen.findByRole("button", {
      name: /Generate subtitles/,
    });
    expect(bolt.querySelector(".video-player__audio-bolt")).not.toBeNull();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(bolt);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        grant.url + "/subtitles/transcribe",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ audioStreamIndex: 2 }),
        }),
      ),
    );
    const chunk = encoder.encode(
      JSON.stringify({
        type: "progress",
        through: 30,
        cues: [{ start: 0, end: 10, text: "Ahoj světe!" }],
      }) + "\n",
    );
    events.enqueue(chunk.slice(0, 20));
    events.enqueue(chunk.slice(20));
    expect(await screen.findByText("Ahoj světe!")).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Transcribing\.\.\..*25%/ }),
    ).toHaveAttribute("aria-busy", "true");
    const audioBolt = document.querySelector(
      ".video-player__subtitle-toggle .video-player__audio-bolt",
    );
    expect(audioBolt).toHaveAttribute("data-active", "true");
    events.enqueue(
      encoder.encode('{"type":"translation","texts":["Hello world!"]}\n'),
    );
    expect(await screen.findByText("Hello world!")).toBeVisible();
    events.enqueue(encoder.encode('{"type":"complete"}\n'));
    events.close();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Subtitles" })).toHaveAttribute(
        "aria-busy",
        "false",
      ),
    );
    expect(audioBolt).not.toHaveAttribute("data-active");
    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    fireEvent.click(screen.getByRole("button", { name: "Off" }));
    expect(screen.queryByText("Ahoj světe!")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: /Generated subtitles AI transcription/,
      }),
    );
    expect(await screen.findByText("Ahoj světe!")).toBeVisible();
    expect(post).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    post.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: "progress",
          through: 20,
          cues: [{ start: 0, end: 10, text: "Updated transcript" }],
        }) + '\n{"type":"complete"}\n',
      ),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Regenerate subtitles/ }),
    );
    expect(await screen.findByText("Updated transcript")).toBeVisible();
    expect(post).toHaveBeenLastCalledWith(
      grant.url + "/subtitles/transcribe",
      expect.objectContaining({
        body: JSON.stringify({ audioStreamIndex: 2, mode: "regenerate" }),
      }),
    );
  });

  it("switches to the saved translated SRT automatically after generation", async () => {
    const post = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          '{"type":"progress","through":30,"cues":[{"start":0,"end":10,"text":"Original"}]}\n{"type":"translation","texts":["Překlad"]}\n{"type":"complete"}\n',
        ),
      )
      .mockResolvedValueOnce(
        Response.json([{ startMs: 0, endMs: 10000, text: "Hotový překlad" }]),
      );
    vi.stubGlobal("fetch", post);
    const initial = { ...manifest, subtitleTracks: [], transcription: "ready" };
    const getPlaybackManifest = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue({
        ...initial,
        savedTranscriptions: [2],
        subtitleTranslation: {
          trackId: "saved",
          storage: "saved",
          from: "en",
          to: "cs",
        },
      });
    render(
      <VideoPlayer
        api={api({ getPlaybackManifest })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subtitles" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Generate subtitles/ }),
    );
    expect(await screen.findByText("Hotový překlad")).toBeVisible();
    expect(post).toHaveBeenCalledTimes(2);
  });
  it("offers the orange bolt after the teal transcription completes without restarting playback", async () => {
    const post = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: "progress",
            through: 30,
            cues: [{ start: 0, end: 10, text: "Original" }],
          }) + '\n{"type":"complete"}\n',
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          trackId: "transcribed:2:abc",
          startMs: 0,
          endMs: 30000,
          cues: [{ startMs: 0, endMs: 10000, text: "Překlad" }],
        }),
      );
    vi.stubGlobal("fetch", post);
    const initial = { ...manifest, subtitleTracks: [], transcription: "ready" };
    const getPlaybackManifest = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue({
        ...initial,
        savedTranscriptions: [2],
        subtitleTranslation: {
          trackId: "transcribed:2:abc",
          from: "en",
          to: "cs",
          manualOnly: true,
        },
      });
    render(
      <VideoPlayer
        api={api({ getPlaybackManifest })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subtitles" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Generate subtitles/ }),
    );
    expect(await screen.findByText("Original")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    const translate = await screen.findByRole("button", {
      name: /AI translation/,
    });
    expect(post).toHaveBeenCalledOnce();
    fireEvent.click(translate);
    expect(await screen.findByText("Překlad")).toBeVisible();
    expect(post).toHaveBeenLastCalledWith(
      expect.stringContaining(
        "/subtitles/generated/transcribed%3A2%3Aabc/window?translate=cs",
      ),
      expect.anything(),
    );
  });

  it("offers a saved transcription without starting the model or overriding Off", async () => {
    const post = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          type: "progress",
          through: 20,
          cues: [{ start: 0, end: 10, text: "Saved caption" }],
        }) + '\n{"type":"complete"}\n',
      ),
    );
    vi.stubGlobal("fetch", post);
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi
            .fn()
            .mockResolvedValue({ ...manifest, savedTranscriptions: [2] }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          secondaryAudioSubtitleLanguage: "off",
        }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subtitles" }));
    expect(post).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: /Regenerate subtitles/ }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: /Generated subtitles.*Saved on server/,
      }),
    );
    expect(await screen.findByText("Saved caption")).toBeVisible();
    expect(post).toHaveBeenCalledWith(
      grant.url + "/subtitles/transcribe",
      expect.objectContaining({
        body: JSON.stringify({ audioStreamIndex: 2, mode: "saved" }),
      }),
    );
  });

  it("cancels the audio request and ignores late captions", async () => {
    let signal!: AbortSignal;
    let resolve!: (value: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url, opts) => {
        signal = opts.signal;
        return new Promise<Response>((done) => {
          resolve = done;
        });
      }),
    );
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            subtitleTracks: [],
            transcription: "ready",
          }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subtitles" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Generate subtitles/ }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /Transcribing/ }),
    );
    expect(
      screen
        .getByRole("button", { name: /Cancel transcription/ })
        .querySelector("svg"),
    ).toHaveAttribute("data-active", "true");
    fireEvent.click(
      await screen.findByRole("button", { name: /Cancel transcription/ }),
    );
    expect(
      document.querySelector(".video-player__audio-bolt[data-active]"),
    ).toBeNull();
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(new Response('{"type":"failed"}\n')));
    expect(screen.queryByText(/Audio transcription failed/)).toBeNull();
  });

  it("hides transcription if subtitles already exist", async () => {
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi
            .fn()
            .mockResolvedValue({ ...manifest, transcription: "ready" }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subtitles" }));
    expect(
      await screen.findByRole("button", { name: "Czech Embedded" }),
    ).toBeVisible();
    expect(screen.queryByText(/Generate subtitles/)).toBeNull();
  });

  it("starts agent translation only via the bolt in Subtitles", async () => {
    let finish!: (response: Response) => void;
    const fetchWindow = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchWindow);
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            subtitleTracks: [
              {
                ...manifest.subtitleTracks[0],
                language: "en",
                title: "English",
              },
            ],
            subtitleTranslation: {
              trackId: "embedded:3",
              from: "en",
              to: "cs",
              manualOnly: true,
              agent: "codex",
            },
          }),
        })}
        profileId="default"
        title={baseTitle}
        grant={{ ...grant, titleLanguages: { audio: "en", subtitles: "cs" } }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subtitles" }));
    const bolt = await screen.findByRole("button", {
      name: /AI translation.*codex/,
    });
    expect(bolt.querySelector("svg")).not.toBeNull();
    expect(bolt).toHaveAttribute("aria-pressed", "false");
    expect(bolt.querySelector("svg")).not.toHaveAttribute("data-active");
    expect(fetchWindow).not.toHaveBeenCalled();
    fireEvent.click(bolt);
    await waitFor(() =>
      expect(fetchWindow).toHaveBeenCalledWith(
        expect.stringContaining(
          "/subtitles/3/window?translate=cs&agent=codex&startMs=0&durationMs=30000",
        ),
        expect.anything(),
      ),
    );
    const toggle = screen.getByRole("button", { name: "Transcribing..." });
    const indicator = toggle.querySelector(".video-player__translation-bolt");
    expect(indicator).toHaveAttribute("data-active", "true");
    fireEvent.click(toggle);
    const menuBolt = screen
      .getByRole("button", { name: /AI translation/ })
      .querySelector("svg");
    expect(menuBolt).toHaveAttribute("data-active", "true");
    await act(async () =>
      finish(Response.json({ ...subtitleWindow(0), endMs: 30000 })),
    );
    expect(indicator).not.toHaveAttribute("data-active");
    expect(menuBolt).not.toHaveAttribute("data-active");
    expect(toggle).toHaveTextContent("Transcribing...");
    fireEvent.click(screen.getByRole("button", { name: "Off" }));
    expect(screen.getByRole("button", { name: "Subtitles" })).toBeVisible();
  });
  it("clears the transcription label after all translation windows finish", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (finish = resolve))),
    );
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            durationSeconds: 30,
            subtitleTranslation: {
              trackId: "embedded:3",
              from: "en",
              to: "cs",
              manualOnly: true,
            },
          }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subtitles" }));
    fireEvent.click(screen.getByRole("button", { name: /AI translation/ }));
    expect(
      await screen.findByRole("button", { name: "Transcribing..." }),
    ).toBeVisible();
    await act(async () =>
      finish(Response.json({ ...subtitleWindow(0), endMs: 30000 })),
    );
    expect(screen.getByRole("button", { name: "Subtitles" })).toBeVisible();
  });
  it("starts at the playhead, skips completed windows and wraps to the beginning", async () => {
    const order: number[] = [];
    const request = vi.fn(async (url: string) => {
      const startMs = Number(
        new URL(url, "http://localhost").searchParams.get("startMs"),
      );
      order.push(startMs);
      return Response.json(
        { ...subtitleWindow(startMs), endMs: startMs + 30000 },
        { headers: { "x-subtitle-translation": "partial" } },
      );
    });
    vi.stubGlobal("fetch", request);
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            durationSeconds: 150,
            subtitleTracks: [
              {
                ...manifest.subtitleTracks[0],
                language: "en",
                title: "English",
              },
            ],
            subtitleTranslation: {
              trackId: "embedded:3",
              from: "en",
              to: "cs",
              storage: "background",
              completedStarts: [90000],
            },
          }),
        })}
        profileId="default"
        title={{ ...baseTitle, resumePositionSeconds: 60, progressPercent: 40 }}
        grant={{ ...grant, titleLanguages: { audio: "en", subtitles: "cs" } }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(order).toEqual([60000, 120000, 0, 30000]));
  });
  it.each(["background", "saved"] as const)(
    "loads a complete SRT with %s storage",
    async (storage) => {
      const starts: number[] = [];
      const cues = [{ startMs: 0, endMs: 10000, text: "Hotovo" }];
      const fetchWindow = vi.fn(async (url: string) => {
        if (url.endsWith("/subtitles/translated/cs"))
          return Response.json(cues);
        const startMs = Number(
          new URL(url, "http://localhost").searchParams.get("startMs"),
        );
        starts.push(startMs);
        return Response.json(
          {
            ...subtitleWindow(startMs),
            endMs: Math.min(65000, startMs + 30000),
          },
          {
            headers: {
              "x-subtitle-translation":
                starts.length === 3 ? "saved" : "partial",
            },
          },
        );
      });
      vi.stubGlobal("fetch", fetchWindow);
      const { unmount } = render(
        <VideoPlayer
          api={api({
            getPlaybackManifest: vi.fn().mockResolvedValue({
              ...manifest,
              durationSeconds: 65,
              subtitleTracks:
                storage === "saved"
                  ? []
                  : [
                      {
                        ...manifest.subtitleTracks[0],
                        language: "en",
                        title: "English",
                      },
                    ],
              subtitleTranslation: {
                trackId: storage === "saved" ? "saved" : "embedded:3",
                from: "en",
                to: "cs",
                storage,
                agent: storage === "background" ? "codex" : undefined,
              },
            }),
          })}
          profileId="default"
          title={baseTitle}
          grant={{ ...grant, titleLanguages: { audio: "en", subtitles: "cs" } }}
          preferences={DEFAULT_PLAYBACK_PREFERENCES}
          onPlayEpisode={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      expect(
        screen.queryByRole("dialog", { name: /AI translation/ }),
      ).not.toBeInTheDocument();
      expect(await screen.findByText("Hotovo")).toBeVisible();
      expect(starts).toEqual(storage === "saved" ? [] : [0, 30000, 60000]);
      expect(
        fetchWindow.mock.calls.filter(([url]) =>
          url.endsWith("/subtitles/translated/cs"),
        ),
      ).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
      expect(await screen.findByText("Saved SRT")).toBeVisible();
      unmount();
    },
  );
  it.each([undefined, "codex"])(
    "uses automatic translation with %s and keeps the original selectable",
    async (agent) => {
      const fetchWindow = vi
        .fn()
        .mockImplementation(async () =>
          Response.json({ ...subtitleWindow(0), endMs: 30000 }),
        );
      vi.stubGlobal("fetch", fetchWindow);
      render(
        <VideoPlayer
          api={api({
            getPlaybackManifest: vi.fn().mockResolvedValue({
              ...manifest,
              subtitleTracks: [
                {
                  ...manifest.subtitleTracks[0],
                  language: "en",
                  title: "English original",
                },
              ],
              subtitleTranslation: {
                trackId: "embedded:3",
                from: "en",
                to: "cs",
                agent,
              },
            }),
          })}
          profileId="default"
          title={baseTitle}
          grant={{ ...grant, titleLanguages: { audio: "en", subtitles: "cs" } }}
          preferences={DEFAULT_PLAYBACK_PREFERENCES}
          onPlayEpisode={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      await waitFor(() =>
        expect(fetchWindow).toHaveBeenCalledWith(
          expect.stringContaining(
            `/subtitles/3/window?translate=cs${agent ? "&agent=" + agent : ""}&startMs=0&durationMs=30000`,
          ),
          expect.anything(),
        ),
      );
      fireEvent.click(screen.getByRole("button", { name: "Transcribing..." }));
      expect(
        screen.getByRole("button", { name: /AI translation/ }),
      ).toHaveClass("is-selected");
      fireEvent.click(
        screen.getByRole("button", { name: "English original Embedded" }),
      );
      await waitFor(() =>
        expect(fetchWindow).toHaveBeenLastCalledWith(
          expect.stringContaining(
            "/subtitles/3/window?startMs=0&durationMs=120000",
          ),
          expect.anything(),
        ),
      );
    },
  );
  it.each([false, true])(
    "keeps the title's Czech subtitles when switching from Japanese audio (profile auto subtitles %s)",
    async (autoFindSubtitles) => {
      const fetchWindow = vi
        .fn()
        .mockResolvedValue({ ok: true, json: async () => subtitleWindow(0) });
      vi.stubGlobal("fetch", fetchWindow);
      render(
        <VideoPlayer
          api={api({
            getPlaybackManifest: vi.fn().mockResolvedValue({
              ...manifest,
              audioTracks: [
                ...manifest.audioTracks,
                {
                  ...manifest.audioTracks[0]!,
                  streamIndex: 4,
                  language: "jpn",
                  title: "Japanese",
                },
              ],
            }),
          })}
          profileId="default"
          title={baseTitle}
          grant={{ ...grant, titleLanguages: { audio: "ja", subtitles: "cs" } }}
          preferences={{
            ...DEFAULT_PLAYBACK_PREFERENCES,
            autoFindSubtitles,
            secondaryAudioSubtitleLanguage: "off",
          }}
          onPlayEpisode={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      await waitFor(() =>
        expect(fetchWindow).toHaveBeenCalledWith(
          expect.stringContaining("/subtitles/3/window?"),
          expect.anything(),
        ),
      );
      expect(document.querySelector("video")?.getAttribute("src")).toContain(
        "audio=4",
      );
      fireEvent.click(screen.getByRole("button", { name: "Audio" }));
      fireEvent.click(screen.getByRole("button", { name: /English 5.1/ }));
      fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
      expect(screen.getByRole("button", { name: /Czech/ })).toHaveClass(
        "is-selected",
      );
    },
  );
  it("changes speed in half steps and retains it across seeks and audio changes", async () => {
    const client = api({
      getPlaybackManifest: vi.fn().mockResolvedValue({
        ...manifest,
        subtitleTracks: [],
        audioTracks: [
          ...manifest.audioTracks,
          {
            ...manifest.audioTracks[0],
            streamIndex: 4,
            language: "ja",
            title: "Japanese",
          },
        ],
      }),
    });
    render(
      <VideoPlayer
        api={client}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const speed = await screen.findByRole("button", { name: "Playback speed" });
    const original = document.querySelector("video")!;
    expect(original.playbackRate).toBe(1);
    for (const rate of [0.5, 1, 2, 1.5]) {
      fireEvent.click(speed);
      fireEvent.click(screen.getByRole("button", { name: rate + "×" }));
      expect(speed).toHaveTextContent(rate + "×");
      expect(speed).toHaveFocus();
      expect(speed).toHaveAttribute("aria-expanded", "false");
      expect(document.querySelector("video")).toBe(original);
      expect(original.playbackRate).toBe(rate);
    }
    const seek = screen.getByRole("slider", { name: "Seek through video" });
    fireEvent.change(seek, { target: { value: "42" } });
    fireEvent.pointerUp(seek, { target: { value: "42" } });
    const afterSeek = document.querySelector("video")!;
    expect(afterSeek).not.toBe(original);
    expect(afterSeek.playbackRate).toBe(1.5);
    fireEvent.canPlay(afterSeek);
    fireEvent.click(screen.getByRole("button", { name: "Audio" }));
    fireEvent.click(screen.getByRole("button", { name: /Japanese/ }));
    const afterAudio = document.querySelector("video")!;
    expect(afterAudio).not.toBe(afterSeek);
    expect(afterAudio.playbackRate).toBe(1.5);
    expect(afterAudio.defaultPlaybackRate).toBe(1.5);
  });

  it("applies the starting volume and configured skip interval", async () => {
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          defaultVolume: 35,
          skipSeconds: 30,
        }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const forward = await screen.findByRole("button", {
      name: "Skip forward 30 seconds",
    });
    const controls = screen.getByRole("group", { name: "Playback controls" });
    expect(
      Array.from(controls.querySelectorAll("button"), (button) =>
        button.getAttribute("aria-label"),
      ),
    ).toEqual(["Skip back 30 seconds", "Play", "Skip forward 30 seconds"]);
    expect(screen.getByRole("slider", { name: "Volume" })).toHaveValue("0.35");
    // The player applies volume in an effect after mounting the video.
    await waitFor(() =>
      expect(document.querySelector("video")?.volume).toBeCloseTo(0.35),
    );
    fireEvent.click(forward);
    expect(document.querySelector("video")?.getAttribute("src")).toContain(
      "start=30.000",
    );
  });

  it("does not check or play the next episode automatically when disabled", async () => {
    const seriesTitle: CatalogTitle = {
      ...baseTitle,
      id: "series",
      kind: "series",
    };
    const getTitleDetail = vi
      .fn()
      .mockResolvedValue({ title: seriesTitle, series: null, related: [] });
    const onPlayEpisode = vi.fn();
    render(
      <VideoPlayer
        api={api({ getTitleDetail })}
        profileId="default"
        title={seriesTitle}
        grant={{ ...grant, titleId: seriesTitle.id }}
        episode={{ seasonNumber: 1, episodeNumber: 1 }}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          autoPlayNextEpisode: false,
        }}
        onPlayEpisode={onPlayEpisode}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Skip forward 10 seconds" });
    await waitFor(() => expect(getTitleDetail).toHaveBeenCalledTimes(1));
    fireEvent.ended(document.querySelector("video")!, {
      target: { currentTime: 120 },
    });
    expect(getTitleDetail).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("group", { name: "Next episode" }),
    ).not.toBeInTheDocument();
    expect(onPlayEpisode).not.toHaveBeenCalled();
  });

  it("accepts a valid subtitle window with no spoken lines", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => subtitleWindow(0),
      }),
    );
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          autoFindSubtitles: true,
        }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        `${grant.url}/subtitles/3/window?startMs=0&durationMs=120000`,
        expect.objectContaining({ credentials: "same-origin" }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Subtitles" })).toHaveAttribute(
        "aria-busy",
        "false",
      ),
    );
    expect(screen.queryByText(/Loading subtitle track/i)).toBeNull();
    expect(
      screen.queryByText(/Preparing the selected subtitle track/i),
    ).toBeNull();
    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument();
    fireEvent.ended(document.querySelector("video")!, {
      target: { currentTime: 120 },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows subtitles during initial playback without a seek", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () =>
          subtitleWindow(0, [
            { startMs: 1_000, endMs: 4_000, text: "First caption" },
          ]),
      }),
    );
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          autoFindSubtitles: true,
        }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const video = await waitFor(() => {
      const element = document.querySelector("video");
      expect(element).not.toBeNull();
      return element!;
    });
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      value: 2,
    });
    fireEvent.timeUpdate(video);
    expect(await screen.findByText("First caption")).toBeInTheDocument();
  });

  it("routes audio to the saved device and shows styled subtitles after seeking", async () => {
    const setSinkId = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(HTMLMediaElement.prototype, "setSinkId", {
      configurable: true,
      value: setSinkId,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes("startMs=120000")
            ? subtitleWindow(120_000, [
                { startMs: 182_000, endMs: 184_000, text: "Hello, viewer" },
              ])
            : subtitleWindow(0),
      })),
    );
    const preferences: PlaybackPreferences = {
      ...DEFAULT_PLAYBACK_PREFERENCES,
      autoFindSubtitles: true,
      audioOutputDeviceId: "speaker-1",
      subtitleSizePercent: 150,
      subtitleColor: "#ffff00",
      subtitleFont: "mono",
    };
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            durationSeconds: 360,
          }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={preferences}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => expect(setSinkId).toHaveBeenCalledWith("speaker-1"));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        `${grant.url}/subtitles/3/window?startMs=0&durationMs=120000`,
        expect.objectContaining({ credentials: "same-origin" }),
      ),
    );
    const seek = screen.getByRole("slider", { name: "Seek through video" });
    fireEvent.change(seek, { target: { value: "182.5" } });
    fireEvent.pointerUp(seek, { target: { value: "182.5" } });
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        `${grant.url}/subtitles/3/window?startMs=120000&durationMs=120000`,
        expect.objectContaining({ credentials: "same-origin" }),
      ),
    );
    const caption = await screen.findByText("Hello, viewer");
    expect(caption.parentElement).toHaveStyle({ color: "#ffff00" });
    expect(caption.parentElement).toHaveStyle({
      fontFamily: "Consolas, monospace",
    });
    expect(caption.parentElement?.style.fontSize).toContain("45px");
    const video = document.querySelector("video");
    const toggle = screen.getByRole("button", { name: "Subtitles" });
    fireEvent.click(toggle);
    const settings = screen.getByRole("button", { name: "Subtitle settings" });
    expect(settings).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(settings);
    const size = screen.getByRole("slider", { name: "Subtitle size" });
    expect(size).toHaveValue("150");
    fireEvent.change(size, { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "White" }));
    expect(caption.parentElement).toHaveStyle({ color: "#ffffff" });
    expect(caption.parentElement?.style.fontSize).toContain("60px");
    fireEvent.change(screen.getByLabelText("Subtitle color"), {
      target: { value: "#ff8844" },
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(caption.parentElement).toHaveStyle({ color: "#ff8844" });
    expect(document.querySelector("video")).toBe(video);
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Subtitle settings" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Use profile defaults" }),
    );
    expect(caption.parentElement).toHaveStyle({ color: "#ffff00" });
    expect(caption.parentElement?.style.fontSize).toContain("45px");
  });

  it("stops waiting and explains a timed-out embedded subtitle request", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        (_url: string, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            options.signal?.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            );
          }),
      ),
    );
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          autoFindSubtitles: true,
        }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const subtitlesButton = screen.getByRole("button", { name: "Subtitles" });
    expect(subtitlesButton).toHaveClass("is-loading");
    expect(subtitlesButton).toHaveAttribute("aria-busy", "true");
    expect(
      subtitlesButton.querySelector(".video-player__subtitle-warning"),
    ).toBeNull();
    expect(screen.queryByText("Loading subtitle track…")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(
      screen.queryByText("Preparing the selected subtitle track…"),
    ).toBeNull();
    expect(subtitlesButton).toHaveClass("is-loading");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.queryByText("Loading subtitle track…")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Preparing this subtitle window is taking too long",
    );
    expect(subtitlesButton).not.toHaveClass("is-loading");
    expect(subtitlesButton).toHaveAttribute("aria-busy", "false");
    expect(subtitlesButton).toHaveAttribute(
      "aria-describedby",
      "video-player-subtitle-error",
    );
    expect(
      subtitlesButton.querySelector(".video-player__subtitle-warning"),
    ).toHaveTextContent("!");
  });

  it("returns from playback failure without waiting for an unavailable server", async () => {
    let rejectSave: (error: Error) => void = () => undefined;
    const savePlaybackProgress = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        }),
    );
    const closePlayback = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(
      <VideoPlayer
        api={api({ savePlaybackProgress, closePlayback })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={onClose}
      />,
    );
    await screen.findByRole("button", { name: "Subtitles" });
    const video = document.querySelector("video")!;
    fireEvent.play(video);
    fireEvent.error(video);
    const back = screen.getByRole("button", { name: "Back to StreamerAI" });
    expect(screen.queryByRole("button", { name: "Subtitles" })).toBeNull();
    fireEvent.click(back);
    expect(screen.getByRole("dialog", { name: "Playing Example" })).toHaveClass(
      "is-closing",
    );
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(back);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(savePlaybackProgress).toHaveBeenCalledTimes(1));
    await act(async () => rejectSave(new Error("Server unavailable")));
    await waitFor(() =>
      expect(closePlayback).toHaveBeenCalledWith(grant.grantId),
    );
  });

  it("lets the close transition finish before leaving the player", async () => {
    const onClose = vi.fn();
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={onClose}
      />,
    );
    await screen.findByRole("button", { name: "Close player" });
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Close player" }));
    expect(screen.getByRole("dialog", { name: "Playing Example" })).toHaveClass(
      "is-closing",
    );
    expect(onClose).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(279));
    expect(onClose).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes immediately when reduced motion is requested", async () => {
    const onClose = vi.fn();
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={onClose}
      />,
    );
    await screen.findByRole("button", { name: "Close player" });
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    fireEvent.click(screen.getByRole("button", { name: "Close player" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(["movie", "series"] as const)(
    "recovers a truncated %s without marking it watched or advancing episodes",
    async (kind) => {
      const savePlaybackProgress = vi.fn().mockResolvedValue(undefined);
      const getTitleDetail = vi
        .fn()
        .mockResolvedValue({ title: baseTitle, series: null, related: [] });
      render(
        <VideoPlayer
          api={api({
            getPlaybackManifest: vi
              .fn()
              .mockResolvedValue({ ...manifest, durationSeconds: 3600 }),
            getTitleDetail,
            savePlaybackProgress,
          })}
          profileId="default"
          title={{ ...baseTitle, kind }}
          episode={
            kind === "series"
              ? { seasonNumber: 1, episodeNumber: 1 }
              : undefined
          }
          grant={grant}
          preferences={DEFAULT_PLAYBACK_PREFERENCES}
          onPlayEpisode={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      await screen.findByRole("button", { name: "Subtitles" });
      const original = document.querySelector("video")!;
      fireEvent.play(original);
      original.currentTime = 1200;
      fireEvent.timeUpdate(original);
      fireEvent.pause(original);
      fireEvent.ended(original);
      const resumed = document.querySelector("video")!;
      expect(resumed.getAttribute("src")).toContain(
        "start=1200.000&audio=2&refresh=1",
      );
      expect(savePlaybackProgress).toHaveBeenLastCalledWith(
        grant.grantId,
        (1200 / 3600) * 100,
        1200,
        3600,
        "early-end",
      );
      expect(getTitleDetail).toHaveBeenCalledTimes(kind === "series" ? 1 : 0);
      expect(screen.queryByRole("group", { name: "Next episode" })).toBeNull();
      fireEvent.canPlay(resumed);
      fireEvent.play(resumed);
      resumed.currentTime = 2399.5;
      fireEvent.ended(resumed);
      expect(savePlaybackProgress).toHaveBeenLastCalledWith(
        grant.grantId,
        100,
        3600,
        3600,
      );
    },
  );

  it("limits automatic retries even if the new response loads and then immediately ends", async () => {
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Subtitles" });
    let video = document.querySelector("video")!;
    fireEvent.play(video);
    video.currentTime = 45;
    fireEvent.timeUpdate(video);
    Object.defineProperty(video, "error", { value: { code: 2 } });
    fireEvent.error(video);
    for (let attempt = 0; attempt < 2; attempt++) {
      const next = document.querySelector("video")!;
      expect(next).not.toBe(video);
      expect(next.getAttribute("src")).toContain("start=45.000");
      video = next;
      fireEvent.loadedData(video);
      fireEvent.canPlay(video);
      fireEvent.play(video);
      fireEvent.ended(video);
    }
    expect(document.querySelector("video")).toBe(video);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Playback stopped early at 0:45",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry playback" }));
    expect(document.querySelector("video")).not.toBe(video);
  });

  it("keeps the stopped position without automatically seeking a non-seekable stream", async () => {
    const savePlaybackProgress = vi.fn().mockResolvedValue(undefined);
    render(
      <VideoPlayer
        api={api({ savePlaybackProgress })}
        profileId="default"
        title={baseTitle}
        grant={{ ...grant, supportsHttpRange: false }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Subtitles" });
    const video = document.querySelector("video")!;
    fireEvent.play(video);
    video.currentTime = 60;
    fireEvent.ended(video);
    expect(document.querySelector("video")).toBe(video);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Playback stopped early at 1:00",
    );
    expect(savePlaybackProgress).toHaveBeenLastCalledWith(
      grant.grantId,
      50,
      60,
      120,
      "early-end",
    );
  });

  it("reloads a failed media stream from its last playback position", async () => {
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Subtitles" });
    const previousVideo = document.querySelector("video")!;
    fireEvent.play(previousVideo);
    previousVideo.currentTime = 42.5;
    fireEvent.timeUpdate(previousVideo);
    fireEvent.error(previousVideo);
    previousVideo.currentTime = 0;

    fireEvent.click(screen.getByRole("button", { name: "Retry playback" }));
    const reloadedVideo = document.querySelector("video")!;
    expect(reloadedVideo).not.toBe(previousVideo);
    expect(reloadedVideo.getAttribute("src")).toContain(
      "/media?start=42.500&audio=2&refresh=1",
    );
    expect(screen.getByText("Reloading from 0:42…")).toBeInTheDocument();
    fireEvent.canPlay(reloadedVideo);
    await waitFor(() =>
      expect(HTMLMediaElement.prototype.play).toHaveBeenCalled(),
    );
    fireEvent.loadedData(reloadedVideo);
    expect(screen.queryByText(/Reloading from/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Subtitles" }),
    ).toBeInTheDocument();

    fireEvent.error(reloadedVideo);
    expect(
      screen.getByRole("button", { name: "Retry playback" }),
    ).toBeInTheDocument();
  });

  it("shows animated loading dots on the play control until a seek can resume", async () => {
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const seek = await screen.findByRole("slider", {
      name: "Seek through video",
    });
    fireEvent.change(seek, { target: { value: "45" } });
    fireEvent.pointerUp(seek, { target: { value: "45" } });

    const loadingButton = screen.getByRole("button", { name: "Loading video" });
    expect(loadingButton).toBeDisabled();
    expect(loadingButton).toHaveAttribute("aria-busy", "true");
    expect(
      loadingButton.querySelectorAll(".video-player__loading-dots > span"),
    ).toHaveLength(3);

    fireEvent.canPlay(document.querySelector("video")!);
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
  });

  it("hides playing controls after three idle seconds and reveals them on input", async () => {
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Subtitles" });
    const player = screen.getByRole("dialog", { name: "Playing Example" });
    const video = document.querySelector("video")!;
    vi.useFakeTimers();
    fireEvent.play(video);
    act(() => vi.advanceTimersByTime(2999));
    expect(player).not.toHaveClass("is-idle");
    act(() => vi.advanceTimersByTime(1));
    expect(player).toHaveClass("is-idle");

    fireEvent.pointerMove(player);
    expect(player).not.toHaveClass("is-idle");
    act(() => vi.advanceTimersByTime(3000));
    expect(player).toHaveClass("is-idle");

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(player).not.toHaveClass("is-idle");
    fireEvent.pause(video);
    act(() => vi.advanceTimersByTime(3000));
    expect(player).not.toHaveClass("is-idle");
  });

  it("reveals idle controls when a connected gamepad is used", async () => {
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Subtitles" });
    const button = { pressed: false };
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [{ buttons: [button], axes: [0] }],
    });
    const player = screen.getByRole("dialog", { name: "Playing Example" });
    vi.useFakeTimers();
    fireEvent.play(document.querySelector("video")!);
    act(() => vi.advanceTimersByTime(3000));
    expect(player).toHaveClass("is-idle");

    button.pressed = true;
    act(() => vi.advanceTimersByTime(250));
    expect(player).not.toHaveClass("is-idle");
    button.pressed = false;
    act(() => vi.advanceTimersByTime(3000));
    expect(player).toHaveClass("is-idle");
  });

  it("shows the retry action again if reloading stalls", async () => {
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Subtitles" });
    fireEvent.error(document.querySelector("video")!);
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Retry playback" }));
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(
      screen.getByText(/This video could not be reloaded/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Retry playback" }),
    ).toBeInTheDocument();
  });

  it("retries a failed manifest without revoking the playback grant", async () => {
    const getPlaybackManifest = vi
      .fn()
      .mockRejectedValueOnce(new Error("Source unavailable"))
      .mockResolvedValue(manifest);
    const closePlayback = vi.fn().mockResolvedValue(undefined);
    render(
      <VideoPlayer
        api={api({ getPlaybackManifest, closePlayback })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Retry playback" });
    fireEvent.click(screen.getByRole("button", { name: "Retry playback" }));
    await screen.findByRole("button", { name: "Subtitles" });
    expect(getPlaybackManifest).toHaveBeenCalledTimes(2);
    expect(closePlayback).not.toHaveBeenCalled();
  });

  it("prefetches the next window and keeps an overlapping cue once across the boundary and audio switch", async () => {
    const fetchWindow = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes("startMs=120000")
          ? subtitleWindow(120_000, [
              { startMs: 119_000, endMs: 122_000, text: "Shared line" },
              { startMs: 122_000, endMs: 124_000, text: "Next line" },
            ])
          : subtitleWindow(0, [
              { startMs: 119_000, endMs: 122_000, text: "Shared line" },
            ]),
    }));
    vi.stubGlobal("fetch", fetchWindow);
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            durationSeconds: 360,
            audioTracks: [
              ...manifest.audioTracks,
              {
                ...manifest.audioTracks[0]!,
                streamIndex: 4,
                title: "Other audio",
              },
            ],
          }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          autoFindSubtitles: true,
        }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(fetchWindow).toHaveBeenCalledTimes(1));
    const video = document.querySelector("video")!;
    video.currentTime = 100;
    fireEvent.timeUpdate(video);
    await waitFor(() =>
      expect(fetchWindow).toHaveBeenCalledWith(
        `${grant.url}/subtitles/3/window?startMs=120000&durationMs=120000`,
        expect.anything(),
      ),
    );
    video.currentTime = 120;
    fireEvent.timeUpdate(video);
    expect(await screen.findByText("Shared line")).toBeInTheDocument();
    expect(fetchWindow).toHaveBeenCalledTimes(2);
    video.currentTime = 121.25;
    fireEvent.click(screen.getByRole("button", { name: "Audio" }));
    fireEvent.click(screen.getByRole("button", { name: /Other audio/i }));
    expect(document.querySelector("video")?.getAttribute("src")).toContain(
      "start=121.250",
    );
    expect(fetchWindow).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Shared line")).toBeInTheDocument();
  });

  it("restarts an aborted prefetch after seeking within the same window", async () => {
    const nextSignals: AbortSignal[] = [];
    const fetchWindow = vi
      .fn()
      .mockImplementation((url: string, options: RequestInit) => {
        if (!url.includes("startMs=120000"))
          return Promise.resolve({
            ok: true,
            json: async () => subtitleWindow(0),
          });
        const signal = options.signal as AbortSignal;
        nextSignals.push(signal);
        if (nextSignals.length === 1)
          return new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            );
          });
        return Promise.resolve({
          ok: true,
          json: async () =>
            subtitleWindow(120_000, [
              { startMs: 120_500, endMs: 122_000, text: "Next window" },
            ]),
        });
      });
    vi.stubGlobal("fetch", fetchWindow);
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            durationSeconds: 360,
          }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          autoFindSubtitles: true,
        }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(fetchWindow).toHaveBeenCalledTimes(1));
    const video = document.querySelector("video")!;
    video.currentTime = 100;
    fireEvent.timeUpdate(video);
    await waitFor(() => expect(nextSignals).toHaveLength(1));
    const seek = screen.getByRole("slider", { name: "Seek through video" });
    fireEvent.change(seek, { target: { value: "101" } });
    fireEvent.pointerUp(seek, { target: { value: "101" } });
    await waitFor(() => expect(nextSignals).toHaveLength(2));
    expect(nextSignals[0]?.aborted).toBe(true);
    fireEvent.change(seek, { target: { value: "121" } });
    fireEvent.pointerUp(seek, { target: { value: "121" } });
    expect(await screen.findByText("Next window")).toBeInTheDocument();
    expect(nextSignals).toHaveLength(2);
  });

  it("retries the current window when selecting the same remote track", async () => {
    let initialSignal: AbortSignal | undefined;
    const fetchWindow = vi
      .fn()
      .mockImplementation((_url: string, options: RequestInit) => {
        if (fetchWindow.mock.calls.length === 1) {
          initialSignal = options.signal as AbortSignal;
          return new Promise((_resolve, reject) => {
            initialSignal!.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            );
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () =>
            subtitleWindow(0, [
              { startMs: 0, endMs: 5_000, text: "Retry line" },
            ]),
        });
      });
    vi.stubGlobal("fetch", fetchWindow);
    render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          autoFindSubtitles: true,
        }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(fetchWindow).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    fireEvent.click(screen.getByRole("button", { name: "Czech Embedded" }));
    await waitFor(() => expect(fetchWindow).toHaveBeenCalledTimes(2));
    expect(initialSignal?.aborted).toBe(true);
    expect(await screen.findByText("Retry line")).toBeInTheDocument();
  });

  it("ignores a late subtitle response after seeking to another window", async () => {
    let resolveOld!: (value: {
      ok: boolean;
      json: () => Promise<unknown>;
    }) => void;
    const fetchWindow = vi.fn().mockImplementation((url: string) => {
      if (url.includes("startMs=120000"))
        return new Promise((resolve) => {
          resolveOld = resolve;
        });
      const startMs = url.includes("startMs=240000") ? 240_000 : 0;
      return Promise.resolve({
        ok: true,
        json: async () =>
          subtitleWindow(
            startMs,
            startMs === 240_000
              ? [{ startMs: 239_000, endMs: 262_000, text: "Current line" }]
              : [],
          ),
      });
    });
    vi.stubGlobal("fetch", fetchWindow);
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            durationSeconds: 360,
          }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={{
          ...DEFAULT_PLAYBACK_PREFERENCES,
          autoFindSubtitles: true,
        }}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(fetchWindow).toHaveBeenCalledTimes(1));
    const seek = screen.getByRole("slider", { name: "Seek through video" });
    fireEvent.change(seek, { target: { value: "150" } });
    fireEvent.pointerUp(seek, { target: { value: "150" } });
    await waitFor(() => expect(resolveOld).toBeTypeOf("function"));
    const oldRequest = fetchWindow.mock.calls.find(([url]) =>
      (url as string).includes("startMs=120000"),
    );
    fireEvent.change(seek, { target: { value: "260" } });
    fireEvent.pointerUp(seek, { target: { value: "260" } });
    expect(await screen.findByText("Current line")).toBeInTheDocument();
    expect((oldRequest?.[1] as RequestInit).signal?.aborted).toBe(true);
    await act(async () => {
      resolveOld({
        ok: true,
        json: async () =>
          subtitleWindow(120_000, [
            { startMs: 150_000, endMs: 152_000, text: "Old line" },
          ]),
      });
      await Promise.resolve();
    });
    expect(screen.getByText("Current line")).toBeInTheDocument();
  });

  it.each(["keep", "off", "switch audio"])(
    "handles a pending subtitle search after changing audio (%s)",
    async (action) => {
      const initial: PlaybackMediaInfo = {
        ...manifest,
        subtitleTracks: [],
        audioTracks: [
          ...manifest.audioTracks,
          {
            ...manifest.audioTracks[0]!,
            streamIndex: 4,
            language: "ces",
            title: "Czech audio",
          },
        ],
        subtitleLookup: "audio-and-manual",
      };
      const result = {
        ...initial,
        subtitleLookup: undefined,
        externalSubtitleTracks: [
          {
            fileId: "sub_cs",
            filename: "Example.cs.srt",
            extension: "srt" as const,
            language: "cs",
            forced: false,
            default: false,
            matchScore: 0.97,
            matchType: "language" as const,
          },
        ],
      };
      let finish!: (info: PlaybackMediaInfo) => void;
      const pending = new Promise<PlaybackMediaInfo>((resolve) => {
        finish = resolve;
      });
      const getPlaybackManifest = vi
        .fn()
        .mockResolvedValueOnce(initial)
        .mockReturnValue(pending);
      const fetchWindow = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => subtitleWindow(0, [], "external:sub_cs"),
      });
      vi.stubGlobal("fetch", fetchWindow);
      render(
        <VideoPlayer
          api={api({ getPlaybackManifest })}
          profileId="default"
          title={baseTitle}
          grant={grant}
          preferences={{
            ...DEFAULT_PLAYBACK_PREFERENCES,
            autoFindSubtitles: true,
          }}
          onPlayEpisode={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Audio" }));
      fireEvent.click(screen.getByRole("button", { name: /English 5.1/ }));
      expect(getPlaybackManifest).toHaveBeenLastCalledWith(grant.grantId, 2);
      const subtitleToggle = screen.getByRole("button", { name: "Subtitles" });
      expect(subtitleToggle.querySelector('[data-icon="search"]')).toBeNull();
      fireEvent.click(subtitleToggle);
      expect(
        document.querySelector(".video-player__lens.is-searching"),
      ).toBeTruthy();
      fireEvent.click(subtitleToggle);
      const video = document.querySelector("video")!;
      if (action === "off") {
        fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
        fireEvent.click(screen.getByRole("button", { name: "Off" }));
      } else if (action === "switch audio") {
        fireEvent.click(screen.getByRole("button", { name: "Audio" }));
        fireEvent.click(screen.getByRole("button", { name: /Czech audio/ }));
      }
      await act(async () => {
        finish(result);
        await pending;
      });
      expect(
        document.querySelector(".video-player__lens.is-searching"),
      ).toBeNull();
      if (action !== "switch audio")
        expect(document.querySelector("video")).toBe(video);
      if (action !== "keep") {
        expect(fetchWindow).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
        expect(screen.getByRole("button", { name: "Off" })).toHaveClass(
          "is-selected",
        );
        expect(!!screen.queryByText("Example.cs.srt")).toBe(action === "off");
      } else
        await waitFor(() =>
          expect(fetchWindow).toHaveBeenCalledWith(
            expect.stringContaining("/subtitles/external/sub_cs/window?"),
            expect.anything(),
          ),
        );
    },
  );

  it("marks a file loaded by the viewer as added manually", async () => {
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = vi.fn(() => "blob:local");
        static revokeObjectURL = vi.fn();
      },
    );
    const { unmount } = render(
      <VideoPlayer
        api={api()}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const toggle = await screen.findByRole("button", { name: "Subtitles" });
    fireEvent.change(screen.getByLabelText("Choose subtitle file"), {
      target: {
        files: [
          {
            name: "Example.cs.srt",
            size: 48,
            text: async () => "1\n00:00:01,000 --> 00:00:03,000\nHello\n",
          },
        ],
      },
    });
    await waitFor(() =>
      expect(toggle).toHaveAttribute("title", "Added manually"),
    );
    fireEvent.click(toggle);
    expect(
      screen.getByRole("button", { name: "Example.cs.srt Added manually" }),
    ).toHaveClass("is-selected");
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:local");
  });

  it("hides discovery during video preparation and marks an empty automatic search", async () => {
    let finish!: (info: PlaybackMediaInfo) => void;
    const pending = new Promise<PlaybackMediaInfo>((resolve) => {
      finish = resolve;
    });
    render(
      <VideoPlayer
        api={api({ getPlaybackManifest: vi.fn().mockReturnValue(pending) })}
        profileId="default"
        title={baseTitle}
        grant={{ ...grant, automaticSubtitleLookup: true }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Searching for subtitles/)).toBeNull();
    expect(document.querySelector(".video-player__lens")).toBeNull();
    await act(async () => {
      finish(manifest);
      await pending;
    });
    expect(screen.queryByText(/Searching for subtitles/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    expect(
      document.querySelector(".video-player__lookup .video-player__lens-cross"),
    ).toBeTruthy();
  });

  it("only starts manual discovery on a click and shows each match without interrupting playback", async () => {
    const initial: PlaybackMediaInfo = {
      ...manifest,
      subtitleTracks: [],
      subtitleLookup: "audio-and-manual",
    };
    let finish!: (info: PlaybackMediaInfo) => void;
    const pending = new Promise<PlaybackMediaInfo>((resolve) => {
      finish = resolve;
    });
    const getPlaybackManifest = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockReturnValue(pending);
    render(
      <VideoPlayer
        api={api({ getPlaybackManifest })}
        profileId="default"
        title={baseTitle}
        grant={{ ...grant, automaticSubtitleLookup: false }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const toggle = await screen.findByRole("button", { name: "Subtitles" });
    const video = document.querySelector("video");
    fireEvent.click(toggle);
    expect(getPlaybackManifest).toHaveBeenCalledTimes(1);
    const search = screen.getByRole("button", { name: "Find subtitles" });
    expect(search.nextElementSibling).toBe(
      screen.getByRole("button", { name: "Subtitle settings" }),
    );
    expect(search.querySelector(".sr-only")).toHaveTextContent(
      "Find subtitles",
    );
    expect(search.querySelector(".video-player__lens-cross")).toBeNull();
    fireEvent.click(search);
    expect(search).toHaveAttribute("aria-busy", "true");
    expect(search).toBeDisabled();
    expect(search.querySelector(".is-searching")).toBeTruthy();
    expect(toggle.querySelector('[data-icon="search"]')).toBeNull();
    expect(toggle.querySelector(".is-unavailable")).toHaveTextContent(
      "Subtitles",
    );
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(getPlaybackManifest).toHaveBeenCalledTimes(2);
    expect(getPlaybackManifest).toHaveBeenLastCalledWith(
      grant.grantId,
      "manual",
      2,
    );
    await act(async () => {
      finish({
        ...initial,
        subtitleLookup: undefined,
        externalSubtitleTracks: [1, 0.72].map((matchScore, i) => ({
          fileId: "track-" + i,
          filename: "Example." + i + ".srt",
          extension: "srt",
          language: "cs",
          forced: false,
          default: false,
          matchScore,
          matchType: "language",
        })),
      });
      await pending;
    });
    expect(screen.getByRole("button", { name: /Found: 2/ })).toBeVisible();
    expect(toggle.querySelector(".is-unavailable")).toBeNull();
    expect(document.querySelector(".is-searching")).toBeNull();
    for (const i of [0, 1]) {
      const button = screen.getByRole("button", {
        name: new RegExp("Example." + i + ".srt"),
      });
      expect(button.querySelector('[data-icon="search"]')).toBeTruthy();
      expect(button.querySelectorAll('[data-icon="star"]')).toHaveLength(5);
      expect(button.querySelectorAll(".is-filled")).toHaveLength(
        i === 0 ? 5 : 4,
      );
    }
    expect(screen.getByRole("button", { name: "Off" })).toHaveClass(
      "is-selected",
    );
    expect(document.querySelector("video")).toBe(video);
  });

  it("retries a failed lookup and reports an empty result without losing embedded tracks", async () => {
    const initial = {
      ...manifest,
      subtitleLookup: "audio-and-manual" as const,
    };
    const getPlaybackManifest = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValueOnce({ ...manifest, externalSubtitleTracks: [] });
    render(
      <VideoPlayer
        api={api({ getPlaybackManifest })}
        profileId="default"
        title={baseTitle}
        grant={{ ...grant, automaticSubtitleLookup: false }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subtitles" }));
    fireEvent.click(screen.getByRole("button", { name: "Find subtitles" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Search failed. Try again" }),
    );
    expect(
      await screen.findByRole("button", { name: /No subtitles found/ }),
    ).toBeVisible();
    expect(
      document.querySelector(".video-player__lookup .video-player__lens-cross"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /Czech/ })).toBeVisible();
    expect(getPlaybackManifest).toHaveBeenCalledTimes(3);
    expect(
      screen
        .getByRole("button", { name: "Subtitles" })
        .querySelector(".is-unavailable"),
    ).toBeNull();
  });

  it("loads an external subtitle track from its manifest file ID", async () => {
    const fetchWindow = vi.fn().mockResolvedValue({
      ok: true,
      json: async () =>
        subtitleWindow(
          0,
          [{ startMs: 2_000, endMs: 4_000, text: "External line" }],
          "external:subtitle-7",
        ),
    });
    vi.stubGlobal("fetch", fetchWindow);
    render(
      <VideoPlayer
        api={api({
          getPlaybackManifest: vi.fn().mockResolvedValue({
            ...manifest,
            externalSubtitleTracks: [
              {
                fileId: "subtitle-7",
                filename: "Example.cs.srt",
                extension: "srt",
                language: "cs",
                forced: false,
                default: false,
                matchScore: 1,
                matchType: "language",
              },
            ],
          }),
        })}
        profileId="default"
        title={baseTitle}
        grant={grant}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Subtitles" });
    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    fireEvent.click(
      screen.getByRole("button", { name: /Example.cs.srt Found subtitles/ }),
    );
    expect(screen.getByRole("button", { name: "Subtitles" })).toHaveAttribute(
      "title",
      "Found subtitles",
    );
    await waitFor(() =>
      expect(fetchWindow).toHaveBeenCalledWith(
        `${grant.url}/subtitles/external/subtitle-7/window?startMs=0&durationMs=120000`,
        expect.objectContaining({ credentials: "same-origin" }),
      ),
    );
    const video = document.querySelector("video")!;
    video.currentTime = 2.5;
    fireEvent.timeUpdate(video);
    expect(await screen.findByText("External line")).toBeInTheDocument();
  });

  it.each(["expire", "continue", "disabled", "stop", "stalled"])(
    "checks presence at the series limit: %s",
    async (action) => {
      const seriesTitle: CatalogTitle = { ...baseTitle, kind: "series" };
      const next = {
        seasonNumber: 1,
        episodeNumber: 6,
        title: "Six",
        availability: "available",
        airDate: null,
      };
      const onInactivity = vi.fn();
      const onClose = vi.fn();
      const onPlayEpisode = vi.fn().mockResolvedValue(undefined);
      const closePlayback = vi.fn().mockResolvedValue(undefined);
      const savePlaybackProgress = vi.fn().mockResolvedValue(undefined);
      if (action === "stalled")
        closePlayback.mockReturnValue(new Promise(() => {}));
      const client = api({
        closePlayback,
        savePlaybackProgress,
        getTitleDetail: vi.fn().mockResolvedValue({
          series: { seasons: [{ episodes: [next] }] },
        }),
      });
      render(
        <VideoPlayer
          api={client}
          profileId="default"
          title={seriesTitle}
          grant={grant}
          episode={{ seasonNumber: 1, episodeNumber: 5 }}
          preferences={
            action === "disabled"
              ? { ...DEFAULT_PLAYBACK_PREFERENCES, presenceCheckEpisodes: 0 }
              : DEFAULT_PLAYBACK_PREFERENCES
          }
          completedEpisodes={4}
          onPlayEpisode={onPlayEpisode}
          onInactivity={onInactivity}
          onClose={onClose}
        />,
      );
      await screen.findByRole("button", { name: "Subtitles" });
      vi.useFakeTimers();
      const video = document.querySelector("video")!;
      video.currentTime = 120;
      await act(async () => {
        fireEvent.ended(video);
      });
      expect(savePlaybackProgress).toHaveBeenCalledWith(
        grant.grantId,
        100,
        120,
        120,
      );
      if (action === "disabled") {
        expect(screen.queryByText("Are you still there?")).toBeNull();
        expect(screen.getByText("Starting in 5 seconds")).toBeVisible();
        return;
      }
      expect(
        screen.getByRole("dialog", { name: "Are you still there?" }),
      ).toBeVisible();
      expect(screen.queryByText("Starting in 5 seconds")).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(59000);
      });
      expect(onInactivity).not.toHaveBeenCalled();
      expect(onPlayEpisode).not.toHaveBeenCalled();
      if (action === "continue") {
        await act(async () => {
          fireEvent.click(
            screen.getByRole("button", { name: "Continue watching" }),
          );
        });
        fireEvent.click(screen.getByRole("button", { name: "Play now" }));
        expect(onPlayEpisode).toHaveBeenCalledWith(
          { seasonNumber: 1, episodeNumber: 6 },
          "Six",
          0,
        );
      } else if (action === "stop") {
        fireEvent.click(screen.getByRole("button", { name: "Stop watching" }));
      }
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      if (action === "stalled")
        await act(async () => {
          await vi.advanceTimersByTimeAsync(3000);
        });
      if (action === "stop" || action === "continue") {
        expect(onInactivity).not.toHaveBeenCalled();
        if (action === "stop") expect(onClose).toHaveBeenCalledOnce();
      } else {
        expect(onPlayEpisode).not.toHaveBeenCalled();
        expect(closePlayback).toHaveBeenCalledWith(grant.grantId);
        expect(onInactivity).toHaveBeenCalledOnce();
      }
    },
  );

  it("refreshes a series and starts its newly available next episode after five seconds", async () => {
    const first: SeriesEpisodeDetail = {
      seasonNumber: 1,
      episodeNumber: 1,
      title: "Pilot",
      airDate: null,
      availability: "available",
    };
    const second: SeriesEpisodeDetail = {
      ...first,
      episodeNumber: 2,
      title: "Second story",
    };
    const seriesTitle: CatalogTitle = {
      ...baseTitle,
      id: "sai:tmdb:series:42",
      kind: "series",
      seriesCoverage: {
        seasonsAvailable: 1,
        seasonsTotal: 1,
        episodesAvailable: 1,
        episodesTotal: 2,
        complete: false,
        nextEpisodeLabel: "S01 E01",
      },
      availability: "partial",
    };
    const getTitleDetail = vi
      .fn()
      .mockResolvedValueOnce({
        title: seriesTitle,
        series: {
          status: "searching",
          seasons: [{ seasonNumber: 1, title: null, episodes: [first] }],
        },
        related: [],
      })
      .mockResolvedValueOnce({
        title: seriesTitle,
        series: {
          status: "partial",
          seasons: [
            { seasonNumber: 1, title: null, episodes: [first, second] },
          ],
        },
        related: [],
      });
    const onPlayEpisode = vi.fn().mockResolvedValue(undefined);
    render(
      <VideoPlayer
        api={api({
          getTitleDetail,
          checkPlayback: vi.fn().mockResolvedValue({}),
        })}
        profileId="default"
        title={seriesTitle}
        grant={{ ...grant, titleId: seriesTitle.id }}
        episode={{ seasonNumber: 1, episodeNumber: 1 }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={onPlayEpisode}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(getTitleDetail).toHaveBeenCalledTimes(1));
    const video = document.querySelector("video")!;
    vi.useFakeTimers();
    video.currentTime = 120;
    fireEvent.ended(video);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("Starting in 5 seconds")).toBeInTheDocument();
    const fill = screen
      .getByRole("button", { name: "Play now" })
      .querySelector(".video-player__next-play-progress");
    expect(fill).toBeInTheDocument();
    for (let second = 0; second < 5; second += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      if (second === 0) {
        expect(screen.getByText("Starting in 4 seconds")).toBeInTheDocument();
        expect(
          screen
            .getByRole("button", { name: "Play now" })
            .querySelector(".video-player__next-play-progress"),
        ).toBe(fill);
      }
    }
    expect(onPlayEpisode).toHaveBeenCalledWith(
      { seasonNumber: 1, episodeNumber: 2 },
      "Second story",
      1,
    );
  });

  it("tries the next episode at playback time before skipping to a known later episode", async () => {
    const seriesTitle: CatalogTitle = {
      ...baseTitle,
      id: "sai:tmdb:series:42",
      kind: "series",
      availability: "partial",
    };
    const episodes: SeriesEpisodeDetail[] = [
      {
        seasonNumber: 1,
        episodeNumber: 1,
        title: "Pilot",
        airDate: null,
        availability: "available",
      },
      {
        seasonNumber: 1,
        episodeNumber: 2,
        title: "Missing",
        airDate: null,
        availability: "unavailable",
      },
      {
        seasonNumber: 1,
        episodeNumber: 3,
        title: "Later",
        airDate: null,
        availability: "available",
      },
    ];
    const onPlayEpisode = vi
      .fn()
      .mockRejectedValueOnce(new Error("Unavailable"))
      .mockResolvedValueOnce(undefined);
    const checkPlayback = vi.fn();
    const forceEpisodeSearch = vi.fn();
    render(
      <VideoPlayer
        api={api({
          getTitleDetail: vi.fn().mockResolvedValue({
            title: seriesTitle,
            series: {
              status: "partial",
              seasons: [{ seasonNumber: 1, title: null, episodes }],
            },
            related: [],
          }),
          checkPlayback,
          forceEpisodeSearch,
        })}
        profileId="default"
        title={seriesTitle}
        grant={{ ...grant, titleId: seriesTitle.id }}
        episode={{ seasonNumber: 1, episodeNumber: 1 }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlayEpisode={onPlayEpisode}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Play next episode, season 1, episode 2",
      }),
    );
    const nextDialog = await screen.findByRole("group", {
      name: "Next episode",
    });
    expect(nextDialog).toHaveTextContent(/S01E02.*Missing/);
    const playNow = await screen.findByRole("button", { name: "Play now" });
    expect(checkPlayback).not.toHaveBeenCalled();
    expect(forceEpisodeSearch).not.toHaveBeenCalled();
    expect(onPlayEpisode).not.toHaveBeenCalled();
    fireEvent.click(playNow);
    await waitFor(() => expect(onPlayEpisode).toHaveBeenCalledTimes(2));
    expect(onPlayEpisode).toHaveBeenNthCalledWith(
      1,
      { seasonNumber: 1, episodeNumber: 2 },
      "Missing",
      0,
    );
    expect(onPlayEpisode).toHaveBeenNthCalledWith(
      2,
      { seasonNumber: 1, episodeNumber: 3 },
      "Later",
      0,
    );
    expect(checkPlayback).not.toHaveBeenCalled();
    expect(forceEpisodeSearch).not.toHaveBeenCalled();
  });
});
