import type {
  MetadataProvider,
  SubtitleProvider,
} from "@streamer-ai/contracts";
import type { PluginPackage } from "@streamer-ai/sdk";
import { AdapterRegistry } from "../integrations/provider-registry.js";
import { createPluginAdapter } from "./adapters.js";
import type { PluginTransport } from "./transport.js";
import { isDeepStrictEqual } from "node:util";

interface Active {
  pkg: PluginPackage;
  lifetime: AbortController;
  adapter: ReturnType<typeof createPluginAdapter>;
}

/** Prepare immutable registry snapshots, then publish in one synchronous step.
 * Removed providers become unusable even through an old playback selection. */
export class PluginRuntime {
  private active = new Map<string, Active>();
  subtitles: AdapterRegistry<SubtitleProvider>;
  constructor(
    private readonly transport: PluginTransport,
    private readonly now: () => Date,
    private readonly baseSubtitles: AdapterRegistry<SubtitleProvider>,
    private readonly onMetadataChange: (metadata: MetadataProvider[]) => void,
  ) {
    this.subtitles = baseSubtitles;
  }
  has(id: string) {
    return this.active.has(id);
  }
  descriptors() {
    return [...this.active.values()].map((item) =>
      item.adapter.provider.descriptor(),
    );
  }
  prepare(packages: PluginPackage[]) {
    const next = new Map<string, Active>();
    const subtitles = [...this.baseSubtitles.list()];
    const metadata: MetadataProvider[] = [];
    for (const pkg of packages) {
      const id = pkg.manifest.id;
      let item = this.active.get(id);
      if (!item || !isDeepStrictEqual(item.pkg, pkg)) {
        const lifetime = new AbortController();
        const adapter = createPluginAdapter(
          pkg,
          this.transport,
          this.now,
          lifetime.signal,
        );
        adapter.provider.descriptor();
        item = { pkg, lifetime, adapter };
      }
      next.set(id, item);
      if (item.adapter.family === "subtitle")
        subtitles.push(item.adapter.provider);
      else metadata.push(item.adapter.provider);
    }
    const registry = new AdapterRegistry("subtitle", subtitles);
    return () => {
      for (const [id, item] of this.active)
        if (next.get(id) !== item) item.lifetime.abort();
      this.active = next;
      this.subtitles = registry;
      this.onMetadataChange(metadata);
    };
  }
  close() {
    for (const item of this.active.values()) item.lifetime.abort();
  }
}
