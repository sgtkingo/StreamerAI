import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  INTEGRATION_DESCRIPTORS,
  type SupportedLocale,
  NETWORK_STORAGE_IDS,
  SUBTITLE_SERVICE_IDS,
} from "@streamer-ai/contracts";
import type { StreamerDatabase } from "@streamer-ai/database";
import type { MediaServiceAdapter } from "@streamer-ai/sdk";
import type { IntegrationStateStore } from "../stores/integration-state-store.js";
import {
  accountSecretKey,
  HELLSPY_SESSION_SECRET_KEY,
  WEBSHARE_WST_SECRET_KEY,
  OPENSUBTITLES_SECRET_KEY,
  WEBSHARE_SUBTITLES_SECRET_KEY,
} from "../stores/account-integrations.js";
import type { SecretStore } from "../stores/secret-store.js";
import { TMDB_READ_TOKEN_SECRET_KEY } from "../integrations/tmdb-client.js";
import { subtitleLookupSettings } from "../services/local-subtitles.js";
import { SERVER_VERSION } from "../version.js";
import { PluginError } from "./manager.js";

const key = "server.plugins.removed-bundles.v1";
const optionalKeys = new Map<string, string>([
  ["hellspy", "server.plugins.installed-media.v1"],
  ...NETWORK_STORAGE_IDS.map(
    (id) => [id, "server.plugins.installed-network.v1"] as const,
  ),
  ...SUBTITLE_SERVICE_IDS.map(
    (id) => [id, "server.plugins.installed-subtitles.v1"] as const,
  ),
]);
const mediaIds = new Set(["webshare", "hellspy"]);
const credentialKeys = new Map([
  ["tmdb", TMDB_READ_TOKEN_SECRET_KEY],
  ["webshare", WEBSHARE_WST_SECRET_KEY],
  ["webshare-subtitles", WEBSHARE_SUBTITLES_SECRET_KEY],
  ["opensubtitles", OPENSUBTITLES_SECRET_KEY],
  ["hellspy", HELLSPY_SESSION_SECRET_KEY],
  ...NETWORK_STORAGE_IDS.map((id) => [id, "storage." + id] as const),
]);
const definitions = [
  {
    id: "local-files",
    publisher: "official",
    preinstalled: true,
    name: "Local folders and data",
  },
  {
    id: "local-subtitles",
    publisher: "official",
    preinstalled: true,
    name: "Local files",
  },
  {
    id: "cloudflare-sync",
    publisher: "official",
    preinstalled: true,
    name: "Cloud Sync",
  },
  { id: "tmdb", publisher: "official", preinstalled: false, name: "TMDB" },
  ...[...NETWORK_STORAGE_IDS, ...SUBTITLE_SERVICE_IDS].map((id) => ({
    id,
    publisher: "official" as const,
    preinstalled: false as const,
    name: INTEGRATION_DESCRIPTORS[id].name.en,
  })),
  {
    id: "webshare",
    publisher: "community",
    preinstalled: false,
    name: "Webshare",
  },
  {
    id: "hellspy",
    publisher: "community",
    preinstalled: false,
    name: "Hellspy",
  },
] as const;

/** Trusted adapters delivered with the server. Existing installations retain
 * every connection. Removal retires routes and source participation, leaving
 * the server's signed distribution intact for offline reinstallation. */
