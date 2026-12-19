import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  assertConnectorAttribution,
  assertConnectorDescriptor,
  CanonicalTitlePayloadSchema,
  ConnectorFailure,
  DiscoveryFeedRequestSchema,
  ExternalEntityRefSchema,
  MetadataCandidateSchema,
  MetadataSearchQuerySchema,
  ProviderHealthSchema,
  SeriesStructureSchema,
  SourceRatingSchema,
  SubtitleCandidateSchema,
  SubtitleAssetSchema,
  SubtitleCandidateRefSchema,
  type ProviderContext,
  type ProviderDescriptor,
  type MetadataProvider,
  type SubtitleProvider,
  type ExternalEntityRef,
  type FieldProvenance,
} from "@streamer-ai/contracts";
import { MAX_PACKAGE_BYTES, type PluginPackage } from "@streamer-ai/sdk";
import { parsePluginJson, type PluginTransport } from "./transport.js";

function ensure(value: unknown): asserts value {
  if (!value) throw new Error("Invalid service result.");
}

/** Each operation explicitly projects its allowed input. Context, filesystem
 * references and credentials never cross the network boundary. */
export function createPluginAdapter(
  pkg: PluginPackage,
  transport: PluginTransport,
  now: () => Date,
  lifetime: AbortSignal,
) {
  const { adapter, manifest } = pkg;
  const { id, version, category } = manifest;
  const descriptor: ProviderDescriptor = {
    id,
    family: category,
    contractVersion: 1,
    connectorVersion: version,
    displayName: manifest.name,
    supportedLocales: ["cs", "en", "de"],
    capabilities:
      category === "metadata"
        ? ["movies", "series", "series-structure", "ratings", "discovery-feeds"]
        : ["movie-search", "episode-search", "srt", "vtt"],
    setupMode: "none",
    credentialFields: [],
    canAutoDetect: false,
    supportsRecheck: true,
    supportsDisconnect: false,
    privacySummary: manifest.description,
    documentationUrl: null,
  };
  let active = 0;
  async function remote<T>(
    operation: string,
    request: object,
    context: ProviderContext,
    parse: (data: unknown) => T,
  ): Promise<T> {
    if (active >= 4)
      throw new ConnectorFailure({
        providerId: id,
        operation,
        category: "RATE_LIMITED",
        retryable: true,
        retryAfterMs: 500,
      });
    active++;
    let received = false;
    try {
      ensure(adapter.type === "http-json");
      const timeout = Math.min(
        10000,
        Date.parse(context.deadlineAt) - now().getTime(),
      );
      ensure(timeout > 0);
      const signal = AbortSignal.any([
        lifetime,
        AbortSignal.timeout(timeout),
        ...(context.signal ? [context.signal] : []),
      ]);
      signal.throwIfAborted();
      const bytes = await transport(adapter.endpoint, {
        purpose: "adapter",
        signal,
        limit: MAX_PACKAGE_BYTES,
        body: JSON.stringify({
          schemaVersion: 1,
          operation,
          request,
          locale: context.locale,
        }),
      });
      signal.throwIfAborted();
      received = true;
      return parse(parsePluginJson(bytes));
    } catch {
      throw new ConnectorFailure({
        providerId: id,
        operation,
        category: received ? "INVALID_RESPONSE" : "PROVIDER_UNAVAILABLE",
        retryable: !received,
        retryAfterMs: null,
      });
    } finally {
      active--;
    }
  }
  async function health(context: ProviderContext) {
    lifetime.throwIfAborted();
    if (adapter.type === "subtitle-pack")
      return {
        status: "healthy" as const,
        checkedAt: now().toISOString(),
        latencyMs: null,
        code: null,
        connectorVersion: version,
      };
    return remote("health", {}, context, (data) => {
      const result = ProviderHealthSchema.parse(data);
      ensure(result.connectorVersion === version);
      return result;
    });
  }
  const provenance = (): FieldProvenance => ({
    providerId: id,
    connectorVersion: version,
    retrievedAt: now().toISOString(),
    expiresAt: null,
    confidence: 1,
    validationState: "verified",
  });
  if (category === "subtitle") {
    const provider: SubtitleProvider = {
      descriptor: () => assertConnectorDescriptor(descriptor, "subtitle"),
      health,
      async search(
        { title, kind, year, seasonNumber, episodeNumber, languages },
        context,
      ) {
        lifetime.throwIfAborted();
        if (adapter.type === "subtitle-pack") {
          return adapter.tracks.flatMap((track, index) => {
            if (
              track.title.toLowerCase() !== title.toLowerCase() ||
              (track.year !== null && year !== null && track.year !== year) ||
              (track.episode === null) !== (kind === "movie") ||
              track.episode !== episodeNumber ||
              track.season !== seasonNumber ||
              !languages.some(
                (lang) => lang.toLowerCase() === track.language.toLowerCase(),
              )
            )
              return [];
            return [
              {
                ref: { providerId: id, candidateId: String(index) },
                releaseName: track.releaseName,
                language: track.language,
                format: track.format,
                hearingImpaired: false,
                matchConfidence: 1,
                provenance: provenance(),
              },
            ];
          });
        }
        return remote(
          "search",
          { title, kind, year, seasonNumber, episodeNumber, languages },
          context,
          (data) => {
            const results = SubtitleCandidateSchema.array()
              .max(100)
              .parse(data);
            for (const result of results)
              assertConnectorAttribution(descriptor, result);
            return results;
          },
        );
      },
      async fetch(reference, context) {
        lifetime.throwIfAborted();
        const ref = SubtitleCandidateRefSchema.parse(reference);
        ensure(ref.providerId === id);
        if (adapter.type === "subtitle-pack") {
          const track = adapter.tracks[Number(ref.candidateId)];
          ensure(track && String(Number(ref.candidateId)) === ref.candidateId);
          return {
            ref,
            language: track.language,
            format: track.format,
            content: track.content,
            checksumSha256: createHash("sha256")
              .update(track.content)
              .digest("hex"),
            provenance: provenance(),
          };
        }
        return remote("fetch", ref, context, (data) => {
          const asset = SubtitleAssetSchema.parse(data);
          assertConnectorAttribution(descriptor, asset);
          ensure(asset.ref.candidateId === ref.candidateId);
          return asset;
        });
      },
    };
    return { family: "subtitle" as const, provider };
  }
  ensure(category === "metadata" && adapter.type === "http-json");
  function candidates(data: unknown) {
    const results = MetadataCandidateSchema.array().max(100).parse(data);
    for (const result of results) {
      assertConnectorAttribution(descriptor, result);
      ensure(result.kind === result.ref.entityType);
    }
    return results;
  }
  function own(ref: ExternalEntityRef) {
    ensure(ref.providerId === id);
    return ExternalEntityRefSchema.parse(ref);
  }
  function check(provenance: FieldProvenance) {
    ensure(
      provenance.providerId === id && provenance.connectorVersion === version,
    );
  }
  const provider: MetadataProvider = {
    descriptor: () => assertConnectorDescriptor(descriptor, "metadata"),
    health,
    search: (query, context) =>
      remote(
        "search",
        MetadataSearchQuerySchema.parse(query),
        context,
        candidates,
      ),
    getFeed: (request, context) =>
      remote(
        "getFeed",
        DiscoveryFeedRequestSchema.parse(request),
        context,
        candidates,
      ),
    getTitle: (ref, context) =>
      remote("getTitle", own(ref), context, (data) => {
        const result = CanonicalTitlePayloadSchema.parse(data);
        ensure(
          isDeepStrictEqual(result.ref, ref) &&
            result.kind === ref.entityType &&
            result.fieldProvenance.title,
        );
        for (const field of Object.values(result.fieldProvenance)) check(field);
        for (const item of result.localizedTitles) check(item.provenance);
        // Browsers must not be directed to an arbitrary host by an adapter.
        return { ...result, posterUrl: null, backdropUrl: null };
      }),
    getRatings: (ref, context) =>
      remote("getRatings", own(ref), context, (data) => {
        const results = SourceRatingSchema.array().max(12).parse(data);
        for (const result of results) {
          ensure(result.provenance);
          check(result.provenance);
        }
        return results;
      }),
    getSeriesStructure: (ref, context) =>
      remote("getSeriesStructure", own(ref), context, (data) => {
        const result = SeriesStructureSchema.parse(data);
        ensure(
          ref.entityType === "series" &&
            isDeepStrictEqual(result.seriesRef, ref),
        );
        check(result.provenance);
        for (const season of result.seasons) {
          ensure(season.ref.entityType === "season");
          assertConnectorAttribution(descriptor, season);
          for (const episode of season.episodes) {
            ensure(episode.ref.entityType === "episode");
            assertConnectorAttribution(descriptor, episode);
          }
        }
        return result;
      }),
  };
  return { family: "metadata" as const, provider };
}
