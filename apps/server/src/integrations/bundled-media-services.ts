import type { FastifyInstance } from "fastify";
import type { MediaProvider, PlaybackMediaInfo } from "@streamer-ai/contracts";
import { registerHellspyRoutes } from "../routes/hellspy.js";
import { registerWebshareRoutes } from "../routes/webshare.js";
import type { DiscoveryDiagnosticSink } from "../services/discovery-diagnostics.js";
import { WebshareExternalSubtitleService } from "../services/external-subtitle-service.js";
import type { PlaybackTicketInput } from "../services/playback-ticket-store.js";
import type { IntegrationStateStore } from "../stores/integration-state-store.js";
import type { SecretStore } from "../stores/secret-store.js";
import type { DownloadProvider } from "./download-provider.js";
import { HellspyClient } from "./hellspy-client.js";
import { HellspyMediaProvider } from "./hellspy-media-provider.js";
import {
  websharePlayback,
  type ExternalSubtitleSource,
  type MediaPlayback,
} from "./media-playback.js";
import type { ProviderFetch } from "./tmdb-api-client.js";
import { WebshareClient } from "./webshare-client.js";
import { WebshareDownloadProvider } from "./webshare-download-provider.js";
import { WebshareMediaProvider } from "./webshare-media-provider.js";

/** Only trusted server code may register Fastify handlers or access credential storage.
 * Marketplace packages cannot supply these factories.
 */
export interface MediaService {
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
  externalSubtitleSource?: ExternalSubtitleSource;
}
export type MediaServiceFactory = (
  dependencies: MediaServiceDependencies,
) => MediaService;

export const webshareService: MediaServiceFactory = ({
  fetch,
  secretStore,
  now,
  issuePlaybackTicket,
  probeMedia,
  diagnostic,
  integrationStateStore,
  profileExists,
  externalSubtitleSource,
}) => {
  const settings = { fetch, secretStore, timeoutMs: 8_000 };
  const client = new WebshareClient(settings);
  return {
    provider: new WebshareMediaProvider({
      client,
      issuePlaybackTicket,
      probeMedia,
      now,
      diagnostic,
    }),
    downloads: new WebshareDownloadProvider(client),
    playback: websharePlayback(
      externalSubtitleSource ?? new WebshareExternalSubtitleService(client),
    ),
    registerRoutes: (app) =>
      registerWebshareRoutes(app, {
        ...settings,
        integrationStateStore,
        profileExists,
        now,
      }),
  };
};

export const hellspyService: MediaServiceFactory = ({
  fetch,
  secretStore,
  now,
  issuePlaybackTicket,
  probeMedia,
  integrationStateStore,
  profileExists,
}) => {
  const client = new HellspyClient({ fetch, secretStore, now });
  return {
    provider: new HellspyMediaProvider({
      client,
      issuePlaybackTicket,
      probeMedia,
      now,
    }),
    registerRoutes: (app) =>
      registerHellspyRoutes(app, {
        client,
        secretStore,
        integrationStateStore,
        profileExists,
        now,
      }),
  };
};

export function createBundledMediaServices(
  dependencies: MediaServiceDependencies,
  factories: readonly MediaServiceFactory[] = [webshareService, hellspyService],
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
