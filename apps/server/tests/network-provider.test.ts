import {
  assertConnectorAttribution,
  assertConnectorDescriptor,
  MediaCandidateSchema,
  MediaVariantSchema,
  ProviderHealthSchema,
  type MediaSearchRequest,
  type ProviderContext,
} from "@streamer-ai/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  NetworkMediaProvider,
  type NetworkFile,
  type NetworkId,
  type NetworkSource,
} from "../src/media-drivers/network-provider.js";
import { directSearchItems } from "../src/services/direct-search.js";
import {
  InMemoryPlaybackTicketStore,
  type PlaybackTicketInput,
} from "../src/services/playback-ticket-store.js";

const now = () => new Date("2026-12-19T13:00:00Z");
const profileId = "studio";
const context: ProviderContext = {
  profileId,
  requestId: "test",
  locale: "cs",
  secretRef: null,
  deadlineAt: "2026-12-19T13:00:15Z",
};
const query: MediaSearchRequest = {
  titleId: "title-1",
  title: "Reka",
  originalTitle: "The River",
  kind: "movie",
  year: 2026,
  seasonNumber: null,
  episodeNumber: null,
  externalRefs: [],
  limit: 5,
};

const movie = { id: "m", name: "Řeka.2026.mp4", sizeBytes: 120 };
const first = {
  id: "e1",
  name: "Řeka.S01E02.1080p.x265.CZ.MKV",
  sizeBytes: 4080,
};
const files: readonly NetworkFile[] = Object.freeze([
  { id: "e2", name: "Řeka.2x03.720p.CZ.mkv", sizeBytes: 2024 },
  movie,
  first,
  { id: "original", name: "The.River.mp4", sizeBytes: 480 },
  { id: "short", name: "The.River.1x3.mkv", sizeBytes: 555 },
  { id: "other", name: "Řeka.S01E01.720p.CZ.mkv", sizeBytes: 808 },
]);
const proxyURL = "http://127.0.0.1:51312/private/token";

function fixture(id: NetworkId = "sftp") {
  const tickets = new InMemoryPlaybackTicketStore(now);
  const issue = vi.fn(async (ticket: PlaybackTicketInput) =>
    tickets.issue(ticket),
  );
  const source = {
    configured: vi.fn<NetworkSource["configured"]>((profile) =>
      [profileId, "default"].includes(profile),
    ),
    files: vi.fn<NetworkSource["files"]>(async (profile) =>
      profile === "default" ? [movie] : files,
    ),
    url: vi.fn<NetworkSource["url"]>(async () => proxyURL),
  };
  const provider = new NetworkMediaProvider(id, source, issue, now);
  const ref = { providerId: id, candidateId: first.id };
  const refresh = { candidate: ref, variantId: first.id };
  const request = {
    profileId,
    titleId: query.titleId,
    seasonNumber: 1,
    episodeNumber: 2,
    variant: { ...ref, variantId: first.id },
    startPositionSeconds: 0,
  };
  return { provider, source, issue, tickets, request, refresh, ref };
}

