import { createHash, randomUUID } from "node:crypto";
import {
  assertConnectorAttribution,
  ExternalSubtitleTrackSchema,
  fullEmbeddedSubtitle,
  preferredAudioTrack,
  preferredSubtitleLanguage,
  usableExternalSubtitle,
  SubtitleAssetSchema,
  SubtitleCandidateSchema,
  SubtitleSearchRequestSchema,
  type ExternalSubtitleTrack,
  type MediaLanguage,
  type PlaybackMediaInfo,
  type PlaybackPreferences,
  type ProviderContext,
  type ProviderRegistry,
  type SubtitleCandidate,
  type SubtitleProvider,
  type TitleLanguages,
} from "@streamer-ai/contracts";
import {
  legacyMediaPlayback,
  MAX_EXTERNAL_SUBTITLE_BYTES,
  type ExternalSubtitleSource,
  type FilenameSubtitleSource,
  type MediaPlaybackLookup,
} from "../integrations/media-playback.js";
import type { LocalSubtitle } from "./local-subtitles.js";
import type { PlaybackTicketRecord } from "./playback-ticket-store.js";

const SEARCH_DEADLINE_MS = 8_000;
const FETCH_DEADLINE_MS = 20_000;
const MAX_TRACKS = 20;

type TitleIdentity = {
  kind: "movie" | "series";
  title: string;
  year: number | null;
};

interface FilenameProvider {
  id: string;
  /** Only this media service's file ids may be sent to the related-files API. */
  mediaProviderId?: string;
  source: FilenameSubtitleSource;
}

type Selection =
  | LocalSubtitle
  | {
      kind: "filename";
      track: ExternalSubtitleTrack;
      source: FilenameSubtitleSource;
      originalId: string;
      providerId: string;
    }
  | {
      kind: "sibling";
      track: ExternalSubtitleTrack;
      source: ExternalSubtitleSource;
    }
  | {
      kind: "provider";
      track: ExternalSubtitleTrack;
      candidate: SubtitleCandidate;
      provider: SubtitleProvider;
    };

export interface MultiSourceSubtitleOptions {
  automatic?: () => boolean;
  local?: (
    ticket: PlaybackTicketRecord,
    signal?: AbortSignal,
  ) => Promise<LocalSubtitle[]>;
  /** Resolve sibling-file subtitles only for the provider that issued this grant. */
  playbackFor?: MediaPlaybackLookup;
  filenameProviderFor?: (profileId: string) => FilenameProvider | undefined;
  /** A metered lookup only after existing tracks and filename search miss. */
  fallbackFor?: (profileId: string) => SubtitleProvider | undefined;
  preferencesFor?: (ticket: PlaybackTicketRecord) => {
    playback: PlaybackPreferences;
    titleLanguages?: TitleLanguages;
  };
  /** @deprecated Pass a provider-scoped playbackFor resolver. */
  legacy?: ExternalSubtitleSource;
  providers: ProviderRegistry<SubtitleProvider>;
  titleForTicket: (ticket: PlaybackTicketRecord) => TitleIdentity | null;
  localeForProfile: (profileId: string) => "cs" | "en" | "de";
  isEnabled: (providerId: string, profileId: string) => Promise<boolean>;
  /** Opaque secret-store pointer, never the credential or a browser value. */
  secretRefForProvider?: (
    providerId: string,
    ticket: PlaybackTicketRecord,
  ) => Promise<string | null> | string | null;
  onProviderFailure?: (providerId: string, phase: "search" | "fetch") => void;
  now?: () => Date;
}

function opaqueTrackId(
  grantId: string,
  providerId: string,
  candidateId: string,
): string {
  return `sub_${createHash("sha256")
    .update(grantId)
    .update("\0")
    .update(providerId)
    .update("\0")
    .update(candidateId)
    .digest("base64url")}`;
}