export class BundledServices {
  private removing = new Set<string>();
  private removed = new Set<string>();
  private inFlight = new Map<FastifyRequest, string>();
  private readonly legacy = new Set<string>();
  private readonly retired = new Set<string>();
  private media = new Map<string, MediaServiceAdapter | null>();
  private readonly lifetimes = new Map<string, AbortController>();
  private readonly bundles: ReadonlyArray<(typeof definitions)[number]>;
  constructor(
    private readonly db: StreamerDatabase,
    private readonly secrets: SecretStore,
    private readonly state: IntegrationStateStore,
    private readonly providers: ReadonlySet<string>,
    private readonly cloudConnected: () => boolean,
    private readonly signedMedia = false,
    private readonly stopMedia?: (id: string) => void,
  ) {
    this.bundles = definitions.filter(
      (service) => service.preinstalled || providers.has(service.id),
    );
    const saved = db.settings.get<string[]>(key);
    for (const service of this.bundles) {
      const storageKey = optionalKeys.get(service.id);
      if (storageKey) {
        const installed = db.settings.get<string[]>(storageKey);
        // Keep a connected legacy account, but don't install Hellspy alongside Webshare.
        if (
          service.id === "hellspy" &&
          installed === null &&
          !saved?.includes(service.id) &&
          (this.state.isConfigured(service.id) || this.connected(service.id))
        )
          continue;
        if (!Array.isArray(installed) || !installed.includes(service.id))
          this.removed.add(service.id);
        continue;
      }
      if (
        !service.preinstalled &&
        Array.isArray(saved) &&
        saved.includes(service.id)
      )
        this.removed.add(service.id);
    }
    // Keep an existing account usable offline until the owner explicitly
    // adopts its signed package. Never resurrect disabled or corrupt installs.
    for (const id of mediaIds) {
      if (this.supportsMedia(id) && !this.removed.has(id) && this.connected(id))
        this.legacy.add(id);
    }
  }
  retireLegacy(ids: Iterable<string>) {
    for (const id of ids) {
      this.retired.add(id);
      this.legacy.delete(id);
    }
  }
  supportsMedia(id: string) {
    return this.signedMedia && mediaIds.has(id) && this.providers.has(id);
  }
  legacyConnected(id: string) {
    return this.legacy.has(id) && this.connected(id);
  }
  managedMedia(id: string, profileId: string) {
    if (!this.providers.has(id) || !this.media.has(id)) return;
    if (this.media.get(id)) return "active" as const;
    if (this.state.isConfigured(id, profileId)) return "disabled" as const;
  }
  setMedia(next: Map<string, MediaServiceAdapter | null>) {
    const previous = this.media;
    this.media = next;
    for (const id of mediaIds) {
      if (previous.get(id) && !next.get(id)) this.stop(id);
    }
  }
  private stop(id: string) {
    this.lifetimes.get(id)?.abort();
    this.lifetimes.delete(id);
    this.stopMedia?.(id);
  }
  lifetime(id: string): AbortSignal {
    if (!this.available(id)) throw new PluginError("PLUGIN_UNAVAILABLE");
    let active = this.lifetimes.get(id);
    if (!active) {
      active = new AbortController();
      this.lifetimes.set(id, active);
    }
    return active.signal;
  }
  searchLimit(id: string) {
    return this.media.get(id)?.searchLimit ?? 100;
  }
  downloads(id: string) {
    return this.available(id) && (this.media.get(id)?.downloads ?? true);
  }
  siblingSubtitles(id: string) {
    return this.available(id) && (this.media.get(id)?.siblingSubtitles ?? true);
  }
  available(id: string) {
    if ((mediaIds.has(id) || optionalKeys.has(id)) && !this.providers.has(id))
      return false;
    if (this.supportsMedia(id) || this.retired.has(id))
      return !!this.media.get(id) || this.legacyConnected(id);
    return !this.removed.has(id);
  }
  busy(id: string) {
    return [...this.inFlight.values()].includes(id);
  }
  connected(id: string) {
    if (id === "cloudflare-sync") return this.cloudConnected();
    if (id === "local-subtitles") return subtitleLookupSettings(this.db).local;
    return this.db.profiles
      .list()
      .some((profile) => this.state.isConfigured(id, profile.id));
  }
  list(locale: SupportedLocale = "en") {
    return this.bundles
      .filter(
        (service) =>
          !this.supportsMedia(service.id) && !this.retired.has(service.id),
      )
      .map((service) => ({
        ...service,
        version: SERVER_VERSION,
        name:
          locale === "en"
            ? service.name
            : INTEGRATION_DESCRIPTORS[service.id].name[locale],
        description: INTEGRATION_DESCRIPTORS[service.id].description[locale],
        category: INTEGRATION_DESCRIPTORS[service.id].kind,
        author:
          service.publisher === "official"
            ? "StreamerAI"
            : "StreamerAI community",
        installed: this.available(service.id),
        connected: this.connected(service.id),
      }));
  }
  // Only install is synchronous, for matching trusted bundles at startup.
  apply(value: {
    action: "install-bundled";
    id: string;
    version: string;
  }): boolean;
  apply(value: unknown): boolean | Promise<boolean>;
  apply(value: unknown) {
    if (!value || typeof value !== "object") return false;
    const { action, id, version } = value as Record<string, unknown>;
    if (action !== "install-bundled" && action !== "uninstall-bundled")
      return false;
    const service = this.bundles.find((item) => item.id === id);
    if (
      !service ||
      service.preinstalled ||
      this.supportsMedia(service.id) ||
      this.retired.has(service.id) ||
      version !== SERVER_VERSION
    )
      throw new PluginError("PLUGIN_CONFLICT");
    const install = action === "install-bundled";
    if (this.available(service.id) === install || this.removing.has(service.id))
      throw new PluginError("PLUGIN_CONFLICT");
    if (install) this.setInstalled(service.id, true);
    else
      return this.disconnectForRemoval(service.id, () =>
        this.setInstalled(service.id, false),
      ).then(() => true);
    return true;
  }

