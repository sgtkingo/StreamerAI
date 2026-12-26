import { translate } from "./i18n";
import type { TitleSource } from "@streamer-ai/contracts";

/** Human-readable hints only; playback rechecks the selected file. */
export function sourceLabel(source: TitleSource): string {
  const quality = source.format.resolution ?? translate("Quality unknown");
  const audio = source.format.audioLanguages.length
    ? source.format.audioLanguages
        .map((language) => language.toUpperCase())
        .join(" / ")
    : translate("Audio to verify");
  const subtitles = source.format.subtitleLanguages.length
    ? " " +
      translate(
        "· Sub {0}",
        source.format.subtitleLanguages
          .map((language) => language.toUpperCase())
          .join(" / "),
      )
    : "";
  return `${quality} · ${audio}${subtitles}`;
}
