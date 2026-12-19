import type { DownloadProvider } from "../integrations/download-provider.js";
import type { WebshareClient } from "./webshare-client.js";

export class WebshareDownloadProvider implements DownloadProvider {
  readonly id = "webshare";
  readonly legacyDirect = true;

  constructor(private readonly client: WebshareClient) {}

  async inspect(profileId: string, candidateId: string) {
    const file = await this.client.forProfile(profileId).fileInfo(candidateId);
    if (!file.downloadable || file.passwordProtected) return null;
    return { name: file.name, sizeBytes: file.size };
  }

  async createLink(
    profileId: string,
    candidateId: string,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    return this.client.forProfile(profileId).createVideoLink(candidateId);
  }
}
