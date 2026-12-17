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
  detail: Pick<
    TitleDetail,
    "sourceProviderOrder" | "downloadLinks" | "localSourceGroups"
  > | null,
) {
  const sources = new Map(ranked.map((source) => [source.id, source]));
  const links = new Map(
    detail?.downloadLinks?.map((link) => [link.localSourceId, link]),
  );
  const hidden = new Set<string>();
  const aliases = new Map<string, string[]>();
  // Only fold copies present in this menu. Prefer the viewer's saved copy so
  // the delete action still refers to their download, even across profiles.
  for (const ids of detail?.localSourceGroups ?? []) {
    const copies = ids.flatMap((id) => {
      const source = sources.get(id);
      return source && isLocalSource(source) ? [source] : [];
    });
    if (copies.length < 2) continue;
    const primary =
      copies.find((s) => links.get(s.id)?.downloadId) ??
      copies.find((s) => links.has(s.id)) ??
      copies[0]!;
    const otherIds: string[] = [];
    for (const copy of copies) {
      if (copy === primary) continue;
      hidden.add(copy.id);
      otherIds.push(copy.id);
      const originId = links.get(copy.id)?.originSourceId;
      if (originId) otherIds.push(originId);
    }
    aliases.set(primary.id, otherIds);
  }
  const rows = ranked.map((source) => {
    const link = isLocalSource(source) ? links.get(source.id) : undefined;
    const origin = link && sources.get(link.originSourceId);
    if (origin && !isLocalSource(origin)) hidden.add(origin.id);
    return {
      source,
      providerId: isLocalSource(source) ? "local-files" : source.providerId,
      downloadId: link?.downloadId,
      aliases: aliases.get(source.id),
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
