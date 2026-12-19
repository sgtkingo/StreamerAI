import type {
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
  // @ts-expect-error AI agents stay in the application.
  service.manifest.category = "agent";
  return { catalog, endpoint };
}
