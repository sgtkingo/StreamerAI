import type { FastifyInstance, FastifyRequest } from "fastify";
import { INTEGRATION_DESCRIPTORS } from "@streamer-ai/contracts";
import type { StreamerDatabase } from "@streamer-ai/database";
import type { IntegrationStateStore } from "../stores/integration-state-store.js";
import { SERVER_VERSION } from "../version.js";
import { PluginError } from "./manager.js";

const key = "server.plugins.removed-bundles.v1";
const definitions = [
  {
    id: "local-files",
    publisher: "official",
    preinstalled: true,
    name: "Local folders and data",
  },
  {
    id: "cloudflare-sync",
    publisher: "official",
    preinstalled: true,
    name: "Cloud Sync",
  },
  { id: "tmdb", publisher: "official", preinstalled: false, name: "TMDB" },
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
  private removed = new Set<string>();
  private inFlight = new Map<FastifyRequest, string>();
  private readonly bundles: ReadonlyArray<(typeof definitions)[number]>;
  constructor(
    private readonly db: StreamerDatabase,
    private readonly state: IntegrationStateStore,
    providers: ReadonlySet<string>,
    private readonly cloudConnected: () => boolean,
  ) {
    this.bundles = definitions.filter(
      (service) => service.preinstalled || providers.has(service.id),
    );
    const saved = db.settings.get<string[]>(key);
    for (const service of this.bundles) {
      if (
        !service.preinstalled &&
        Array.isArray(saved) &&
        saved.includes(service.id)
      )
        this.removed.add(service.id);
    }
  }
  available(id: string) {
    return !this.removed.has(id);
  }
  private connected(id: string) {
    if (id === "cloudflare-sync") return this.cloudConnected();
    return this.db.profiles
      .list()
      .some((profile) => this.state.isConfigured(id, profile.id));
  }
  list() {
    return this.bundles.map((service) => ({
      ...service,
      version: SERVER_VERSION,
      description: INTEGRATION_DESCRIPTORS[service.id].description.en,
      category: INTEGRATION_DESCRIPTORS[service.id].kind,
      author:
        service.publisher === "official"
          ? "StreamerAI"
          : "StreamerAI community",
      installed: this.available(service.id),
      connected: this.connected(service.id),
    }));
  }
  apply(value: unknown) {
    if (!value || typeof value !== "object") return false;
    const { action, id, version } = value as Record<string, unknown>;
    if (action !== "install-bundled" && action !== "uninstall-bundled")
      return false;
    const service = this.bundles.find((item) => item.id === id);
    if (!service || service.preinstalled || version !== SERVER_VERSION)
      throw new PluginError("PLUGIN_CONFLICT");
    const install = action === "install-bundled";
    if (
      this.available(service.id) === install ||
      (!install &&
        (this.connected(service.id) ||
          [...this.inFlight.values()].includes(service.id)))
    )
      throw new PluginError("PLUGIN_CONFLICT");
    const next = new Set(this.removed);
    if (install) next.delete(service.id);
    else next.add(service.id);
    this.db.settings.set(key, [...next]);
    this.removed = next;
    return true;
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
      if (!this.available(id)) {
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
