import { z } from "zod";
import { MediaLanguageSchema, TitleLanguagesSchema } from "./onboarding.js";

import {
  CatalogTitleSchema,
  DiscoveryRequestSchema,
  MediaFormatSchema,
  MediaKindSchema,
  SourceRatingSchema,
  type PlaybackLanguageAvailability,
} from "./media.js";
import {
  ExternalEntityRefSchema,
  FieldProvenanceSchema,
  ProviderDescriptorSchema,
  type ExternalEntityRef,
  type ProviderContext,
  type ProviderDescriptor,
  type ProviderHealth,
} from "./provider-common.js";

type FamilyDescriptor<TFamily extends ProviderDescriptor["family"]> = Omit<
  ProviderDescriptor,
  "family"
> & { family: TFamily };

export type MetadataProviderDescriptor = FamilyDescriptor<"metadata">;
export type MediaProviderDescriptor = FamilyDescriptor<"media">;
export type SubtitleProviderDescriptor = FamilyDescriptor<"subtitle">;
export type SearchProviderDescriptor = FamilyDescriptor<"search">;
export type AgentProviderDescriptor = FamilyDescriptor<"agent">;
export type SyncProviderDescriptor = FamilyDescriptor<"sync">;

export const MetadataSearchQuerySchema = z
  .object({
    query: z.string().trim().min(1).max(500),
    kind: MediaKindSchema.nullable(),
    year: z.number().int().min(1870).max(2200).nullable(),
    person: z.string().trim().min(1).max(160).nullable(),
    locale: z.string().trim().min(2).max(16),
    limit: z.number().int().min(1).max(50),
  })
  .strict();
export type MetadataSearchQuery = z.infer<typeof MetadataSearchQuerySchema>;

/** Broad catalog discovery by catalog genres, rather than a title-text search.
 * `completeOnly` means an ended TV run; episode playback is checked separately.
 */
export const MetadataDiscoveryRequestSchema = z
  .object({
    kind: MediaKindSchema,
    genres: z.array(z.string().trim().min(1).max(60)).max(3),
    excludeGenres: z.array(z.string().trim().min(1).max(60)).max(6).optional(),
    yearFrom: z.int().min(1870).max(2200).optional(),
    yearTo: z.int().min(1870).max(2200).optional(),
    person: z.string().trim().min(1).max(160).optional(),
    completeOnly: z.boolean(),
    locale: z.string().trim().min(2).max(16),
    limit: z.number().int().min(1).max(50),
  })
  .strict()
  .refine(
    (r) =>
      r.genres.length ||
      r.excludeGenres?.length ||
      r.person ||
      r.yearFrom ||
      r.yearTo,
    "At least one discovery filter is required.",
  )
  .refine(
    (r) => !r.yearFrom || !r.yearTo || r.yearFrom <= r.yearTo,
    "Invalid discovery year range.",
  )
  .refine((request) => !request.completeOnly || request.kind === "series", {
    message: "Complete-only discovery requires a series kind.",
    path: ["kind"],
  });
export type MetadataDiscoveryRequest = z.infer<
  typeof MetadataDiscoveryRequestSchema
>;

export const MetadataCandidateSchema = z
  .object({
    ref: ExternalEntityRefSchema,
    kind: MediaKindSchema,
    title: z.string().trim().min(1).max(240),
    originalTitle: z.string().trim().min(1).max(240).nullable(),
    year: z.number().int().min(1870).max(2200).nullable(),
    confidence: z.number().min(0).max(1),
    provenance: FieldProvenanceSchema,
  })
  .strict();
export type MetadataCandidate = z.infer<typeof MetadataCandidateSchema>;

export const CanonicalTitlePayloadSchema = z
  .object({
    ref: ExternalEntityRefSchema,
    kind: MediaKindSchema,
    title: z.string().trim().min(1).max(240),
    originalTitle: z.string().trim().min(1).max(240).nullable(),
    /** Original production language, independent of the requested display locale. */
    originalLanguage: z
      .string()
      .regex(/^[a-z]{2}$/)
      .optional(),
    localizedTitles: z
      .array(
        z
          .object({
            locale: z.string().trim().min(2).max(16),
            value: z.string().trim().min(1).max(240),
            provenance: FieldProvenanceSchema,
          })
          .strict(),
      )
      .max(50),
    year: z.number().int().min(1870).max(2200).nullable(),
    synopsis: z.string().trim().max(1_500),
    genres: z.array(z.string().trim().min(1).max(60)).max(20),
    posterUrl: z.string().url().nullable(),
    backdropUrl: z.string().url().nullable(),
    fieldProvenance: z.record(z.string().min(1), FieldProvenanceSchema),
  })
  .strict();