function safeFilename(candidate: SubtitleCandidate, title: string): string {
  const stem = (candidate.releaseName ?? title)
    .replace(/[\\/<>:"|?*]/g, "_")
    .split("")
    .map((character) => (character.charCodeAt(0) < 32 ? "_" : character))
    .join("")
    .slice(0, 450)
    .trim();
  return `${stem || "subtitle"}.${candidate.language}.${candidate.format}`;
}

function trackScore(candidate: SubtitleCandidate): number {
  return Math.min(
    1,
    Math.max(
      0,
      candidate.matchConfidence * 0.85 + candidate.provenance.confidence * 0.15,
    ),
  );
}

function episodeMatches(
  releaseName: string | null,
  ticket: PlaybackTicketRecord,
): boolean {
  if (
    releaseName === null ||
    ticket.seasonNumber === null ||
    ticket.seasonNumber === undefined ||
    ticket.episodeNumber === null ||
    ticket.episodeNumber === undefined
  )
    return true;
  const explicit =
    /(?:^|[^a-z0-9])S(\d{1,2})[ ._-]*E(\d{1,3})(?![a-z0-9])/i.exec(
      releaseName,
    ) ?? /(?:^|[^a-z0-9])(\d{1,2})x(\d{1,3})(?![a-z0-9])/i.exec(releaseName);
  if (!explicit) return true;
  return (
    Number(explicit[1]) === ticket.seasonNumber &&
    Number(explicit[2]) === ticket.episodeNumber
  );
}

function rank(selections: Selection[], desired?: MediaLanguage) {
  const priority = (item: Selection) =>
    Number(
      desired !== undefined && usableExternalSubtitle(item.track, desired),
    );
  return selections
    .sort(
      (left, right) =>
        priority(right) - priority(left) ||
        right.track.matchScore - left.track.matchScore ||
        left.track.filename.localeCompare(right.track.filename) ||
        left.track.fileId.localeCompare(right.track.fileId),
    )
    .slice(0, MAX_TRACKS);
}

/**
 * One active grant owns the discovered candidate-to-provider map. The browser
 * receives opaque track IDs only; fetch is authorized against this map.
 */
export class MultiSourceExternalSubtitleService {
  readonly #options: MultiSourceSubtitleOptions;
  readonly #playbackFor: MediaPlaybackLookup;
  readonly #now: () => Date;
  readonly #selections = new Map<
    string,
    {
      tracks: Map<string, Selection>;
      suggestions?: Promise<Selection[]>;
      lookup?: Promise<Selection[]>;
      fallback: Map<MediaLanguage, Promise<Selection[]>>;
      fallbackProvider?: SubtitleProvider;
    }
  >();

  constructor(options: MultiSourceSubtitleOptions) {
    this.#options = options;
    this.#playbackFor =
      options.playbackFor ?? legacyMediaPlayback(options.legacy);
    this.#now = options.now ?? (() => new Date());
  }

  automatic() {
    return this.#options.automatic?.() !== false;
  }

  forget(grantId: string): void {
    this.#selections.delete(grantId);
  }

  async trackFor(grantId: string, fileId: string) {
    const selection = this.#selections.get(grantId)?.tracks.get(fileId);
    if (selection?.kind === "local" && !(await selection.available())) return;
    return selection?.track;
  }

  // Public IDs for provider tracks are scoped to a single playback grant.
  translationSourceId(grantId: string, fileId: string) {
    const item = this.#selections.get(grantId)?.tracks.get(fileId);
    if (!item) return fileId;
    const id =
      item.kind === "provider"
        ? item.candidate.ref
        : item.kind === "filename"
          ? [item.providerId, item.originalId]
          : fileId;
    return [item.kind, id, item.track.filename];
  }

  subtitlePreferences(
    ticket: PlaybackTicketRecord,
    info: PlaybackMediaInfo,
    audioIndex?: number,
  ) {
    const choices = this.#options.preferencesFor?.(ticket);
    if (!choices) return;
    const { playback, titleLanguages } = choices;
    const audio =
      audioIndex === undefined
        ? preferredAudioTrack(info, playback, titleLanguages)
        : info.audioTracks.find((track) => track.streamIndex === audioIndex);
    const desired = preferredSubtitleLanguage(playback, audio, titleLanguages);
    if (desired === "off")
      return {
        audioIndex: audio?.streamIndex,
        manualTarget: playback.primaryAudioLanguage,
        audioLanguage: audio?.language,
      };
    if (fullEmbeddedSubtitle(info, desired)) return;
    return {
      desired,
      audioLanguage: audio?.language,
      audioIndex: audio?.streamIndex,
    };
  }

  async discover(
    ticket: PlaybackTicketRecord,
    signal?: AbortSignal,
    desired?: MediaLanguage,
  ): Promise<ExternalSubtitleTrack[]> {
    if (signal?.aborted) throw new Error("Subtitle discovery cancelled.");
    const title = this.#options.titleForTicket(ticket);
    const searches: Promise<Selection[]>[] = [];
    if (this.#options.local)
      searches.push(this.#options.local(ticket, signal).catch(() => []));

    const source = this.#playbackFor(ticket.providerId)?.siblingSubtitles;
    if (source && ticket.sourceFilename) {
      searches.push(
        source
          .discover(
            ticket.variantId,
            ticket.sourceFilename,
            signal,
            ticket.profileId,
          )
          .then((tracks) =>
            tracks.flatMap((item) => {
              const parsed = ExternalSubtitleTrackSchema.safeParse(item);
              return parsed.success
                ? [{ kind: "sibling" as const, track: parsed.data, source }]
                : [];
            }),
          )
          .catch(() => []),
      );
    }

    if (title) {
      for (const provider of this.#options.providers.list()) {
        searches.push(
          this.#searchProvider(provider, ticket, title, signal, desired),
        );
      }
    }

    const settled = await Promise.all(searches);
    if (signal?.aborted) throw new Error("Subtitle discovery cancelled.");
    const unique = new Map<string, Selection>();
    for (const selection of settled.flat()) {
      const previous = unique.get(selection.track.fileId);
      if (!previous || previous.track.matchScore < selection.track.matchScore)
        unique.set(selection.track.fileId, selection);
    }
    const ranked = rank([...unique.values()], desired);
    this.#selections.clear();
    this.#selections.set(ticket.grantId, {
      fallback: new Map(),
      tracks: new Map(
        ranked.map((selection) => [selection.track.fileId, selection]),
      ),
    });
    return ranked.map((selection) => selection.track);
  }

  /** Share both stages across repeated manifests and later audio switches. */
  async findMissing(
    ticket: PlaybackTicketRecord,
    existing: ExternalSubtitleTrack[],
    desired: MediaLanguage | undefined,
    manual: boolean,
    signal?: AbortSignal,
  ): Promise<{
    externalSubtitleTracks: ExternalSubtitleTrack[];
    subtitleLookup?: PlaybackMediaInfo["subtitleLookup"];
  }> {
    const base = { externalSubtitleTracks: existing };
    const grant = this.#selections.get(ticket.grantId);
    const filename = ticket.sourceFilename;
    if (!grant || signal?.aborted) return base;
    const provider = filename
      ? this.#options.filenameProviderFor?.(ticket.profileId)
      : undefined;
    const fallback = this.#options.fallbackFor?.(ticket.profileId);
    if (!provider && !fallback) return base;
    const own =
      (provider?.mediaProviderId ?? provider?.id) === ticket.providerId;
    const merged = new Map(
      [...grant.tracks].filter(([, selection]) =>
        selection.kind === "filename"
          ? selection.source === provider?.source
          : selection.kind !== "provider" ||
            selection.provider !== grant.fallbackProvider ||
            selection.provider === fallback,
      ),
    );
    const missing = () =>
      desired &&
      ![...merged.values()].some(({ track }) =>
        usableExternalSubtitle(track, desired),
      );
    if (provider && filename) {
      const { source } = provider;
      const active = () =>
        !signal?.aborted &&
        this.#options.filenameProviderFor?.(ticket.profileId)?.source ===
          source;
      const deadline = AbortSignal.timeout(SEARCH_DEADLINE_MS);
      const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
      if (own && (manual || missing())) {
        grant.suggestions ??= this.#filenameMatches(ticket, provider, () =>
          source.discover(
            ticket.variantId,
            filename,
            bounded,
            ticket.profileId,
          ),
        );
        for (const match of await grant.suggestions)
          merged.set(match.track.fileId, match);
      }
      if (!active()) return base;
      if (!bounded.aborted && (missing() || (manual && own && !merged.size))) {
        grant.lookup ??= this.#filenameMatches(ticket, provider, () =>
          source.discoverByFilename(filename, bounded, ticket.profileId),
        );
        for (const match of await grant.lookup)
          merged.set(match.track.fileId, match);
      }
      if (!active()) return base;
    }
    if (fallback && desired && missing() && !signal?.aborted) {
      const title = this.#options.titleForTicket(ticket);
      if (title) {
        const search =
          grant.fallback.get(desired) ??
          this.#searchProvider(fallback, ticket, title, signal, desired);
        grant.fallbackProvider = fallback;
        grant.fallback.set(desired, search);
        const matches = await search;
        if (
          !signal?.aborted &&
          this.#options.fallbackFor?.(ticket.profileId) === fallback
        ) {
          for (const match of matches) merged.set(match.track.fileId, match);
        }
      }
    }
    const ranked = rank([...merged.values()], desired);
    for (const selection of ranked)
      grant.tracks.set(selection.track.fileId, selection);
    const externalSubtitleTracks = ranked.map((selection) => selection.track);
    // At the manifest limit an audio switch may need to re-rank cached matches.
    if (!fallback && grant.lookup && ranked.length < MAX_TRACKS)
      return { externalSubtitleTracks };
    return {
      externalSubtitleTracks,
      subtitleLookup: own && !grant.suggestions ? "audio-and-manual" : "audio",
    };
  }

  async #filenameMatches(
    ticket: PlaybackTicketRecord,
    { id, mediaProviderId = id, source }: FilenameProvider,
    search: () => Promise<ExternalSubtitleTrack[]>,
  ): Promise<Selection[]> {
    try {
      const items = await search();
      return items.slice(0, 100).flatMap((item): Selection[] => {
        const parsed = ExternalSubtitleTrackSchema.safeParse(item);
        if (!parsed.success || !episodeMatches(parsed.data.filename, ticket))
          return [];
        const originalId = parsed.data.fileId;
        if (
          mediaProviderId === ticket.providerId &&
          originalId === ticket.variantId
        )
          return [];
        const fileId = opaqueTrackId(ticket.grantId, id, originalId);
        return [
          {
            kind: "filename",
            source,
            originalId,
            providerId: id,
            track: { ...parsed.data, fileId },
          },
        ];
      });
    } catch {
      this.#options.onProviderFailure?.(id, "search");
      return [];
    }
  }

  async load(
    ticket: PlaybackTicketRecord,
    track: ExternalSubtitleTrack,
    signal?: AbortSignal,
  ): Promise<{ filename: string; content: string }> {
    const selection = this.#selections
      .get(ticket.grantId)
      ?.tracks.get(track.fileId);
    if (!selection || selection.track.filename !== track.filename)
      throw new Error("Subtitle track is not part of the playback grant.");
    if (selection.kind === "local") return selection.load(signal);
    if (selection.kind === "filename") {
      if (
        this.#options.filenameProviderFor?.(ticket.profileId)?.source !==
        selection.source
      )
        throw new Error("Subtitle source is unavailable.");
      return selection.source.load(
        selection.originalId,
        signal,
        ticket.profileId,
      );
    }
    if (selection.kind === "sibling") {
      if (
        this.#playbackFor(ticket.providerId)?.siblingSubtitles !==
        selection.source
      )
        throw new Error("Subtitle source is unavailable.");
      return selection.source.load(track.fileId, signal, ticket.profileId);
    }

    const { candidate, provider } = selection;
    try {
      if (
        !(await this.#options.isEnabled(
          candidate.ref.providerId,
          ticket.profileId,
        ))
      )
        throw new Error("Subtitle provider is disconnected.");
      const context = await this.#context(
        ticket,
        candidate.ref.providerId,
        signal,
        FETCH_DEADLINE_MS,
      );
      const asset = await this.#bounded(context, FETCH_DEADLINE_MS, (bounded) =>
        provider.fetch(candidate.ref, bounded),
      );
      const parsed = SubtitleAssetSchema.parse(asset);
      assertConnectorAttribution(provider.descriptor(), parsed);
      if (
        parsed.ref.providerId !== candidate.ref.providerId ||
        parsed.ref.candidateId !== candidate.ref.candidateId ||
        parsed.provenance.providerId !== candidate.ref.providerId ||
        parsed.language !== candidate.language ||
        parsed.format !== candidate.format ||
        Buffer.byteLength(parsed.content, "utf8") >
          MAX_EXTERNAL_SUBTITLE_BYTES ||
        createHash("sha256").update(parsed.content, "utf8").digest("hex") !==
          parsed.checksumSha256.toLowerCase()
      ) {
        throw new Error("Subtitle provider returned a mismatched asset.");
      }
      return { filename: track.filename, content: parsed.content };
    } catch (error) {
      this.#options.onProviderFailure?.(candidate.ref.providerId, "fetch");
      throw error;
    }
  }

  async #searchProvider(
    provider: SubtitleProvider,
    ticket: PlaybackTicketRecord,
    title: TitleIdentity,
    signal?: AbortSignal,
    desired?: MediaLanguage,
  ): Promise<Selection[]> {
    const providerId = provider.descriptor().id;
    try {
      if (!(await this.#options.isEnabled(providerId, ticket.profileId)))
        return [];
      const locale = this.#options.localeForProfile(ticket.profileId);
      const request = SubtitleSearchRequestSchema.parse({
        titleId: ticket.titleId,
        kind: title.kind,
        title: title.title,
        year: title.year,
        seasonNumber: ticket.seasonNumber ?? null,
        episodeNumber: ticket.episodeNumber ?? null,
        languages: desired ? [desired] : [...new Set([locale, "en"])],
        mediaHash: null,
        releaseName:
          ticket.sourceFilename && ticket.sourceFilename.length <= 500
            ? ticket.sourceFilename
            : null,
      });
      const context = await this.#context(
        ticket,
        providerId,
        signal,
        SEARCH_DEADLINE_MS,
      );
      const candidates = await this.#bounded(
        context,
        SEARCH_DEADLINE_MS,
        (bounded) => provider.search(request, bounded),
      );
      if (!Array.isArray(candidates))
        throw new Error("Invalid subtitle result.");
      return candidates.slice(0, 100).flatMap((item: unknown) => {
        const parsed = SubtitleCandidateSchema.safeParse(item);
        if (
          !parsed.success ||
          parsed.data.ref.providerId !== providerId ||
          parsed.data.provenance.providerId !== providerId ||
          !episodeMatches(parsed.data.releaseName, ticket)
        )
          return [];
        try {
          assertConnectorAttribution(provider.descriptor(), parsed.data);
        } catch {
          return [];
        }
        const candidate = parsed.data;
        const score = trackScore(candidate);
        const track: ExternalSubtitleTrack = {
          fileId: opaqueTrackId(
            ticket.grantId,
            providerId,
            candidate.ref.candidateId,
          ),
          filename: safeFilename(candidate, title.title),
          extension: candidate.format,
          language: candidate.language,
          forced: false,
          default: false,
          matchScore: score,
          matchType:
            score >= 0.95
              ? "exact"
              : score >= 0.85
                ? "normalized"
                : score >= 0.7
                  ? "language"
                  : "fuzzy",
        };
        return [{ kind: "provider" as const, track, candidate, provider }];
      });
    } catch {
      this.#options.onProviderFailure?.(providerId, "search");
      return [];
    }
  }

  async #context(
    ticket: PlaybackTicketRecord,
    providerId: string,
    signal: AbortSignal | undefined,
    deadlineMs: number,
  ): Promise<ProviderContext> {
    const secretRef =
      (await this.#options.secretRefForProvider?.(providerId, ticket)) ?? null;
    if (
      secretRef !== null &&
      (secretRef.length === 0 || secretRef.length > 512)
    )
      throw new Error("Subtitle provider secret reference is invalid.");
    return {
      requestId: randomUUID(),
      profileId: ticket.profileId,
      locale: this.#options.localeForProfile(ticket.profileId),
      deadlineAt: new Date(this.#now().getTime() + deadlineMs).toISOString(),
      secretRef,
      ...(signal ? { signal } : {}),
    };
  }

  async #bounded<T>(
    context: ProviderContext,
    timeoutMs: number,
    invoke: (context: ProviderContext) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    context.signal?.addEventListener("abort", abort, { once: true });
    if (context.signal?.aborted) controller.abort();
    const timer = setTimeout(abort, timeoutMs);
    try {
      return await Promise.race([
        invoke({ ...context, signal: controller.signal }),
        new Promise<never>((_resolve, reject) => {
          if (controller.signal.aborted) {
            reject(new Error("Subtitle provider operation cancelled."));
            return;
          }
          controller.signal.addEventListener(
            "abort",
            () => reject(new Error("Subtitle provider operation cancelled.")),
            { once: true },
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      context.signal?.removeEventListener("abort", abort);
    }
  }
}
