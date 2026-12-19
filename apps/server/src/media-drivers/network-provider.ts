import { randomUUID } from "node:crypto";
import {
  CONNECTOR_CONTRACT_VERSION,
  MediaCandidateRefSchema,
  MediaSearchRequestSchema,
  MediaTextSearchRequestSchema,
  PlaybackGrantSchema,
  PlaybackRequestSchema,
  PlaybackSourceRefreshRequestSchema,
  type FieldProvenance,
  type MediaCandidate,
  type MediaCandidateRef,
  type MediaProvider,
  type MediaProviderDescriptor,
  type MediaSearchRequest,
  type MediaTextSearchRequest,
  type MediaVariant,
  type PlaybackGrant,
  type PlaybackRequest,
  type PlaybackSourceRefreshRequest,
  type ProviderContext,
  type ProviderHealth,
} from "@streamer-ai/contracts";
import { ProviderRequestError } from "../integrations/provider-http.js";
import {
  episodeFromReleaseName,
  formatFromReleaseName,
} from "../integrations/release-name.js";
import type { PlaybackTicketInput } from "../services/playback-ticket-store.js";

export type NetworkId = "ftp" | "ftps" | "sftp" | "nas";

export interface NetworkFile {
  id: string;
  name: string;
  sizeBytes: number;
}

export interface NetworkSource {
  files(
    profileId: string,
    signal?: AbortSignal,
  ): Promise<readonly NetworkFile[]>;
  url(
    profileId: string,
    file: NetworkFile,
    signal?: AbortSignal,
  ): Promise<string>;
  configured(profileId: string): boolean;
}

const VERSION = "1.0.0";
const textField = (id: string, label: string, required = true) => ({
  id,
  label,
  input: "text" as const,
  required,
  secret: false,
});