export type CanonicalTitlePayload = z.infer<typeof CanonicalTitlePayloadSchema>;

export const EpisodeStructureSchema = z
  .object({
    ref: ExternalEntityRefSchema,
    episodeNumber: z.number().int().positive(),
    title: z.string().trim().min(1).max(240),
    synopsis: z.string().trim().max(1_500).optional(),
    airDate: z.string().date().nullable(),
    runtimeMinutes: z.number().int().positive().nullable(),
    provenance: FieldProvenanceSchema,
  })
  .strict();
export type EpisodeStructure = z.infer<typeof EpisodeStructureSchema>;

export const SeasonStructureSchema = z
  .object({
    ref: ExternalEntityRefSchema,
    seasonNumber: z.number().int().nonnegative(),
    title: z.string().trim().min(1).max(240).nullable(),
    episodes: z.array(EpisodeStructureSchema).max(1_000),
    provenance: FieldProvenanceSchema,
  })
  .strict();
export type SeasonStructure = z.infer<typeof SeasonStructureSchema>;

export const SeriesStructureSchema = z
  .object({
    seriesRef: ExternalEntityRefSchema,
    seasons: z.array(SeasonStructureSchema).max(200),
    complete: z.boolean(),
    provenance: FieldProvenanceSchema,
  })
  .strict();
export type SeriesStructure = z.infer<typeof SeriesStructureSchema>;

export const DiscoveryFeedRequestSchema = z
  .object({
    feed: z.enum(["new-releases", "trending", "top-rated"]),
    kind: MediaKindSchema.nullable(),
    locale: z.string().trim().min(2).max(16),
    region: z.string().trim().length(2).nullable(),
    from: z.string().date().nullable(),
    to: z.string().date().nullable(),
    limit: z.number().int().min(1).max(100),
  })
  .strict();
export type DiscoveryFeedRequest = z.infer<typeof DiscoveryFeedRequestSchema>;

export const MediaSearchRequestSchema = z
  .object({
    titleId: z.string().trim().min(1).max(160),
    kind: MediaKindSchema,
    title: z.string().trim().min(1).max(240),
    originalTitle: z.string().trim().min(1).max(240).nullable(),
    year: z.number().int().min(1870).max(2200).nullable(),
    seasonNumber: z.number().int().nonnegative().nullable(),
    episodeNumber: z.number().int().positive().nullable(),
    episodeSearchTerm: z.string().trim().min(1).max(240).optional(),
    externalRefs: z.array(ExternalEntityRefSchema).max(20),
    limit: z.number().int().min(1).max(100),
  })
  .strict();
export type MediaSearchRequest = z.infer<typeof MediaSearchRequestSchema>;

/** Free-text search in a provider's own index (Fast Search), without a title. */
export const MediaTextSearchRequestSchema = z
  .object({
    query: z.string().trim().min(1).max(200),
    limit: z.number().int().min(1).max(100),
    offset: z.number().int().min(0).max(1_000),
  })
  .strict();
export type MediaTextSearchRequest = z.infer<
  typeof MediaTextSearchRequestSchema
>;

export const MediaCandidateRefSchema = z
  .object({
    providerId: z.string().trim().min(1).max(80),
    candidateId: z.string().trim().min(1).max(240),
  })
  .strict();
export type MediaCandidateRef = z.infer<typeof MediaCandidateRefSchema>;

