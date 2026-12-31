import { translate, useTranslation } from "../i18n";
import { useState } from "react";
import type { CatalogTitle } from "@streamer-ai/contracts";
import { Icon } from "./Icon";

const sourceMarks: Record<string, { label: string; asset: string }> = {
  tmdb: { label: "TMDB", asset: "tmdb" },
  webshare: { label: "Webshare", asset: "webshare" },
  "webshare-subtitles": { label: "Webshare Subtitles", asset: "webshare" },
  hellspy: { label: "Hellspy", asset: "hellspy" },
  csfd: { label: "ČSFD", asset: "csfd" },
  downloaded: { label: "Downloaded", asset: "downloaded" },
  "local-files": { label: "Local files", asset: "local-files" },
  "local-subtitles": { label: "Local files", asset: "local-files" },
  ftp: { label: "FTP", asset: "ftp" },
  ftps: { label: "FTPS", asset: "ftps" },
  sftp: { label: "SFTP", asset: "sftp" },
  nas: { label: "NAS", asset: "nas" },
  opensubtitles: { label: "OpenSubtitles", asset: "opensubtitles" },
  "titulky-com": { label: "Titulky.com", asset: "titulky-com" },
};

export function sourceName(providerId: string, t = translate): string {
  return (
    (sourceMarks[providerId] ? t(sourceMarks[providerId].label) : undefined) ??
    providerId
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase())
  );
}

export function SourceIcon({ providerId }: { providerId: string }) {
  const asset = sourceMarks[providerId]?.asset ?? "generic";
  const [unavailable, setUnavailable] = useState<string>();
  if (unavailable === asset) {
    return <Icon name="services" className="source-icon" size={20} />;
  }
  return (
    <img
      className="source-icon"
      src={`/source-icons/${asset}.svg`}
      onError={() => setUnavailable(asset)}
      alt=""
      width="20"
      height="20"
      loading="lazy"
    />
  );
}

/** Stream providers take priority; preview and legacy records fall back to provenance. */
export function titleSourceProviderIds(
  title: CatalogTitle,
  episode?: { seasonNumber: number; episodeNumber: number },
): string[] {
  const sources = (title.sources ?? []).filter((source) =>
    episode
      ? source.seasonNumber === episode.seasonNumber &&
        source.episodeNumber === episode.episodeNumber
      : title.kind === "series" ||
        (source.seasonNumber === null && source.episodeNumber === null),
  );
  const providers = [...new Set(sources.map((source) => source.providerId))];
  if (providers.length > 0) return providers;
  if (
    !episode &&
    title.availability !== "unavailable" &&
    title.availabilityProvider
  ) {
    return [title.availabilityProvider];
  }
  return [title.metadataProvider];
}

export function SourceOriginStack({ providerIds }: { providerIds: string[] }) {
  const t = useTranslation();
  const unique = [...new Set(providerIds)];
  if (unique.length === 0) return null;
  const visible = unique.slice(0, 3);
  return (
    <span
      className={`source-origin source-origin--${visible.length}${unique.length > 3 ? " source-origin--overflow" : ""}`}
      role="img"
      aria-label={t(
        "Sources: {0}{1}",
        visible.map((id) => sourceName(id, t)).join(", "),
        unique.length > 3 ? t(", and {0} more", unique.length - 3) : "",
      )}
    >
      {visible.map((providerId, index) => (
        <span
          className={`source-origin__item source-origin__item--${index}`}
          key={providerId}
        >
          <SourceIcon providerId={providerId} />
        </span>
      ))}
    </span>
  );
}
