import type { MediaProvider } from "@streamer-ai/contracts";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  createBundledMediaServices,
  type MediaServiceDependencies,
  type MediaServiceFactory,
} from "../src/integrations/bundled-media-services.js";
import { InMemoryPlaybackTicketStore } from "../src/services/playback-ticket-store.js";

function provider(id: string): MediaProvider {
  return {
    descriptor: () => ({
      id,
      displayName: "Studio",
      family: "media",
      connectorVersion: "1.0.0",
      capabilities: ["movie-search"],
      supportedLocales: ["en"],
      setupMode: "none",
      credentialFields: [],
      canAutoDetect: false,
      supportsRecheck: false,
      supportsDisconnect: false,
      documentationUrl: null,
      privacySummary: "Local fixture.",
    }),
    health: vi.fn(),
    search: vi.fn(),
    inspect: vi.fn(),
    createPlayback: vi.fn(),
    refreshPlaybackSource: vi.fn(async () => "https://media.example/second"),
  };
}

describe("trusted media bundles", () => {
  it("binds the download capability to its own media service", () => {
    expect(() =>
      createBundledMediaServices({} as MediaServiceDependencies, [
        () => ({
          provider: provider("studio"),
          downloads: { id: "other", inspect: vi.fn(), createLink: vi.fn() },
          registerRoutes: vi.fn(),
        }),
      ]),
    ).toThrow(/download capability/);
  });

  it("replaces remote media services together with their setup routes and playback behavior", async () => {
    const tickets = new InMemoryPlaybackTicketStore();
    const own = provider("studio");
    const other = provider("other");
    const sibling = {
      fileId: "caption-en",
      filename: "Studio.en.srt",
      extension: "srt" as const,
      language: "en",
      forced: false,
      default: false,
      matchScore: 1,
      matchType: "exact" as const,
    };
    const discover = vi.fn(async () => [sibling]);
    const load = vi.fn(async () => ({
      filename: sibling.filename,
      content: "1\n00:00:01,000 --> 00:00:03,000\nHello\n",
    }));
    const studio: MediaServiceFactory = () => ({
      provider: own,
      playback: {
        sourceCacheMs: 60_000,
        variantIsSourceVersion: true,
        siblingSubtitles: { discover, load },
      },
      registerRoutes(app) {
        app.get("/api/v1/integrations/studio/status", async () => ({
          ok: true,
        }));
      },
    });
    const app = createApp({
      environment: "test",
      logger: false,
      bundledMediaServices: [
        studio,
        () => ({ provider: other, registerRoutes: vi.fn() }),
      ],
      playbackTicketStore: tickets,
      playbackMediaEngine: {
        probe: vi.fn(async () => ({
          durationSeconds: 120,
          videoCodec: "h264",
          videoPixelFormat: "yuv420p",
          audioTracks: [],
          subtitleTracks: [],
        })),
        stream: vi.fn(),
        thumbnail: vi.fn(),
        subtitle: vi.fn(),
      },
    });
    const grant = (providerId: string) =>
      tickets.issue({
        grantId: "grant-" + providerId,
        profileId: "default",
        providerId,
        titleId: "sai:preview:lake-house",
        variantId: "media-id",
        sourceFilename: "Studio.mkv",
        directUrl: "https://media.example/first",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
    try {
      expect(
        (
          await app.inject({ url: "/api/v1/integrations/studio/status" })
        ).json(),
      ).toEqual({ ok: true });
      for (const id of ["webshare", "hellspy"]) {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/integrations/" + id + "/connect",
          payload: {},
        });
        expect(response.statusCode).toBe(404);
      }

      const path = grant("studio");
      for (let i = 0; i < 2; i++) {
        const response = await app.inject({ url: path + "/manifest" });
        expect(response.json()).toMatchObject({
          sourceVersion: "media-id",
          externalSubtitleTracks: [sibling],
        });
      }
      expect(own.refreshPlaybackSource).not.toHaveBeenCalled();
      expect(discover).toHaveBeenCalledExactlyOnceWith(
        "media-id",
        "Studio.mkv",
        expect.any(AbortSignal),
        "default",
      );
      const window = await app.inject({
        url: path + "/subtitles/external/caption-en/window?startMs=0",
      });
      expect(window.json().cues).toEqual([
        { startMs: 1000, endMs: 3000, text: "Hello" },
      ]);
      expect(load).toHaveBeenCalledExactlyOnceWith(
        "caption-en",
        expect.any(AbortSignal),
        "default",
      );

      const second = grant("other");
      for (let i = 0; i < 2; i++) {
        const response = await app.inject({ url: second + "/manifest" });
        expect(response.json()).toMatchObject({
          sourceVersion: null,
          externalSubtitleTracks: [],
        });
      }
      expect(other.refreshPlaybackSource).toHaveBeenCalledOnce();
      expect(discover).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });
});
