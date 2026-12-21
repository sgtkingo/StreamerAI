import type { ExternalSubtitleTrack } from "@streamer-ai/contracts";

export const MAX_EXTERNAL_SUBTITLE_BYTES = 5 * 1024 * 1024;

export interface ExternalSubtitleSource {
  discover(
    mediaFileId: string,
    mediaFilename?: string,
    signal?: AbortSignal,
    profileId?: string,
  ): Promise<ExternalSubtitleTrack[]>;
  load(
    fileId: string,
    signal?: AbortSignal,
    profileId?: string,
  ): Promise<{ filename: string; content: string }>;
}

/** A filename search must never receive another provider's variant ID or URL. */
export interface FilenameSubtitleSource extends ExternalSubtitleSource {
  discoverByFilename(
    filename: string,
    signal: AbortSignal,
    profileId: string,
  ): Promise<ExternalSubtitleTrack[]>;
}

/** Playback behavior is scoped to the adapter that issued the grant. */
export interface MediaPlayback {
  /** Omit to refresh on each subsequent request. Explicit retries always refresh. */
  readonly sourceCacheMs?: number;
  /** Only stable, public variant IDs may be returned in a player manifest. */
  readonly variantIsSourceVersion?: boolean;
  readonly siblingSubtitles?: ExternalSubtitleSource;
  readonly filenameSubtitles?: FilenameSubtitleSource;
}

export type MediaPlaybackLookup = (
  providerId: string,
) => MediaPlayback | undefined;

export function websharePlayback(
  siblingSubtitles?: ExternalSubtitleSource,
  filenameSubtitles?: FilenameSubtitleSource,
): MediaPlayback {
  return {
    sourceCacheMs: 60_000,
    variantIsSourceVersion: true,
    siblingSubtitles,
    filenameSubtitles,
  };
}

/** Compatibility for standalone route and subtitle service callers using a single source. */
export function legacyMediaPlayback(
  source?: ExternalSubtitleSource,
): MediaPlaybackLookup {
  const playback = websharePlayback(source);
  return (id) => (id === "webshare" ? playback : undefined);
}