describe("network media provider", () => {
  it.each(["ftp", "ftps", "sftp", "nas"] as const)(
    "%s uses indexed metadata and keeps the proxy behind a short-lived range grant",
    async (id) => {
      const { provider, source, issue, tickets, request, refresh, ref } =
        fixture(id);
      const descriptor = assertConnectorDescriptor(
        provider.descriptor(),
        "media",
      );
      expect(descriptor).toMatchObject({
        id,
        displayName: id.toUpperCase(),
        setupMode: "credentials",
        capabilities: expect.arrayContaining([
          "http-range",
          "direct-play",
          "episode-search",
        ]),
      });
      expect(descriptor.capabilities).not.toContain("media-details");
      expect(descriptor.privacySummary.includes("without encryption")).toBe(
        id === "ftp",
      );
      expect(descriptor.credentialFields).toContainEqual(
        expect.objectContaining({ id: "password", secret: true }),
      );
      const fields = descriptor.credentialFields.map((field) => field.id);
      expect(fields.includes("hostKey")).toBe(id === "sftp");
      expect(fields.includes("share")).toBe(id === "nas");
      expect(
        ProviderHealthSchema.parse(await provider.health(context)),
      ).toMatchObject({
        status: "healthy",
        code: null,
        checkedAt: now().toISOString(),
      });
      expect(source.files).not.toHaveBeenCalled();

      const signal = new AbortController().signal;
      const scope = { ...context, signal };
      const variant = MediaVariantSchema.parse(
        await provider.inspect(ref, scope),
      );
      assertConnectorAttribution(descriptor, variant);
      expect(variant).toMatchObject({
        ref,
        variantId: first.id,
        directPlay: true,
        supportsHttpRange: true,
        format: {
          container: "mkv",
          resolution: "1080p",
          videoCodec: "H.265",
          audioLanguages: ["cs"],
        },
      });
      expect(source.url).not.toHaveBeenCalled();
      const grant = await provider.createPlayback(request, scope);
      expect(grant).toMatchObject({
        providerId: id,
        titleId: query.titleId,
        variantId: first.id,
        supportsHttpRange: true,
        url: "/api/v1/playback/grants/" + grant.grantId,
        expiresAt: "2026-12-19T13:01:00.000Z",
      });
      expect(JSON.stringify({ variant, grant })).not.toMatch(
        /127\.0\.0\.1|private|token/,
      );
      expect(source.files).toHaveBeenLastCalledWith(profileId, signal);
      expect(source.url).toHaveBeenCalledExactlyOnceWith(
        profileId,
        first,
        signal,
      );
      expect(tickets.get(grant.grantId)).toMatchObject({
        profileId,
        providerId: id,
        candidateId: first.id,
        variantId: first.id,
        seasonNumber: 1,
        episodeNumber: 2,
        directUrl: proxyURL,
        supportsHttpRange: true,
        sourceSizeBytes: first.sizeBytes,
        sourceFilename: first.name,
      });
      source.url.mockResolvedValueOnce(proxyURL + "-renewed");
      await expect(
        provider.refreshPlaybackSource(refresh, scope),
      ).resolves.toBe(proxyURL + "-renewed");
      expect(issue).toHaveBeenCalledTimes(1);
    },
  );

  it("matches normalized titles and original names, keeping movies and episodes separate", async () => {
    const { provider, source } = fixture();
    const results = await provider.search(query, context);
    expect(results.map((item) => item.ref.candidateId)).toEqual([
      "m",
      "original",
    ]);
    expect(results[0]).toMatchObject({
      releaseName: movie.name,
      seasonNumber: null,
      episodeNumber: null,
    });
    for (const result of results)
      assertConnectorAttribution(
        provider.descriptor(),
        MediaCandidateSchema.parse(result),
      );
    const series = { ...query, kind: "series" as const };
    const episodes = await provider.search(series, context);
    expect(
      episodes.map((item) => [item.seasonNumber, item.episodeNumber]),
    ).toEqual([
      [2, 3],
      [1, 2],
      [1, 3],
      [1, 1],
    ]);
    const season = { ...series, seasonNumber: 1 };
    expect(await provider.search({ ...season, limit: 1 }, context)).toEqual([
      episodes[1],
    ]);
    expect(
      await provider.search({ ...season, episodeNumber: 3 }, context),
    ).toEqual([episodes[2]]);
    expect(
      await provider.search(
        { ...query, title: "...", originalTitle: null },
        context,
      ),
    ).toEqual([]);
    expect(source.url).not.toHaveBeenCalled();
  });

  it("pages Fast Search by file name and leaves episode and format extraction to the result projection", async () => {
    const { provider, source, ref } = fixture();
    const params = { query: "CZ řEKa", limit: 1, offset: 2 };
    const results = await provider.searchText(params, context);
    expect(results).toEqual([
      expect.objectContaining({
        ref,
        releaseName: first.name,
        sizeBytes: first.sizeBytes,
        episodeNumber: null,
        seasonNumber: null,
      }),
    ]);
    expect(
      directSearchItems(params.query, results, params.offset),
    ).toMatchObject([
      {
        providerId: "sftp",
        candidateId: first.id,
        providerRank: 2,
        downloadable: false,
        format: {
          container: "mkv",
          resolution: "1080p",
          videoCodec: "H.265",
          audioLanguages: ["cs"],
        },
        episode: { seasonNumber: 1, episodeNumber: 2 },
      },
    ]);
    expect(
      await provider.searchText(
        { ...params, query: "Řeka missing", offset: 0 },
        context,
      ),
    ).toEqual([]);
    expect(source.url).not.toHaveBeenCalled();
  });

  it("uses the default index only for default contexts and rejects cross-profile playback", async () => {
    const { provider, source, ref, request, refresh, issue } = fixture();
    const disconnected = { ...context, profileId: "offline" };
    await expect(provider.health(disconnected)).resolves.toMatchObject({
      status: "unavailable",
      code: "PERMISSION_MISSING",
    });
    expect(await provider.search(query, disconnected)).toEqual([]);
    expect(
      await provider.searchText(
        { query: "river", offset: 0, limit: 1 },
        disconnected,
      ),
    ).toEqual([]);
    await expect(
      provider.refreshPlaybackSource(refresh, disconnected),
    ).rejects.toThrow();
    await expect(
      provider.createPlayback({ ...request, profileId: "default" }, context),
    ).rejects.toThrow();
    expect(source.files).not.toHaveBeenCalled();
    const fallback = { ...context, profileId: null };
    expect(
      (await provider.search(query, fallback)).map(
        (item) => item.ref.candidateId,
      ),
    ).toEqual([movie.id]);
    expect(source.files).toHaveBeenCalledWith("default", undefined);
    await expect(provider.inspect(ref, fallback)).rejects.toThrow();
    await expect(
      provider.createPlayback({ ...request, profileId: "default" }, fallback),
    ).rejects.toThrow();
    expect(source.url).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
  });

  it("rechecks the provider, variant and indexed file before each playback or refresh", async () => {
    const { provider, source, request, refresh, ref, issue } = fixture();
    await expect(
      provider.inspect({ ...ref, providerId: "ftp" }, context),
    ).rejects.toThrow();
    await expect(
      provider.createPlayback(
        {
          ...request,
          variant: { ...request.variant, variantId: movie.id },
        },
        context,
      ),
    ).rejects.toThrow();
    await expect(
      provider.refreshPlaybackSource(
        { ...refresh, variantId: movie.id },
        context,
      ),
    ).rejects.toThrow();
    expect(source.files).not.toHaveBeenCalled();
    await provider.inspect(ref, context);
    source.files.mockResolvedValue([movie]);
    await expect(provider.createPlayback(request, context)).rejects.toThrow();
    await expect(
      provider.refreshPlaybackSource(refresh, context),
    ).rejects.toThrow();
    expect(source.url).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
  });

  it("suppresses paths, invalid index entries, credentials and non-proxy URLs", async () => {
    const { provider, source, request, issue } = fixture();
    source.files.mockResolvedValue([
      { ...movie, id: "private/film" },
      { ...movie, name: "private\\Řeka.mp4" },
      { ...movie, sizeBytes: -1 },
    ]);
    expect(await provider.search(query, context)).toEqual([]);
    expect(
      await provider.searchText(
        { query: "Řeka", offset: 0, limit: 5 },
        context,
      ),
    ).toEqual([]);
    await expect(
      provider.inspect({ providerId: "sftp", candidateId: movie.id }, context),
    ).rejects.toThrow();
    source.files.mockResolvedValue(files);
    source.files.mockRejectedValueOnce(new Error("private/password"));
    await expect(provider.search(query, context)).rejects.toThrow(
      "sftp request failed (network)",
    );
    for (const url of [
      "file:///private",
      "invalid private address",
      "https://example.org/private",
      "ftp://127.0.0.1:123/file",
      "http://user:password@127.0.0.1:1234/private",
      "http://192.168.1.1:1234/private",
    ]) {
      source.url.mockResolvedValueOnce(url);
      await expect(provider.createPlayback(request, context)).rejects.toThrow(
        "sftp request failed (invalid-response)",
      );
    }
    expect(issue).not.toHaveBeenCalled();
  });

  it("discards work after cancellation or disconnect before a grant is issued", async () => {
    const { provider, source, request, issue } = fixture();
    const controller = new AbortController();
    const scope = { ...context, signal: controller.signal };
    source.url.mockImplementationOnce(async () => {
      controller.abort();
      return proxyURL;
    });
    await expect(provider.createPlayback(request, scope)).rejects.toMatchObject(
      { name: "AbortError" },
    );
    await expect(provider.search(query, scope)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(source.files).toHaveBeenCalledTimes(1);
    source.url.mockImplementationOnce(async () => {
      source.configured.mockReturnValue(false);
      return proxyURL;
    });
    await expect(provider.createPlayback(request, context)).rejects.toThrow();
    expect(issue).not.toHaveBeenCalled();
  });
});
