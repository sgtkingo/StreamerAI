import type { CatalogTitle, TitleSource } from "@streamer-ai/contracts";

const videoContainer = /^(mkv|avi|mp4|m4v|mov|webm|mpg|mpeg|ts|m2ts)$/i;

/** Older servers and cached source records did not advertise offline support. */
export function isDownloadableSource(source: TitleSource) {
  const allowed = source.downloadable ?? source.providerId === "webshare";
  const extension = source.releaseName.match(/\.([^.]+)$/)?.[1];
  return allowed && videoContainer.test(extension ?? "");
}

export function hasDownloadableSource(
  title: CatalogTitle,
  sources: TitleSource[],
) {
  if (sources.some(isDownloadableSource)) return true;
  // A legacy summary must never override an explicit rejection from the server.
  return (
    !title.sources?.some((source) => source.downloadable !== undefined) &&
    title.availabilityProvider === "webshare" &&
    (title.availability === "available" || title.availability === "partial") &&
    title.formats.some((format) => videoContainer.test(format.container ?? ""))
  );
}
