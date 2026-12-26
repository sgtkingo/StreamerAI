import type {
  MediaLanguage,
  PlaybackPreferences,
  TitleLanguages,
} from "./onboarding.js";
import type {
  ExternalSubtitleTrack,
  PlaybackAudioTrack,
  PlaybackMediaInfo,
} from "./providers.js";
import { mediaLanguageCode } from "./source-selection.js";

export function preferredAudioTrack(
  info: PlaybackMediaInfo,
  preferences: PlaybackPreferences,
  languages?: TitleLanguages,
): PlaybackAudioTrack | undefined {
  const find = (language: MediaLanguage) =>
    info.audioTracks.find(
      (track) => mediaLanguageCode(track.language) === language,
    );
  return (
    (languages?.audio ? find(languages.audio) : undefined) ??
    find(preferences.primaryAudioLanguage) ??
    find(preferences.secondaryAudioLanguage) ??
    info.audioTracks[0]
  );
}

export function preferredSubtitleLanguage(
  preferences: PlaybackPreferences,
  audio: PlaybackAudioTrack | undefined,
  languages?: TitleLanguages,
): MediaLanguage | "off" {
  if (languages?.subtitles) return languages.subtitles;
  if (!preferences.autoFindSubtitles || !audio) return "off";
  const code = mediaLanguageCode(audio.language);
  if (code === preferences.primaryAudioLanguage)
    return preferences.primaryAudioSubtitleLanguage;
  if (code === preferences.secondaryAudioLanguage)
    return preferences.secondaryAudioSubtitleLanguage;
  return "off";
}

export function usableExternalSubtitle(
  track: ExternalSubtitleTrack,
  language: MediaLanguage,
): boolean {
  return (
    !track.forced &&
    track.matchType !== "fuzzy" &&
    mediaLanguageCode(track.language) === language
  );
}

/** Forced subtitles may cover only signs or isolated lines of dialogue. */
export function fullEmbeddedSubtitle(
  info: PlaybackMediaInfo,
  language: MediaLanguage,
) {
  if (info.seekable === false) return undefined;
  return info.subtitleTracks.find(
    (track) => !track.forced && mediaLanguageCode(track.language) === language,
  );
}

export function preferredSubtitle(
  info: PlaybackMediaInfo,
  preferences: PlaybackPreferences,
  audio: PlaybackAudioTrack | undefined,
  languages?: TitleLanguages,
): string {
  const desired = preferredSubtitleLanguage(preferences, audio, languages);
  if (desired === "off") return "off";
  const full = fullEmbeddedSubtitle(info, desired);
  if (full) return `embedded:${full.streamIndex}`;
  const external = info.externalSubtitleTracks?.find((track) =>
    usableExternalSubtitle(track, desired),
  );
  if (external) return `external:${external.fileId}`;
  if (
    info.subtitleTranslation?.to === desired &&
    !info.subtitleTranslation.manualOnly
  )
    return `ai:${desired}:${info.subtitleTranslation.trackId}${info.subtitleTranslation.agent ? ":" + info.subtitleTranslation.agent : ""}`;
  const forced =
    info.seekable !== false &&
    info.subtitleTracks.find(
      (track) => track.forced && mediaLanguageCode(track.language) === desired,
    );
  return forced ? `embedded:${forced.streamIndex}` : "off";
}
