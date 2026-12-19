import {
  MediaCandidateRefSchema,
  MediaSearchRequestSchema,
  MediaTextSearchRequestSchema,
  PlaybackGrantSchema,
  PlaybackSourceRefreshRequestSchema,
  PlaybackRequestSchema,
  ProviderHealthSchema,
  type MediaCandidate,
  type MediaCandidateRef,
  type MediaProvider,
  type MediaSearchRequest,
  type MediaTextSearchRequest,
  type MediaVariant,
  type PlaybackGrant,
  type PlaybackLanguageAvailability,
  type PlaybackMediaInfo,
  type PlaybackRequest,
  type ProviderContext,
  type ProviderDescriptor,
  type ProviderHealth,
} from "@streamer-ai/contracts";
import { randomUUID } from "node:crypto";
import { ProviderRequestError } from "../integrations/provider-http.js";
import { formatFromMeasuredMedia } from "../integrations/release-name.js";
import {
  WebshareClient,
  type WebshareFileInfo,
  type WebshareSearchItem,
} from "./webshare-client.js";
import type { PlaybackTicketInput } from "../services/playback-ticket-store.js";
import {
  traceDiscovery,
  type DiscoveryDiagnosticSink,
} from "../services/discovery-diagnostics.js";

const CONNECTOR_VERSION = "0.1.0";

export interface WebshareMediaProviderOptions {
  searchLimit?: () => number;
  client: WebshareClient;
  /** Stores the direct URL ephemerally and returns a same-origin ticket path. */
  issuePlaybackTicket: (input: PlaybackTicketInput) => Promise<string> | string;
  /** Reads verified audio and playable subtitle tracks after the source check. */
  probeMedia?: (directUrl: string) => Promise<PlaybackMediaInfo>;
  now?: () => Date;
  diagnostic?: DiscoveryDiagnosticSink;
}

function provenance(retrievedAt: string) {
  return {
    providerId: "webshare",
    retrievedAt,
    connectorVersion: CONNECTOR_VERSION,
    confidence: 1,
    validationState: "verified" as const,
    expiresAt: null,
  };
}

function isVideoType(type: string | null): boolean {
  return (
    type === null ||
    /^(?:video|mkv|mp4|avi|webm|mov|m4v|mpg|mpeg|ts|m2ts)$/i.test(type.trim())
  );
}

/** Deterministic media adapter; it never exposes WST or a Webshare direct URL. */
export class WebshareMediaProvider implements MediaProvider {
  readonly #diagnostic: DiscoveryDiagnosticSink | undefined;
  readonly #client: WebshareClient;
  readonly #searchLimit: () => number;
  readonly #issuePlaybackTicket: WebshareMediaProviderOptions["issuePlaybackTicket"];
  readonly #probeMedia: WebshareMediaProviderOptions["probeMedia"];
  readonly #now: () => Date;
  readonly #languageCache = new Map<
    string,
    {
      expiresAt: number;
      languages: PlaybackLanguageAvailability;
    }
  >();
  readonly #probeJobs = new Map<
    string,
    Promise<PlaybackLanguageAvailability | void>
  >();

  constructor(options: WebshareMediaProviderOptions) {
    this.#diagnostic = options.diagnostic;
    this.#client = options.client;
    this.#searchLimit = options.searchLimit ?? (() => 100);
    this.#issuePlaybackTicket = options.issuePlaybackTicket;
    this.#probeMedia = options.probeMedia;
    this.#now = options.now ?? (() => new Date());
  }

  descriptor(): ProviderDescriptor & { family: "media" } {
    return {
      id: "webshare",
      family: "media",
      displayName: "Webshare",
      connectorVersion: CONNECTOR_VERSION,
      capabilities: [
        "movie-search",
        "episode-search",
        "direct-play",
        "https",
        "media-details",
      ],
      supportedLocales: ["cs", "en", "de"],
      setupMode: "credentials",
      credentialFields: [
        {
          id: "username",
          label: "Username",
          input: "text",
          required: true,
          secret: false,
        },
        {
          id: "password",
          label: "Password",
          input: "password",
          required: true,
          secret: true,
        },
      ],
      canAutoDetect: false,
      supportsRecheck: true,
      supportsDisconnect: true,
      documentationUrl: "https://webshare.cz/apidoc/",
      privacySummary:
        "Canonical title searches and playback requests are sent to Webshare; credentials stay on the home server.",
    };
  }

  async health(context: ProviderContext): Promise<ProviderHealth> {
    const configured = await this.#client
      .forProfile(context.profileId ?? "default")
      .hasCredential();
    return ProviderHealthSchema.parse({
      status: configured ? "degraded" : "unavailable",
      checkedAt: this.#now().toISOString(),
      latencyMs: null,
      code: configured ? null : "INVALID_CREDENTIALS",
      connectorVersion: CONNECTOR_VERSION,
    });
  }