  /** Hold the service lock until both credential cleanup and the installation
   * change are committed. Neither disabling nor upgrading enters this path. */
  async disconnectForRemoval(id: string, remove: () => void) {
    const key = credentialKeys.get(id);
    if (!key || this.busy(id) || this.removing.has(id))
      throw new PluginError("PLUGIN_CONFLICT");
    this.removing.add(id);
    const undo: Array<() => Promise<void>> = [];
    try {
      // Multiple profiles can share credentials, but state stores may still be profile-scoped.
      for (const account of this.db.accounts.list()) {
        const name = accountSecretKey(account.id, key);
        const previous = await this.secrets.get(name);
        if (previous === undefined) continue;
        await this.secrets.delete(name);
        undo.push(() => this.secrets.set(name, previous));
      }
      for (const profile of this.db.profiles.list()) {
        const previous = await this.state.get(id, profile.id);
        if (!previous) continue;
        await this.state.delete(id, profile.id);
        undo.push(() => this.state.set(previous, profile.id));
      }
      remove();
    } catch {
      // Try every remaining restore even if one of the stores stays unavailable.
      for (const restore of undo.reverse()) {
        try {
          await restore();
        } catch {
          continue;
        }
      }
      throw new PluginError("PLUGIN_DISCONNECT_FAILED");
    } finally {
      this.removing.delete(id);
    }
  }

  private setInstalled(id: string, install: boolean) {
    const next = new Set(this.removed);
    if (install) next.delete(id);
    else next.add(id);
    const storageKey = optionalKeys.get(id);
    if (storageKey) {
      const saved = this.db.settings.get<string[]>(storageKey);
      const installed = new Set(Array.isArray(saved) ? saved : []);
      if (install) installed.add(id);
      else installed.delete(id);
      this.db.settings.set(storageKey, [...installed]);
    } else
      this.db.settings.set(
        key,
        [...next].filter((id) => !optionalKeys.has(id)),
      );
    this.removed = next;
    if (!install && (mediaIds.has(id) || optionalKeys.has(id))) this.stop(id);
  }
  guard(app: FastifyInstance) {
    app.addHook("preHandler", async (request, reply) => {
      const id = /^\/api\/v1\/integrations\/([a-z0-9-]+)(?:\/|$)/.exec(
        request.routeOptions.url ?? "",
      )?.[1];
      if (
        !id ||
        !this.bundles.some((item) => !item.preinstalled && item.id === id)
      )
        return;
      if (this.removing.has(id))
        return reply.code(409).send({
          error: {
            code: "PLUGIN_CONFLICT",
            message: "This service is being uninstalled.",
          },
        });
      const disconnect = request.method === "DELETE" && this.media.has(id);
      if (!disconnect && !this.available(id)) {
        return reply.code(404).send({
          error: {
            code: "INTEGRATION_NOT_INSTALLED",
            message: "Install this service in Marketplace first.",
          },
        });
      }
      this.inFlight.set(request, id);
    });
    app.addHook("onResponse", async (request) => {
      const id = this.inFlight.get(request);
      if (
        id &&
        request.method === "DELETE" &&
        this.legacy.has(id) &&
        !this.connected(id)
      ) {
        this.legacy.delete(id);
        this.stop(id);
      }
      this.inFlight.delete(request);
    });
    app.addHook("onRequestAbort", async (request) => {
      this.inFlight.delete(request);
    });
  }
  /** Even restored credentials cannot activate a removed service. */
  activeStore(): IntegrationStateStore {
    const delegate = this.state;
    return {
      persistence: delegate.persistence,
      isPersistent: delegate.isPersistent,
      isReady: () => delegate.isReady(),
      get: async (id, profile) =>
        this.available(id) ? delegate.get(id, profile) : undefined,
      isConfigured: (id, profile) =>
        this.available(id) && delegate.isConfigured(id, profile),
      list: async (profile) =>
        (await delegate.list(profile)).filter((item) =>
          this.available(item.integrationId),
        ),
      set: (state, profile) => delegate.set(state, profile),
      delete: (id, profile) => delegate.delete(id, profile),
    };
  }
}