function normalize(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function episode(name: string) {
  const match = episodeFromReleaseName(name);
  if (match) return match;
  // Local libraries also accept the unpadded 1x2 form.
  const short = /(?:^|[\s._-])(\d{1,2})x([1-9])(?:[\s._-]|$)/i.exec(name);
  return short
    ? { seasonNumber: Number(short[1]), episodeNumber: Number(short[2]) }
    : null;
}

// Neither a path nor connection details belong in a public media reference.
function publicFile(file: NetworkFile) {
  return (
    file.id.length > 0 &&
    file.id.length <= 240 &&
    file.id.trim() === file.id &&
    !/[/\\\p{Cc}]/u.test(file.id) &&
    file.name.trim().length > 0 &&
    file.name.length <= 500 &&
    !/[/\\\p{Cc}]/u.test(file.name) &&
    Number.isSafeInteger(file.sizeBytes) &&
    file.sizeBytes >= 0
  );
}

/** All protocols search the profile's local index. Only playback opens the range proxy. */
export class NetworkMediaProvider implements MediaProvider {
  constructor(
    private readonly id: NetworkId,
    private readonly source: NetworkSource,
    private readonly issue: (
      ticket: PlaybackTicketInput,
    ) => string | Promise<string>,
    private readonly now: () => Date,
  ) {}

  descriptor(): MediaProviderDescriptor {
    return {
      id: this.id,
      displayName: this.id.toUpperCase(),
      family: "media",
      connectorVersion: VERSION,
      contractVersion: CONNECTOR_CONTRACT_VERSION,
      capabilities: [
        "movie-search",
        "episode-search",
        "direct-play",
        "http-range",
        "embedded-subtitles",
      ],
      supportedLocales: ["cs", "en", "de"],
      setupMode: "credentials",
      credentialFields: [
        textField("host", "Host"),
        textField("port", "Port"),
        ...(this.id === "sftp"
          ? [textField("hostKey", "SSH host public key")]
          : []),
        ...(this.id === "nas"
          ? [textField("share", "Share"), textField("domain", "Domain", false)]
          : []),
        textField("path", "Folder"),
        textField("username", "Username"),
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
      documentationUrl: null,
      privacySummary:
        "Your home server indexes file names and streams selected files. Search results omit remote paths." +
        (this.id === "ftp"
          ? " FTP sends credentials and files without encryption."
          : ""),
    };
  }

  async health(context: ProviderContext): Promise<ProviderHealth> {
    context.signal?.throwIfAborted();
    const available = this.source.configured(context.profileId ?? "default");
    return {
      status: available ? "healthy" : "unavailable",
      checkedAt: this.now().toISOString(),
      latencyMs: null,
      code: available ? null : "PERMISSION_MISSING",
      connectorVersion: VERSION,
    };
  }

  /** Discard in-flight results after disconnect and redact transport errors. */
  private async read<T>(
    context: ProviderContext,
    operation: (profileId: string) => Promise<T>,
  ): Promise<T | null> {
    const profileId = context.profileId ?? "default";
    const { signal } = context;
    signal?.throwIfAborted();
    if (!this.source.configured(profileId)) return null;
    let result: T;
    try {
      result = await operation(profileId);
    } catch {
      signal?.throwIfAborted();
      throw new ProviderRequestError(this.id, "network", true);
    }
    signal?.throwIfAborted();
    return this.source.configured(profileId) ? result : null;
  }

  private async files(context: ProviderContext) {
    const files = await this.read(context, (id) =>
      this.source.files(id, context.signal),
    );
    return files ?? [];
  }

  private provenance(confidence: number): FieldProvenance {
    return {
      providerId: this.id,
      connectorVersion: VERSION,
      retrievedAt: this.now().toISOString(),
      confidence,
      validationState: "verified",
      expiresAt: null,
    };
  }

  private candidate(
    file: NetworkFile,
    parsed: ReturnType<typeof episode>,
  ): MediaCandidate {
    return {
      ref: { providerId: this.id, candidateId: file.id },
      releaseName: file.name,
      sizeBytes: file.sizeBytes,
      seasonNumber: parsed?.seasonNumber ?? null,
      episodeNumber: parsed?.episodeNumber ?? null,
      confidence: 0.9,
      provenance: this.provenance(0.9),
    };
  }

  async search(
    raw: MediaSearchRequest,
    context: ProviderContext,
  ): Promise<MediaCandidate[]> {
    const request = MediaSearchRequestSchema.parse(raw);
    const titles = [request.title, request.originalTitle ?? ""]
      .map(normalize)
      .filter(Boolean);
    if (!titles.length) return [];
    const results: MediaCandidate[] = [];
    for (const file of await this.files(context)) {
      if (!publicFile(file)) continue;
      const name = normalize(file.name);
      if (!titles.some((title) => name.includes(title))) continue;
      const parsed = episode(file.name);
      if ((request.kind === "series") !== Boolean(parsed)) continue;
      if (
        request.seasonNumber !== null &&
        request.seasonNumber !== parsed?.seasonNumber
      )
        continue;
      if (
        request.episodeNumber !== null &&
        request.episodeNumber !== parsed?.episodeNumber
      )
        continue;
      results.push(this.candidate(file, parsed));
      if (results.length === request.limit) break;
    }
    return results;
  }

  async searchText(
    raw: MediaTextSearchRequest,
    context: ProviderContext,
  ): Promise<MediaCandidate[]> {
    const request = MediaTextSearchRequestSchema.parse(raw);
    const words = normalize(request.query).split(" ").filter(Boolean);
    if (!words.length) return [];
    return (await this.files(context))
      .filter((file) => {
        if (!publicFile(file)) return false;
        const name = normalize(file.name);
        return words.every((word) => name.includes(word));
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(request.offset, request.offset + request.limit)
      .map((file) => this.candidate(file, null));
  }

  private async file(raw: MediaCandidateRef, context: ProviderContext) {
    const ref = MediaCandidateRefSchema.parse(raw);
    if (ref.providerId !== this.id)
      throw new ProviderRequestError(this.id, "forbidden", false);
    const file = (await this.files(context)).find(
      (item) => item.id === ref.candidateId,
    );
    if (!file || !publicFile(file))
      throw new ProviderRequestError(this.id, "forbidden", false);
    return file;
  }

  async inspect(
    raw: MediaCandidateRef,
    context: ProviderContext,
  ): Promise<MediaVariant> {
    const file = await this.file(raw, context);
    return {
      ref: { providerId: this.id, candidateId: file.id },
      variantId: file.id,
      format: formatFromReleaseName(file.name),
      directPlay: true,
      supportsHttpRange: true,
      embeddedSubtitles: [],
      provenance: this.provenance(1),
      expiresAt: null,
    };
  }

  private async resolve(
    ref: MediaCandidateRef,
    variantId: string,
    context: ProviderContext,
  ) {
    if (ref.candidateId !== variantId)
      throw new ProviderRequestError(this.id, "forbidden", false);
    const file = await this.file(ref, context);
    const directUrl = await this.read(context, (id) =>
      this.source.url(id, file, context.signal),
    );
    if (!directUrl)
      throw new ProviderRequestError(this.id, "not-configured", false);
    const url = URL.canParse(directUrl) ? new URL(directUrl) : null;
    if (
      !url ||
      url.protocol !== "http:" ||
      url.hostname !== "127.0.0.1" ||
      !url.port ||
      url.port === "0" ||
      url.username ||
      url.password ||
      url.hash
    ) {
      throw new ProviderRequestError(this.id, "invalid-response", false);
    }
    return { file, directUrl: url.href };
  }

  async createPlayback(
    raw: PlaybackRequest,
    context: ProviderContext,
  ): Promise<PlaybackGrant> {
    const request = PlaybackRequestSchema.parse(raw);
    if (request.profileId !== (context.profileId ?? "default"))
      throw new ProviderRequestError(this.id, "forbidden", false);
    const { providerId, candidateId, variantId } = request.variant;
    const { file, directUrl } = await this.resolve(
      { providerId, candidateId },
      variantId,
      context,
    );
    const grantId = randomUUID();
    const expiresAt = new Date(this.now().getTime() + 60_000).toISOString();
    const grant = {
      grantId,
      providerId: this.id,
      titleId: request.titleId,
      variantId: file.id,
      supportsHttpRange: true,
      expiresAt,
    };
    context.signal?.throwIfAborted();
    const url = await this.issue({
      ...grant,
      profileId: request.profileId,
      seasonNumber: request.seasonNumber ?? null,
      episodeNumber: request.episodeNumber ?? null,
      candidateId: file.id,
      directUrl,
      sourceSizeBytes: file.sizeBytes,
      sourceFilename: file.name,
    });
    context.signal?.throwIfAborted();
    return PlaybackGrantSchema.parse({ ...grant, url, embeddedSubtitles: [] });
  }

  async refreshPlaybackSource(
    raw: PlaybackSourceRefreshRequest,
    context: ProviderContext,
  ): Promise<string> {
    const { candidate, variantId } =
      PlaybackSourceRefreshRequestSchema.parse(raw);
    return (await this.resolve(candidate, variantId, context)).directUrl;
  }
}
