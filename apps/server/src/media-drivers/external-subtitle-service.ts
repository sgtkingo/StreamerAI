import { MAX_EXTERNAL_SUBTITLE_BYTES } from "../integrations/media-playback.js";
import { ProviderRequestError } from "../integrations/provider-http.js";
import type {
  WebshareClient,
  WebshareSimilarSubtitleItem,
} from "./webshare-client.js";

import {
  type ExternalSubtitleCandidate,
  splitFilename,
  subtitleExtension,
  matchExternalSubtitleFilename,
  subtitleQuery,
  decodeSubtitle,
} from "../services/subtitle-files.js";
export { MAX_EXTERNAL_SUBTITLE_BYTES };
export {
  matchExternalSubtitleFilename,
  type ExternalSubtitleExtension,
  type ExternalSubtitleMatchType,
  type ExternalSubtitleCandidate,
} from "../services/subtitle-files.js";
type SubtitleClient = WebshareClient;

function validFileId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,160}$/.test(value);
}

/** Grant ownership of discovered IDs is enforced by the playback route. */
export class WebshareExternalSubtitleService {
  constructor(
    private readonly client: SubtitleClient,
    private readonly searchLimit = () => 100,
  ) {}

  async discover(
    mediaFileId: string,
    mediaFilename?: string,
    signal?: AbortSignal,
    profileId = "default",
  ): Promise<ExternalSubtitleCandidate[]> {
    if (!validFileId(mediaFileId))
      throw new TypeError("Media file ID is invalid.");
    const client = this.client.forProfile(profileId);
    const filename =
      mediaFilename ?? (await client.fileInfo(mediaFileId, signal)).name;
    if (!splitFilename(filename) || /[:?#]/.test(filename)) return [];
    const items = await client.similarSubtitles(filename, signal);
    return this.matches(filename, items, mediaFileId);
  }

  /** Search all categories. A video-only search excludes standalone subtitles. */
  async discoverByFilename(
    filename: string,
    signal: AbortSignal,
    profileId: string,
  ): Promise<ExternalSubtitleCandidate[]> {
    const media = splitFilename(filename);
    if (!media || /[:?#]/.test(filename)) return [];
    const query = subtitleQuery(media.stem);
    if (!query) return [];
    const client = this.client.forProfile(profileId);
    if (!(await client.hasCredential())) return [];
    const result = await client.search(
      { query, category: "all", sort: "smallest", limit: this.searchLimit() },
      signal,
    );
    return this.matches(
      filename,
      result.items.filter((item) => !item.passwordProtected),
    );
  }

  private matches(
    filename: string,
    items: WebshareSimilarSubtitleItem[],
    mediaFileId?: string,
  ) {
    const byFileId = new Map<string, ExternalSubtitleCandidate>();
    for (const item of items) {
      if (
        !validFileId(item.ident) ||
        item.ident === mediaFileId ||
        item.size === null ||
        item.size < 1 ||
        item.size > MAX_EXTERNAL_SUBTITLE_BYTES
      )
        continue;
      const extension = subtitleExtension(item.name);
      if (!extension) continue;
      if (item.type !== null && item.type.toLowerCase() !== extension) continue;
      const match = matchExternalSubtitleFilename(filename, item.name);
      if (!match) continue;
      const candidate = {
        fileId: item.ident,
        filename: item.name,
        extension,
        ...match,
      };
      const previous = byFileId.get(item.ident);
      if (!previous || previous.matchScore < candidate.matchScore) {
        byFileId.set(item.ident, candidate);
      }
    }
    return [...byFileId.values()]
      .sort(
        (left, right) =>
          right.matchScore - left.matchScore ||
          left.filename.localeCompare(right.filename) ||
          left.fileId.localeCompare(right.fileId),
      )
      .slice(0, 100);
  }

  async load(
    fileId: string,
    signal?: AbortSignal,
    profileId = "default",
  ): Promise<{ filename: string; content: string }> {
    if (!validFileId(fileId))
      throw new TypeError("Subtitle file ID is invalid.");
    const client = this.client.forProfile(profileId);
    const file = await client.fileInfo(fileId, signal);
    const extension = subtitleExtension(file.name);
    if (
      !file.downloadable ||
      file.passwordProtected ||
      file.copyrighted ||
      !extension ||
      (file.type !== null && file.type.toLowerCase() !== extension) ||
      file.size === null ||
      file.size < 1 ||
      file.size > MAX_EXTERNAL_SUBTITLE_BYTES
    ) {
      throw new ProviderRequestError("webshare", "forbidden", false);
    }
    const bytes = await client.downloadFile(
      fileId,
      MAX_EXTERNAL_SUBTITLE_BYTES,
      signal,
    );
    return { filename: file.name, content: decodeSubtitle(bytes, "webshare") };
  }
}
