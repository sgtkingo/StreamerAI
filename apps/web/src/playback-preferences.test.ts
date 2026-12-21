import { describe, expect, it } from "vitest";
import type { PlaybackMediaInfo } from "@streamer-ai/contracts";
import {
  DEFAULT_PLAYBACK_PREFERENCES,
  preferredAudioTrack,
  preferredSubtitle,
} from "./playback-preferences";

const media: PlaybackMediaInfo = {
  durationSeconds: 120,
  videoCodec: "h264",
  videoPixelFormat: "yuv420p",
  audioTracks: [
    {
      streamIndex: 1,
      codec: "aac",
      channels: 2,
      channelLayout: "stereo",
      language: "eng",
      title: null,
    },
    {
      streamIndex: 2,
      codec: "eac3",
      channels: 6,
      channelLayout: "5.1",
      language: "ces",
      title: null,
    },
  ],
  subtitleTracks: [
    { streamIndex: 3, codec: "subrip", language: "cze", title: null },
  ],
};

describe("profile playback preferences", () => {
  it("uses only a confident full match for the audio language and prefers playable embedded text", () => {
    const preferences = {
      ...DEFAULT_PLAYBACK_PREFERENCES,
      autoFindSubtitles: true,
    };
    const english = media.audioTracks[0];
    const file = {
      fileId: "full",
      filename: "movie.cs.srt",
      language: "cz",
      extension: "srt" as const,
      matchType: "normalized" as const,
      matchScore: 0.88,
      forced: false,
      default: false,
    };
    const info: PlaybackMediaInfo = {
      ...media,
      subtitleTracks: [],
      externalSubtitleTracks: [
        { ...file, fileId: "unknown", language: null },
        { ...file, fileId: "forced", forced: true },
        { ...file, fileId: "typo", matchType: "fuzzy" },
        { ...file, fileId: "wrong-language", language: "en" },
      ],
    };
    expect(preferredSubtitle(info, preferences, english)).toBe("off");
    info.externalSubtitleTracks!.push(file);
    expect(preferredSubtitle(info, preferences, english)).toBe("external:full");
    expect(preferredSubtitle(info, preferences, media.audioTracks[1])).toBe(
      "off",
    );
    info.subtitleTracks = [{ ...media.subtitleTracks[0]!, forced: true }];
    expect(preferredSubtitle(info, preferences, english)).toBe("external:full");
    info.subtitleTracks.push({ ...media.subtitleTracks[0]!, streamIndex: 4 });
    expect(preferredSubtitle(info, preferences, english)).toBe("embedded:4");
    expect(
      preferredSubtitle({ ...info, seekable: false }, preferences, english),
    ).toBe("external:full");
  });

  it("uses a matching external track for an explicit subtitle choice when only forced text is embedded", () => {
    const info: PlaybackMediaInfo = {
      ...media,
      subtitleTracks: [{ ...media.subtitleTracks[0]!, forced: true }],
      externalSubtitleTracks: [
        {
          fileId: "czech",
          filename: "movie.cs.srt",
          language: "cs",
          extension: "srt",
          matchType: "language",
          matchScore: 0.97,
          forced: false,
          default: false,
        },
      ],
    };
    expect(
      preferredSubtitle(info, DEFAULT_PLAYBACK_PREFERENCES, undefined, {
        audio: null,
        subtitles: "cs",
      }),
    ).toBe("external:czech");
  });
  it("falls back to profile audio and respects subtitle-only overrides", () => {
    const preferences = {
      ...DEFAULT_PLAYBACK_PREFERENCES,
      autoFindSubtitles: true,
      primaryAudioSubtitleLanguage: "cs" as const,
    };
    const audio = preferredAudioTrack(media, preferences, {
      audio: "ja",
      subtitles: null,
    });
    expect(audio?.streamIndex).toBe(2);
    expect(
      preferredSubtitle(media, preferences, audio, {
        audio: "ja",
        subtitles: null,
      }),
    ).toBe("embedded:3");
    expect(
      preferredSubtitle(media, preferences, audio, {
        audio: null,
        subtitles: "off",
      }),
    ).toBe("off");
    expect(
      preferredSubtitle(media, preferences, audio, {
        audio: null,
        subtitles: "fr",
      }),
    ).toBe("off");
  });
  it("prefers Czech audio even when English is the first track", () => {
    const audio = preferredAudioTrack(media, DEFAULT_PLAYBACK_PREFERENCES);
    expect(audio?.streamIndex).toBe(2);
    expect(preferredSubtitle(media, DEFAULT_PLAYBACK_PREFERENCES, audio)).toBe(
      "off",
    );
  });

  it("uses Czech subtitles for secondary English audio when enabled", () => {
    const preferences = {
      ...DEFAULT_PLAYBACK_PREFERENCES,
      autoFindSubtitles: true,
    };
    const englishOnly = { ...media, audioTracks: [media.audioTracks[0]!] };
    const audio = preferredAudioTrack(englishOnly, preferences);
    expect(audio?.streamIndex).toBe(1);
    expect(preferredSubtitle(englishOnly, preferences, audio)).toBe(
      "embedded:3",
    );
  });
});