  async search(
    rawRequest: MediaSearchRequest,
    context: ProviderContext,
  ): Promise<MediaCandidate[]> {
    const request = MediaSearchRequestSchema.parse(rawRequest);
    const episode =
      request.seasonNumber !== null && request.episodeNumber !== null
        ? ` ${request.episodeSearchTerm ?? `S${String(request.seasonNumber).padStart(2, "0")}E${String(request.episodeNumber).padStart(2, "0")}`}`
        : "";
    // Episode release names frequently omit the series premiere year. Keeping
    // it in the deep-search query would hide otherwise valid SxxEyy files.
    const query = `${request.originalTitle ?? request.title}${
      episode || request.year === null ? "" : ` ${request.year}`
    }${episode}`;
    traceDiscovery(this.#diagnostic, context, "DISCOVERY_PROVIDER_SEARCH", {
      providerId: "webshare",
      titleId: request.titleId,
      query,
      limit: request.limit,
    });
    const result = await this.#client
      .forProfile(context.profileId ?? "default")
      .search(
        { query, limit: Math.min(request.limit, this.#searchLimit()) },
        context.signal,
      );
    return this.#candidates(
      result.items,
      request.seasonNumber,
      request.episodeNumber,
    );
  }

  async searchText(
    rawRequest: MediaTextSearchRequest,
    context: ProviderContext,
  ): Promise<MediaCandidate[]> {
    const request = MediaTextSearchRequestSchema.parse(rawRequest);
    const result = await this.#client
      .forProfile(context.profileId ?? "default")
      .search(
        {
          query: request.query,
          limit: Math.min(request.limit, this.#searchLimit()),
          offset: request.offset,
        },
        context.signal,
      );
    return this.#candidates(result.items, null, null);
  }

  #candidates(
    items: WebshareSearchItem[],
    seasonNumber: number | null,
    episodeNumber: number | null,
  ): MediaCandidate[] {
    const retrievedAt = this.#now().toISOString();
    return items
      .filter((item) => !item.passwordProtected)
      .map((item) => ({
        ref: { providerId: "webshare", candidateId: item.ident },
        releaseName: item.name,
        sizeBytes: item.size,
        seasonNumber,
        episodeNumber,
        confidence: 0.5,
        ...(item.positiveVotes !== null && item.negativeVotes !== null
          ? {
              qualityVotes: {
                positive: item.positiveVotes,
                negative: item.negativeVotes,
              },
            }
          : {}),
        provenance: {
          ...provenance(retrievedAt),
          confidence: 0.5,
          validationState: "derived" as const,
        },
      }));
  }