export const MediaCandidateSchema = z
  .object({
    ref: MediaCandidateRefSchema,
    releaseName: z.string().trim().min(1).max(500),
    sizeBytes: z.number().int().nonnegative().nullable(),
    seasonNumber: z.number().int().nonnegative().nullable(),
    episodeNumber: z.number().int().positive().nullable(),
    confidence: z.number().min(0).max(1),
    provenance: FieldProvenanceSchema,
    qualityVotes: z
      .object({
        positive: z.number().int().nonnegative(),
        negative: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type MediaCandidate = z.infer<typeof MediaCandidateSchema>;

export const EmbeddedSubtitleTrackSchema = z
  .object({
    id: z.string().trim().min(1).max(160),
    language: z.string().trim().min(2).max(16),
    label: z.string().trim().min(1).max(120).nullable(),
    format: z.string().trim().min(1).max(24),
    forced: z.boolean(),
    hearingImpaired: z.boolean(),
  })
  .strict();
export type EmbeddedSubtitleTrack = z.infer<typeof EmbeddedSubtitleTrackSchema>;

export const MediaVariantSchema = z
  .object({
    ref: MediaCandidateRefSchema,
    variantId: z.string().trim().min(1).max(240),
    format: MediaFormatSchema,
    qualityVotes: MediaCandidateSchema.shape.qualityVotes,
    directPlay: z.boolean(),
    supportsHttpRange: z.boolean(),
    embeddedSubtitles: z.array(EmbeddedSubtitleTrackSchema).max(100),
    provenance: FieldProvenanceSchema,
    expiresAt: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();
export type MediaVariant = z.infer<typeof MediaVariantSchema>;

export const PlaybackRequestSchema = z
  .object({
    profileId: z.string().trim().min(1).max(120),
    titleId: z.string().trim().min(1).max(160),
    seasonNumber: z.number().int().nonnegative().nullable().optional(),
    episodeNumber: z.number().int().positive().nullable().optional(),
    variant: MediaCandidateRefSchema.extend({
      variantId: z.string().trim().min(1).max(240),
    }).strict(),
    startPositionSeconds: z.number().nonnegative(),
  })
  .strict();
export type PlaybackRequest = z.infer<typeof PlaybackRequestSchema>;

/** Server-only request to renew an expired direct source behind an active grant. */
export const PlaybackSourceRefreshRequestSchema = z
  .object({
    candidate: MediaCandidateRefSchema,
    variantId: z.string().trim().min(1).max(240),
  })
  .strict();
export type PlaybackSourceRefreshRequest = z.infer<
  typeof PlaybackSourceRefreshRequestSchema
>;

export const PlaybackGrantSchema = z
  .object({
    automaticSubtitleLookup: z.boolean().optional(),
    titleLanguages: TitleLanguagesSchema.optional(),
    grantId: z.string().trim().min(1).max(160),
    titleId: z.string().trim().min(1).max(160),
    providerId: z.string().trim().min(1).max(80),
    variantId: z.string().trim().min(1).max(240),
    url: z
      .string()
      .regex(
        /^\/api\/v1\/playback\/grants\/[A-Za-z0-9_-]{1,160}$/,
        "Expected a same-origin playback grant path",
      ),
    supportsHttpRange: z.boolean(),
    expiresAt: z.string().datetime({ offset: true }),
    embeddedSubtitles: z.array(EmbeddedSubtitleTrackSchema).max(100),
    sourceId: z
      .string()
      .regex(/^[a-f0-9]{32}$/)
      .optional(),
    sourceFallback: z.enum(["ai", "ranked"]).optional(),
  })
  .strict();
export type PlaybackGrant = z.infer<typeof PlaybackGrantSchema>;

export const PlaybackAudioTrackSchema = z
  .object({
    streamIndex: z.number().int().nonnegative(),
    codec: z.string().trim().min(1).max(80),
    channels: z.number().int().min(1).max(8),
    channelLayout: z.string().trim().max(80).nullable(),
    language: z.string().trim().max(16).nullable(),
    title: z.string().trim().max(80).nullable(),
  })
  .strict();
export type PlaybackAudioTrack = z.infer<typeof PlaybackAudioTrackSchema>;

export const PlaybackSubtitleTrackSchema = z
  .object({
    streamIndex: z.number().int().nonnegative(),
    codec: z.string().trim().min(1).max(80),
    language: z.string().trim().max(16).nullable(),
    title: z.string().trim().max(80).nullable(),
    source: z.literal("embedded").optional(),
    kind: z.literal("text").optional(),
    default: z.boolean().optional(),
    forced: z.boolean().optional(),
    hearingImpaired: z.boolean().optional(),
  })
  .strict();
export type PlaybackSubtitleTrack = z.infer<typeof PlaybackSubtitleTrackSchema>;

export const PlaybackVideoTrackSchema = z
  .object({
    streamIndex: z.number().int().nonnegative(),
    codec: z.string().trim().min(1).max(80),
    pixelFormat: z.string().trim().max(80).nullable(),
    language: z.string().trim().max(16).nullable(),
    title: z.string().trim().max(80).nullable(),
  })
  .strict();
export type PlaybackVideoTrack = z.infer<typeof PlaybackVideoTrackSchema>;

export const ExternalSubtitleTrackSchema = z
  .object({
    fileId: z.string().trim().min(1).max(240),
    filename: z.string().trim().min(1).max(500),
    extension: z.enum(["srt", "vtt", "ass", "ssa"]),
    language: z.string().trim().max(16).nullable(),
    forced: z.boolean(),
    default: z.boolean(),
    matchScore: z.number().min(0).max(1),
    matchType: z.enum(["exact", "language", "normalized", "fuzzy"]),
  })
  .strict();
export type ExternalSubtitleTrack = z.infer<typeof ExternalSubtitleTrackSchema>;

export const SubtitleCueSchema = z
  .object({
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
    text: z.string().min(1).max(4000),
    settings: z.string().max(200).optional(),
  })
  .strict();
export type SubtitleCue = z.infer<typeof SubtitleCueSchema>;

export const SubtitleWindowSchema = z
  .object({
    trackId: z.string().trim().min(1).max(260),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
    cues: z.array(SubtitleCueSchema).max(10_000),
  })
  .strict();
export type SubtitleWindow = z.infer<typeof SubtitleWindowSchema>;

export const TranscriptionEventSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("progress"),
      through: z.number().min(0).max(86401),
      cues: z
        .array(
          z
            .object({
              start: z.number().min(0).max(86401),
              end: z.number().positive().max(86401),
              text: z.string().trim().min(1).max(2048),
            })
            .strict()
            .refine((c) => c.end > c.start),
        )
        .max(1000),
    })
    .strict(),
  z
    .object({ type: z.literal("complete"), saved: z.boolean().optional() })
    .strict(),
  z.object({ type: z.literal("failed") }).strict(),
]);
export type TranscriptionEvent = z.infer<typeof TranscriptionEventSchema>;
// Playback only. Whisper output and stored transcripts contain originals exclusively.
export const TranscriptionStreamEventSchema = z.union([
  TranscriptionEventSchema,
  z
    .object({
      type: z.literal("translation"),
      texts: z.array(z.string().trim().min(1).max(4000)).min(1).max(16),
    })
    .strict(),
]);
export interface TranscriptionSetup {
  installed?: boolean;
  updateFailed?: boolean;
  busy?: boolean;
  supported: boolean;
  ready: boolean;
  state:
    "idle" | "downloading" | "installing" | "verifying" | "ready" | "error";
  receivedBytes: number;
  totalBytes: number;
  modelBytes: number;
}

export const PlaybackMediaInfoSchema = z
  .object({
    durationSeconds: z.number().positive().max(86_400).nullable(),
    videoCodec: z.string().trim().min(1).max(80),
    videoPixelFormat: z.string().trim().max(80).nullable(),
    container: z.string().trim().max(80).nullable().optional(),
    videoTracks: z.array(PlaybackVideoTrackSchema).max(20).optional(),
    audioTracks: z.array(PlaybackAudioTrackSchema).max(20),
    subtitleTracks: z.array(PlaybackSubtitleTrackSchema).max(20),
    externalSubtitleTracks: z
      .array(ExternalSubtitleTrackSchema)
      .max(20)
      .optional(),
    hasNonTextSubtitles: z.boolean().optional(),
    transcription: z.enum(["ready", "setup"]).optional(),
    savedTranscriptions: z
      .array(z.number().int().nonnegative())
      .max(20)
      .optional(),
    subtitleTranslation: z
      .object({
        trackId: z.string().min(1).max(260),
        storage: z.enum(["background", "saved"]).optional(),
        completedStarts: z
          .array(z.number().int().nonnegative().multipleOf(30000))
          .max(2880)
          .optional(),
        manualOnly: z.literal(true).optional(),
        agent: z.string().min(1).max(64).optional(),
        from: MediaLanguageSchema,
        to: MediaLanguageSchema,
      })
      .strict()
      .optional(),
    subtitleLookup: z.enum(["audio", "audio-and-manual"]).optional(),
    seekable: z.boolean().nullable().optional(),
    sourceSizeBytes: z.number().int().nonnegative().nullable().optional(),
    sourceVersion: z.string().trim().min(1).max(240).nullable().optional(),
  })
  .strict();
export type PlaybackMediaInfo = z.infer<typeof PlaybackMediaInfoSchema>;

export const SubtitleSearchRequestSchema = z
  .object({
    titleId: z.string().trim().min(1).max(160),
    kind: MediaKindSchema,
    title: z.string().trim().min(1).max(240),
    year: z.number().int().min(1870).max(2200).nullable(),
    seasonNumber: z.number().int().nonnegative().nullable(),
    episodeNumber: z.number().int().positive().nullable(),
    languages: z.array(z.string().trim().min(2).max(16)).min(1).max(20),
    mediaHash: z.string().trim().min(8).max(256).nullable(),
    releaseName: z.string().trim().min(1).max(500).nullable(),
  })
  .strict();
export type SubtitleSearchRequest = z.infer<typeof SubtitleSearchRequestSchema>;

export const SubtitleCandidateRefSchema = z
  .object({
    providerId: z.string().trim().min(1).max(80),
    candidateId: z.string().trim().min(1).max(240),
  })
  .strict();
export type SubtitleCandidateRef = z.infer<typeof SubtitleCandidateRefSchema>;

export const SubtitleCandidateSchema = z
  .object({
    ref: SubtitleCandidateRefSchema,
    language: z.string().trim().min(2).max(16),
    format: z.enum(["srt", "vtt", "ass", "ssa"]),
    releaseName: z.string().trim().min(1).max(500).nullable(),
    hearingImpaired: z.boolean(),
    matchConfidence: z.number().min(0).max(1),
    provenance: FieldProvenanceSchema,
  })
  .strict();
export type SubtitleCandidate = z.infer<typeof SubtitleCandidateSchema>;

export const SubtitleAssetSchema = z
  .object({
    ref: SubtitleCandidateRefSchema,
    language: z.string().trim().min(2).max(16),
    format: z.enum(["srt", "vtt", "ass", "ssa"]),
    content: z.string().min(1).max(10_000_000),
    checksumSha256: z.string().regex(/^[0-9a-f]{64}$/i),
    provenance: FieldProvenanceSchema,
  })
  .strict();
export type SubtitleAsset = z.infer<typeof SubtitleAssetSchema>;

export const WebSearchRequestSchema = z
  .object({
    query: z.string().trim().min(1).max(500),
    locale: z.string().trim().min(2).max(16),
    maxResults: z.number().int().min(1).max(20),
    allowedHosts: z.array(z.string().trim().min(1).max(253)).max(100),
    blockedHosts: z.array(z.string().trim().min(1).max(253)).max(100),
    publishedAfter: z.string().date().nullable(),
  })
  .strict();
export type WebSearchRequest = z.infer<typeof WebSearchRequestSchema>;

export const WebSearchResultSchema = z
  .object({
    url: z.string().url(),
    title: z.string().trim().min(1).max(500),
    snippet: z.string().trim().max(2_000),
    publishedAt: z.string().datetime({ offset: true }).nullable(),
    sanitized: z.literal(true),
    provenance: FieldProvenanceSchema,
  })
  .strict();
export type WebSearchResult = z.infer<typeof WebSearchResultSchema>;

export const WebSearchResponseSchema = z
  .object({
    results: z.array(WebSearchResultSchema).max(20),
    queryBudgetRemaining: z.number().int().nonnegative(),
    cacheExpiresAt: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();
export type WebSearchResponse = z.infer<typeof WebSearchResponseSchema>;

export const AgentCapabilitiesSchema = z
  .object({
    models: z.array(z.string().trim().min(1).max(160)).max(100),
    structuredOutput: z.boolean(),
    toolCalling: z.boolean(),
    maxContextTokens: z.number().int().positive(),
    maxOutputTokens: z.number().int().positive(),
    checkedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type AgentCapabilities = z.infer<typeof AgentCapabilitiesSchema>;

export const AgentGenerationRequestSchema = z
  .object({
    model: z.string().trim().min(1).max(160),
    messages: z
      .array(
        z
          .object({
            role: z.enum(["system", "user", "assistant", "tool"]),
            content: z.string().max(50_000),
          })
          .strict(),
      )
      .min(1)
      .max(200),
    outputSchemaName: z.string().trim().min(1).max(120),
    outputJsonSchema: z.record(z.string(), z.unknown()),
    allowedToolNames: z.array(z.string().trim().min(1).max(120)).max(30),
    temperature: z.number().min(0).max(2),
    maxOutputTokens: z.number().int().positive().max(65_536),
  })
  .strict();
export type AgentGenerationRequest = z.infer<
  typeof AgentGenerationRequestSchema
>;

export interface AgentGenerationResult<TOutput = unknown> {
  output: TOutput;
  model: string;
  finishReason: "completed" | "length" | "cancelled" | "failed";
  inputTokens: number | null;
  outputTokens: number | null;
  provenance: z.infer<typeof FieldProvenanceSchema>;
}

export const SyncOperationSchema = z
  .object({
    operationId: z.string().trim().min(1).max(120),
    deviceId: z.string().trim().min(1).max(120),
    profileId: z.string().trim().min(1).max(120).nullable(),
    entityType: z.string().trim().min(1).max(120),
    entityId: z.string().trim().min(1).max(240),
    schemaVersion: z.number().int().positive(),
    hybridLogicalClock: z.string().trim().min(1).max(120),
    payload: z.unknown(),
    tombstone: z.boolean(),
  })
  .strict();
export type SyncOperation = z.infer<typeof SyncOperationSchema>;

export const SyncPushRequestSchema = z
  .object({
    cursor: z.string().trim().min(1).max(512).nullable(),
    operations: z.array(SyncOperationSchema).max(1_000),
  })
  .strict();
export type SyncPushRequest = z.infer<typeof SyncPushRequestSchema>;

export const SyncPushResultSchema = z
  .object({
    acceptedOperationIds: z.array(z.string().trim().min(1).max(120)).max(1_000),
    cursor: z.string().trim().min(1).max(512),
  })
  .strict();
export type SyncPushResult = z.infer<typeof SyncPushResultSchema>;

export const SyncPullRequestSchema = z
  .object({
    cursor: z.string().trim().min(1).max(512).nullable(),
    limit: z.number().int().min(1).max(1_000),
  })
  .strict();
export type SyncPullRequest = z.infer<typeof SyncPullRequestSchema>;

export const SyncPullResultSchema = z
  .object({
    operations: z.array(SyncOperationSchema).max(1_000),
    cursor: z.string().trim().min(1).max(512),
    hasMore: z.boolean(),
  })
  .strict();
export type SyncPullResult = z.infer<typeof SyncPullResultSchema>;

export const SyncSnapshotSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    cursor: z.string().trim().min(1).max(512),
    createdAt: z.string().datetime({ offset: true }),
    state: z.unknown(),
  })
  .strict();
export type SyncSnapshot = z.infer<typeof SyncSnapshotSchema>;

/** Concrete adapters must not leak provider SDK response types past these boundaries. */
export interface MetadataProvider {
  descriptor(): MetadataProviderDescriptor;
  health(context: ProviderContext): Promise<ProviderHealth>;
  search(
    query: MetadataSearchQuery,
    context: ProviderContext,
  ): Promise<MetadataCandidate[]>;
  /** Movies belonging to an explicitly matched collection, in catalog order. */
  searchMovieCollection?(
    name: string,
    context: ProviderContext,
  ): Promise<MetadataCandidate[]>;
  /** Optional because title-search-only metadata sources remain valid. */
  discover?(
    request: MetadataDiscoveryRequest,
    context: ProviderContext,
  ): Promise<MetadataCandidate[]>;
  getTitle(
    ref: ExternalEntityRef,
    context: ProviderContext,
  ): Promise<CanonicalTitlePayload>;
  getSeriesStructure(
    ref: ExternalEntityRef,
    context: ProviderContext,
  ): Promise<SeriesStructure>;
  getRatings(
    ref: ExternalEntityRef,
    context: ProviderContext,
  ): Promise<z.infer<typeof SourceRatingSchema>[]>;
  getFeed(
    request: DiscoveryFeedRequest,
    context: ProviderContext,
  ): Promise<MetadataCandidate[]>;
}

export interface MediaProvider {
  descriptor(): MediaProviderDescriptor;
  health(context: ProviderContext): Promise<ProviderHealth>;
  search(
    request: MediaSearchRequest,
    context: ProviderContext,
  ): Promise<MediaCandidate[]>;
  /**
   * Optional direct search by file name, in the provider's own result order.
   * Candidates carry no title; season/episode are null.
   */
  searchText?(
    request: MediaTextSearchRequest,
    context: ProviderContext,
  ): Promise<MediaCandidate[]>;
  inspect(
    candidate: MediaCandidateRef,
    context: ProviderContext,
  ): Promise<MediaVariant>;
  /** Verifies the source can serve media without minting a playback grant. */
  checkPlayback?(
    candidate: MediaCandidateRef,
    context: ProviderContext,
  ): Promise<PlaybackLanguageAvailability | void>;
  createPlayback(
    request: PlaybackRequest,
    context: ProviderContext,
  ): Promise<PlaybackGrant>;
  /** Inspect the file and issue a grant using the same provider response. */
  prepareCandidatePlayback?(
    candidate: MediaCandidateRef,
    request: Omit<PlaybackRequest, "variant">,
    context: ProviderContext,
  ): Promise<{ playback: PlaybackGrant; variant: MediaVariant }>;
  /**
   * Renew the selected source behind an existing grant. The direct URL is
   * server-only and must pass the playback route's scheme/host policy.
   */
  refreshPlaybackSource?(
    request: PlaybackSourceRefreshRequest,
    context: ProviderContext,
  ): Promise<string>;
}

export interface SubtitleProvider {
  descriptor(): SubtitleProviderDescriptor;
  health(context: ProviderContext): Promise<ProviderHealth>;
  search(
    request: SubtitleSearchRequest,
    context: ProviderContext,
  ): Promise<SubtitleCandidate[]>;
  fetch(
    candidate: SubtitleCandidateRef,
    context: ProviderContext,
  ): Promise<SubtitleAsset>;
}

/** The source families a multi-source coordinator can compose. */
export type SourceConnector =
  MetadataProvider | MediaProvider | SubtitleProvider;

export interface SearchProvider {
  descriptor(): SearchProviderDescriptor;
  health(context: ProviderContext): Promise<ProviderHealth>;
  search(
    request: WebSearchRequest,
    context: ProviderContext,
  ): Promise<WebSearchResponse>;
}

export interface AgentProvider {
  descriptor(): AgentProviderDescriptor;
  health(context: ProviderContext): Promise<ProviderHealth>;
  capabilities(context: ProviderContext): Promise<AgentCapabilities>;
  generateStructured<TOutput>(
    request: AgentGenerationRequest,
    context: ProviderContext,
  ): Promise<AgentGenerationResult<TOutput>>;
}

export interface SyncProvider {
  descriptor(): SyncProviderDescriptor;
  health(context: ProviderContext): Promise<ProviderHealth>;
  push(
    request: SyncPushRequest,
    context: ProviderContext,
  ): Promise<SyncPushResult>;
  pull(
    request: SyncPullRequest,
    context: ProviderContext,
  ): Promise<SyncPullResult>;
  getSnapshot(context: ProviderContext): Promise<SyncSnapshot>;
  putSnapshot(snapshot: SyncSnapshot, context: ProviderContext): Promise<void>;
}

/** Optional compatibility boundary for an agent dedicated to discovery turns. */
export interface DiscoveryAgentProvider extends AgentProvider {
  discover(
    request: z.infer<typeof DiscoveryRequestSchema>,
    context: ProviderContext,
  ): Promise<z.infer<typeof CatalogTitleSchema>[]>;
}

/** Runtime registries depend only on descriptor family, never concrete ids. */
export interface ProviderRegistry<TProvider> {
  list(): readonly TProvider[];
  get(id: string): TProvider | null;
  require(id: string): TProvider;
}

export function assertProviderDescriptorFamily<
  TFamily extends ProviderDescriptor["family"],
>(descriptor: ProviderDescriptor, family: TFamily): FamilyDescriptor<TFamily> {
  const parsed = ProviderDescriptorSchema.parse(descriptor);
  if (parsed.family !== family) {
    throw new Error(
      `Provider '${parsed.id}' belongs to '${parsed.family}', expected '${family}'.`,
    );
  }
  return parsed as FamilyDescriptor<TFamily>;
}
