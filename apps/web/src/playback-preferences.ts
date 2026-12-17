import type {
  PlaybackAudioTrack,
  PlaybackMediaInfo,
  PlaybackPreferences,
  TitleLanguages,
} from "@streamer-ai/contracts";

export const DEFAULT_PLAYBACK_PREFERENCES: PlaybackPreferences = {
  primaryAudioLanguage: "cs",
  secondaryAudioLanguage: "en",
  autoFindSubtitles: false,
  primaryAudioSubtitleLanguage: "off",
  secondaryAudioSubtitleLanguage: "cs",
  audioOutputDeviceId: "default",
  defaultVolume: 80,
  skipSeconds: 10,
  autoPlayNextEpisode: true,
  subtitleSizePercent: 100,
  subtitleColor: "#ffffff",
  subtitleFont: "sans",
};

const languageAliases: Record<string, string[]> = {
  cs: ["cs", "ces", "cze", "cz"],
  en: ["en", "eng"],
  sk: ["sk", "slk", "slo"],
  de: ["de", "deu", "ger"],
  fr: ["fr", "fra", "fre"],
  es: ["es", "spa"],
  it: ["it", "ita"],
  pl: ["pl", "pol"],
  ja: ["ja", "jpn", "jap"],
};

function matchesLanguage(actual: string | null, preferred: string): boolean {
  return (
    actual !== null &&
    (languageAliases[preferred] ?? [preferred]).includes(
      actual.trim().toLowerCase().split(/[-_]/)[0] ?? "",
    )
  );
}

export function preferredAudioTrack(
  info: PlaybackMediaInfo,
  preferences: PlaybackPreferences,
  languages?: TitleLanguages,
): PlaybackAudioTrack | undefined {
  const audio = languages?.audio;
  return (
    (audio
      ? info.audioTracks.find((track) => matchesLanguage(track.language, audio))
      : undefined) ??
    info.audioTracks.find((track) =>
      matchesLanguage(track.language, preferences.primaryAudioLanguage),
    ) ??
    info.audioTracks.find((track) =>
      matchesLanguage(track.language, preferences.secondaryAudioLanguage),
    ) ??
    info.audioTracks[0]
  );
}

function profileSubtitleLanguage(
  preferences: PlaybackPreferences,
  audio: PlaybackAudioTrack | undefined,
) {
  if (!preferences.autoFindSubtitles || !audio) return "off";
  if (matchesLanguage(audio.language, preferences.primaryAudioLanguage))
    return preferences.primaryAudioSubtitleLanguage;
  if (matchesLanguage(audio.language, preferences.secondaryAudioLanguage))
    return preferences.secondaryAudioSubtitleLanguage;
  return "off";
}

export function preferredSubtitle(
  info: PlaybackMediaInfo,
  preferences: PlaybackPreferences,
  audio: PlaybackAudioTrack | undefined,
  languages?: TitleLanguages,
): string {
  const desired =
    languages?.subtitles ?? profileSubtitleLanguage(preferences, audio);
  if (desired === "off") return "off";
  const matches = (track: { language: string | null }) =>
    matchesLanguage(track.language, desired);
  if (!languages?.subtitles) {
    const embedded = info.subtitleTracks.find(matches);
    return embedded ? `embedded:${embedded.streamIndex}` : "off";
  }
  // Forced tracks can contain only signs or isolated lines of dialogue.
  const embedded = info.subtitleTracks.filter(matches);
  const full = embedded.find((track) => !track.forced);
  if (full) return `embedded:${full.streamIndex}`;
  const external = info.externalSubtitleTracks?.find(
    (track) => matches(track) && !track.forced && track.matchType !== "fuzzy",
  );
  if (external) return `external:${external.fileId}`;
  return embedded[0] ? `embedded:${embedded[0].streamIndex}` : "off";
}
