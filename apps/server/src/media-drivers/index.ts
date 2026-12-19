import { registerHellspyRoutes } from "./hellspy.js";
import { registerWebshareRoutes } from "./webshare.js";
import { WebshareExternalSubtitleService } from "./external-subtitle-service.js";
import { HellspyClient } from "./hellspy-client.js";
import { HellspyMediaProvider } from "./hellspy-media-provider.js";
import { websharePlayback } from "../integrations/media-playback.js";
import type { MediaServiceFactory } from "../integrations/bundled-media-services.js";
import { WebshareClient } from "./webshare-client.js";
import { WebshareDownloadProvider } from "./webshare-download-provider.js";
import { WebshareMediaProvider } from "./webshare-media-provider.js";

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

export const drivers = [webshareService, hellspyService];
