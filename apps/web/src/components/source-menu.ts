import {
  orderMediaSources,
  type TitleDetail,
  type TitleSource,
} from "@streamer-ai/contracts";

export function isLocalSource(source: TitleSource) {
  return (
    source.providerId === "local-files" || source.providerId === "downloaded"
  );
}

// Keep playback IDs intact. The menu groups the server's ranked results by
// service and shows an indexed copy in place of its linked provider file.
export function sourceMenuChoices(
  ranked: TitleSource[],
  detail: Pick<TitleDetail, "sourceProviderOrder" | "downloadLinks"> | null,
) {
  const sources = new Map(ranked.map((source) => [source.id, source]));
  const links = new Map(
    detail?.downloadLinks?.map((link) => [link.localSourceId, link]),
  );
  const hidden = new Set<string>();
  const rows = ranked.map((source) => {
    const link = isLocalSource(source) ? links.get(source.id) : undefined;
    const origin = link && sources.get(link.originSourceId);
    if (origin && !isLocalSource(origin)) hidden.add(origin.id);
    return {
      source,
      providerId: isLocalSource(source) ? "local-files" : source.providerId,
      downloadId: link?.downloadId,
      origin: origin && !isLocalSource(origin) ? origin : undefined,
    };
  });
  return orderMediaSources(
    rows.filter((row) => !hidden.has(row.source.id)),
    detail?.sourceProviderOrder ?? ["local-files"],
  );
}

export function sourceDisplayFormat(source: TitleSource, origin?: TitleSource) {
  if (!origin) return source;
  const format = source.format;
  return {
    ...source,
    format: {
      ...format,
      resolution: format.resolution ?? origin.format.resolution,
      audioLanguages: format.audioLanguages.length
        ? format.audioLanguages
        : origin.format.audioLanguages,
      subtitleLanguages: format.subtitleLanguages.length
        ? format.subtitleLanguages
        : origin.format.subtitleLanguages,
    },
  };
}
