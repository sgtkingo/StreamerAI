import { WEBSHARE_SUBTITLES_SECRET_KEY } from "../stores/account-integrations.js";
import { NETWORK_STORAGE_IDS } from "@streamer-ai/contracts";
import { storageService } from "./network-storage.js";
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
import type { ProviderFetch } from "../integrations/tmdb-api-client.js";

function scopedFetch(
  id: string,
  fetch: ProviderFetch,
  lifetime?: (id: string) => AbortSignal,
): ProviderFetch {
  return async (url, options) => {
    const active = lifetime?.(id);
    if (!active) return fetch(url, options);
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.any([options.signal, active]),
    });
    active.throwIfAborted();
    return response;
  };
}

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
  mediaSignal,
  searchLimit,
}) => {
  const settings = {
    fetch: scopedFetch("webshare", fetch, mediaSignal),
    secretStore,
    timeoutMs: 8_000,
  };
  const client = new WebshareClient(settings);
  const subtitleSettings = {
    ...settings,
    fetch: scopedFetch("webshare-subtitles", fetch, mediaSignal),
    credentialKey: WEBSHARE_SUBTITLES_SECRET_KEY,
  };
  return {
    provider: new WebshareMediaProvider({
      client,
      searchLimit: () => searchLimit?.("webshare") ?? 100,
      issuePlaybackTicket,
      probeMedia,
      now,
      diagnostic,
    }),
    downloads: new WebshareDownloadProvider(client),
    playback: websharePlayback(externalSubtitleSource),
    filenameSubtitles: new WebshareExternalSubtitleService(
      new WebshareClient(subtitleSettings),
    ),
    registerRoutes: (app) => {
      const shared = { integrationStateStore, profileExists, now };
      registerWebshareRoutes(app, { ...settings, ...shared });
      registerWebshareRoutes(
        app,
        { ...subtitleSettings, ...shared },
        "webshare-subtitles",
      );
    },
  };
};

export const hellspyService: MediaServiceFactory = ({
  fetch,
  mediaSignal,
  searchLimit,
  secretStore,
  now,
  issuePlaybackTicket,
  probeMedia,
  integrationStateStore,
  profileExists,
}) => {
  const client = new HellspyClient({
    fetch: scopedFetch("hellspy", fetch, mediaSignal),
    secretStore,
    now,
  });
  return {
    provider: new HellspyMediaProvider({
      client,
      searchLimit: () => searchLimit?.("hellspy") ?? 64,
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

export const drivers = [
  webshareService,
  hellspyService,
  ...NETWORK_STORAGE_IDS.map((id) => storageService(id)),
];
