import { existsSync } from "node:fs";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { MediaProvider, PlaybackMediaInfo } from "@streamer-ai/contracts";
import type { DiscoveryDiagnosticSink } from "../services/discovery-diagnostics.js";
import type { PlaybackTicketInput } from "../services/playback-ticket-store.js";
import type { IntegrationStateStore } from "../stores/integration-state-store.js";
import type { SecretStore } from "../stores/secret-store.js";
import type { DownloadProvider } from "./download-provider.js";
import {
  type ExternalSubtitleSource,
  type FilenameSubtitleSource,
  type MediaPlayback,
} from "./media-playback.js";
import type { ProviderFetch } from "./tmdb-api-client.js";

/** Only trusted server code may register Fastify handlers or access credential storage.
 * Marketplace packages cannot supply these factories.
 */
export interface MediaService {
  readonly filenameSubtitles?: FilenameSubtitleSource;
  readonly provider: MediaProvider;
  readonly downloads?: DownloadProvider;
  readonly playback?: MediaPlayback;
  registerRoutes(app: FastifyInstance): void;
}

export interface MediaServiceDependencies {
  fetch: ProviderFetch;
  now: () => Date;
  issuePlaybackTicket: (input: PlaybackTicketInput) => string | Promise<string>;
  probeMedia: (url: string) => Promise<PlaybackMediaInfo>;
  diagnostic: DiscoveryDiagnosticSink;
  secretStore: SecretStore;
  integrationStateStore: IntegrationStateStore;
  profileExists: (profileId: string) => boolean;
  accountId?: (profileId: string) => string | undefined;
  isOwner?: (request: FastifyRequest) => boolean;
  revoke?: (id: string) => void;
  onRevoke?: (listener: () => void) => (() => void) | undefined;
  externalSubtitleSource?: ExternalSubtitleSource;
  mediaSignal?: (id: string) => AbortSignal;
  searchLimit?: (id: string) => number;
}
export type MediaServiceFactory = (
  dependencies: MediaServiceDependencies,
) => MediaService;

// Compose mounts the matching driver image read-only. A standalone core can
// run without either service. No paths or executable code come from the feed.
const drivers =
  process.env.STREAMERAI_SEPARATE_MEDIA === "1" &&
  !existsSync(new URL("../media-drivers/index.js", import.meta.url))
    ? []
    : (await import("../media-drivers/index.js")).drivers;

export function createBundledMediaServices(
  dependencies: MediaServiceDependencies,
  factories: readonly MediaServiceFactory[] = drivers,
) {
  const services = factories.map((create) => create(dependencies));
  const playback = new Map<string, MediaPlayback>();
  for (const service of services) {
    const { id } = service.provider.descriptor();
    if (service.downloads && service.downloads.id !== id)
      throw new Error(
        "A download capability must belong to its media provider.",
      );
    if (service.playback) playback.set(id, service.playback);
  }
  return {
    webshareSubtitles: services.find(
      (s) => s.provider.descriptor().id === "webshare",
    )?.filenameSubtitles,
    providers: services.map((service) => service.provider),
    downloads: services.flatMap((service) =>
      service.downloads ? [service.downloads] : [],
    ),
    playbackFor: (id: string) => playback.get(id),
    registerRoutes(app: FastifyInstance) {
      for (const service of services) service.registerRoutes(app);
    },
  };
}
