import type {
  MediaServiceAdapter,
  PluginPackage,
  PluginCatalog,
  CatalogEnvelope,
} from "@streamer-ai/sdk";
import { parsePackage, verifyCatalog } from "@streamer-ai/sdk";

export function consume(
  input: unknown,
  envelope: CatalogEnvelope,
  publicKey: string,
) {
  const service: PluginPackage = parsePackage(input);
  const catalog: PluginCatalog = verifyCatalog(envelope, publicKey);
  const endpoint: string | null =
    service.adapter.type === "http-json" ? service.adapter.endpoint : null;
  if (service.adapter.type === "media-service") {
    const adapter: MediaServiceAdapter = service.adapter;
    if (adapter.protocol === "hellspy-v1") {
      const downloads: false = adapter.downloads;
      const siblingSubtitles: false = adapter.siblingSubtitles;
      return { catalog, downloads, siblingSubtitles };
    }
    const downloads: true = adapter.downloads;
    const siblingSubtitles: true = adapter.siblingSubtitles;
    return { catalog, downloads, siblingSubtitles };
  }
  // @ts-expect-error AI agents stay in the application.
  service.manifest.category = "agent";
  return { catalog, endpoint };
}