  private async inspectFile(
    rawCandidate: MediaCandidateRef,
    context: ProviderContext,
  ): Promise<{ variant: MediaVariant; file: WebshareFileInfo }> {
    const candidate = MediaCandidateRefSchema.parse(rawCandidate);
    if (candidate.providerId !== "webshare") {
      throw new ProviderRequestError("webshare", "invalid-response", false);
    }
    const file = await this.#client
      .forProfile(context.profileId ?? "default")
      .fileInfo(candidate.candidateId, context.signal);
    if (
      !file.downloadable ||
      file.passwordProtected ||
      file.copyrighted ||
      !isVideoType(file.type)
    ) {
      throw new ProviderRequestError("webshare", "forbidden", false);
    }
    return {
      file,
      variant: {
        ref: candidate,
        variantId: candidate.candidateId,
        format: formatFromMeasuredMedia(file.name, file.type, file.media),
        ...(file.qualityVotes ? { qualityVotes: file.qualityVotes } : {}),
        directPlay: true,
        supportsHttpRange: true,
        embeddedSubtitles: [],
        provenance: provenance(this.#now().toISOString()),
        expiresAt: null,
      },
    };
  }

  async inspect(
    rawCandidate: MediaCandidateRef,
    context: ProviderContext,
  ): Promise<MediaVariant> {
    return (await this.inspectFile(rawCandidate, context)).variant;
  }

  async createPlayback(
    rawRequest: PlaybackRequest,
    context: ProviderContext,
  ): Promise<PlaybackGrant> {
    const request = PlaybackRequestSchema.parse(rawRequest);
    if (request.variant.providerId !== "webshare") {
      throw new ProviderRequestError("webshare", "invalid-response", false);
    }
    // Required just-in-time restriction and availability recheck.
    const { variant, file } = await this.inspectFile(
      {
        providerId: request.variant.providerId,
        candidateId: request.variant.candidateId,
      },
      context,
    );
    if (variant.variantId !== request.variant.variantId) {
      throw new ProviderRequestError("webshare", "invalid-response", false);
    }
    return this.issueGrant(request, file, variant, context);
  }

  async prepareCandidatePlayback(
    candidate: MediaCandidateRef,
    request: Omit<PlaybackRequest, "variant">,
    context: ProviderContext,
  ): Promise<{ playback: PlaybackGrant; variant: MediaVariant }> {
    const { variant, file } = await this.inspectFile(candidate, context);
    const playback = await this.issueGrant(
      { ...request, variant: { ...candidate, variantId: variant.variantId } },
      file,
      variant,
      context,
    );
    return { playback, variant };
  }

  private async issueGrant(
    request: PlaybackRequest,
    file: WebshareFileInfo,
    variant: MediaVariant,
    context: ProviderContext,
  ): Promise<PlaybackGrant> {
    const directUrl = await this.#client
      .forProfile(context.profileId ?? "default")
      .createVideoLink(request.variant.candidateId);
    const grantId = randomUUID();
    const expiresAt = new Date(this.#now().getTime() + 60_000).toISOString();
    const ticketUrl = await this.#issuePlaybackTicket({
      grantId,
      profileId: request.profileId,
      providerId: "webshare",
      titleId: request.titleId,
      seasonNumber: request.seasonNumber ?? null,
      episodeNumber: request.episodeNumber ?? null,
      candidateId: request.variant.candidateId,
      variantId: variant.variantId,
      directUrl,
      expiresAt,
      supportsHttpRange: true,
      sourceSizeBytes: file.size,
      sourceFilename: file.name,
    });
    return PlaybackGrantSchema.parse({
      grantId,
      titleId: request.titleId,
      providerId: "webshare",
      variantId: variant.variantId,
      url: ticketUrl,
      supportsHttpRange: true,
      expiresAt,
      embeddedSubtitles: variant.embeddedSubtitles,
    });
  }

  async refreshPlaybackSource(
    rawRequest: Parameters<
      NonNullable<MediaProvider["refreshPlaybackSource"]>
    >[0],
    context: ProviderContext,
  ): Promise<string> {
    const request = PlaybackSourceRefreshRequestSchema.parse(rawRequest);
    if (request.candidate.providerId !== "webshare") {
      throw new ProviderRequestError("webshare", "invalid-response", false);
    }
    return this.#client
      .forProfile(context.profileId ?? "default")
      .createVideoLink(request.candidate.candidateId);
  }

  async checkPlayback(
    rawCandidate: MediaCandidateRef,
    context: ProviderContext,
  ): Promise<PlaybackLanguageAvailability | void> {
    const candidate = MediaCandidateRefSchema.parse(rawCandidate);
    if (candidate.providerId !== "webshare") {
      throw new ProviderRequestError("webshare", "invalid-response", false);
    }
    const variant = await this.inspect(candidate, context);
    // createVideoLink performs a byte-range probe but does not issue a ticket.
    const directUrl = await this.#client
      .forProfile(context.profileId ?? "default")
      .createVideoLink(candidate.candidateId);
    if (!this.#probeMedia) return;
    const cacheKey = `${context.profileId ?? "default"}:${candidate.candidateId}`;
    const cached = this.#languageCache.get(cacheKey);
    if (cached && cached.expiresAt > this.#now().getTime())
      return cached.languages;
    const active = this.#probeJobs.get(cacheKey);
    if (active) return active;
    const job = this.#probeMedia(directUrl)
      .then((media: PlaybackMediaInfo) => {
        const taggedAudio = media.audioTracks
          .map((track) => track.language?.toLowerCase())
          .filter((language): language is string =>
            Boolean(language && language !== "und"),
          );
        const languages: PlaybackLanguageAvailability = {
          audioLanguages: [
            ...new Set(
              taggedAudio.length > 0
                ? taggedAudio
                : variant.format.audioLanguages,
            ),
          ],
          subtitleLanguages: [
            ...new Set(
              media.subtitleTracks.map(
                (track) => track.language?.toLowerCase() ?? "und",
              ),
            ),
          ],
        };
        if (this.#languageCache.size >= 500) {
          const oldest = this.#languageCache.keys().next().value;
          if (oldest) this.#languageCache.delete(oldest);
        }
        this.#languageCache.set(cacheKey, {
          expiresAt: this.#now().getTime() + 10 * 60_000,
          languages,
        });
        return languages;
      })
      .catch(() => undefined)
      .finally(() => this.#probeJobs.delete(cacheKey));
    this.#probeJobs.set(cacheKey, job);
    return job;
  }
}
