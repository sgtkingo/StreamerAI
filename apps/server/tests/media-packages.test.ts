import { it, expect, vi } from "vitest";
import { openStreamerDatabase } from "@streamer-ai/database";
import { createApp } from "../src/app.js";
import type { MediaProvider, ProviderContext } from "@streamer-ai/contracts";
import { drivers } from "../src/media-drivers/index.js";
import type { ProviderFetch } from "../src/integrations/tmdb-api-client.js";
import { InMemoryPlaybackTicketStore } from "../src/services/playback-ticket-store.js";
import { NonPersistentMemoryIntegrationStateStore } from "../src/stores/integration-state-store.js";
import {
  NonPersistentMemorySecretStore,
  profileSecretKey,
} from "../src/stores/secret-store.js";
import {
  accountSecretKey,
  HELLSPY_SESSION_SECRET_KEY,
  WEBSHARE_WST_SECRET_KEY,
} from "../src/stores/account-integrations.js";
import { pluginFixture } from "./plugin-fixture.js";

type Id = "webshare" | "hellspy";
async function setup(id: Id, connected = false) {
  const f = pluginFixture();
  const web = id === "webshare";
  Object.assign(f.pkg.manifest, {
    id,
    name: web ? "Webshare" : "Hellspy",
    category: "media",
    permissions: {
      origins: [web ? "https://webshare.cz" : "https://api.hellspy.to"],
    },
  });
  f.pkg.adapter = web
    ? {
        type: "media-service",
        protocol: "webshare-v1",
        searchLimit: 3,
        downloads: true,
        siblingSubtitles: true,
      }
    : {
        type: "media-service",
        protocol: "hellspy-v1",
        searchLimit: 5,
        downloads: false,
        siblingSubtitles: false,
      };
  const database = openStreamerDatabase({ filename: ":memory:" });
  const state = new NonPersistentMemoryIntegrationStateStore();
  const secretStore = new NonPersistentMemorySecretStore();
  const providerFetch = vi.fn<ProviderFetch>(
    async () =>
      new Response("<response><status>OK</status><total>0</total></response>"),
  );
  const tickets = new InMemoryPlaybackTicketStore(f.now);
  const setConnected = async () => {
    await state.set({
      integrationId: id,
      configured: true,
      status: "connected",
      updatedAt: f.now().toISOString(),
    });
    if (web)
      await secretStore.set(
        profileSecretKey("default", WEBSHARE_WST_SECRET_KEY),
        "stored-wst",
      );
  };
  const transport = vi.fn(f.transport);
  let provider: MediaProvider;
  const create = (officialKey = f.officialKey) =>
    createApp({
      environment: "test",
      logger: false,
      database,
      now: f.now,
      integrationStateStore: state,
      secretStore,
      providerFetch,
      bundledMediaServices: drivers.map((createDriver) => (dependencies) => {
        const service = createDriver(dependencies);
        if (service.provider.descriptor().id === id)
          provider = service.provider;
        return service;
      }),
      playbackTicketStore: tickets,
      plugins: { officialKey, transport },
    });
  if (connected) {
    const previous = create("");
    await previous.ready();
    await setConnected();
    await previous.close();
  }
  let app = create();
  const act = (payload: object) =>
    app.inject({ method: "POST", url: "/api/v1/plugins/actions", payload });
  const get = async () => (await app.inject({ url: "/api/v1/plugins" })).json();
  const integration = async () =>
    (await app.inject({ url: "/api/v1/integrations" }))
      .json()
      .items.find((item: { id: string }) => item.id === id);
  const action = (action: string) => act({ ...f.install(), action });
  return {
    ...f,
    database,
    providerFetch,
    tickets,
    setConnected,
    state,
    secretStore,
    act,
    get,
    integration,
    action,
    transport,
    refresh: () => act({ action: "refresh" }),
    connect: () =>
      app.inject({
        method: "POST",
        url: "/api/v1/integrations/" + id + "/connect",
        payload: { username: "test@example.org", password: "example" },
      }),
    disconnect: () =>
      app.inject({ method: "DELETE", url: "/api/v1/integrations/" + id }),
    search: () =>
      provider.searchText!({ query: "movie", limit: 30, offset: 0 }, {
        profileId: "default",
      } as ProviderContext),
    restart: async (key?: string) => {
      await app.close();
      app = create(key);
    },
    close: async () => {
      await app.close();
      database.close();
    },
  };
}

it.each(["webshare", "hellspy"] as const)(
  "gates %s setup, keeps credentials through disable and disconnects on uninstall even after revocation",
  async (id) => {
    const f = await setup(id);
    try {
      expect(await f.integration()).toBeUndefined();
      expect((await f.connect()).statusCode).toBe(404);
      expect(f.providerFetch).not.toHaveBeenCalled();
      expect((await f.refresh()).statusCode).toBe(200);
      const listing = await f.get();
      expect(listing.bundled.map((item: { id: string }) => item.id)).toEqual([
        "local-files",
        "local-subtitles",
        "cloudflare-sync",
        "tmdb",
        "ftp",
        "ftps",
        "sftp",
        "nas",
        "webshare-subtitles",
        "opensubtitles",
      ]);
      expect(listing.available).toHaveLength(1);
      expect(
        (await f.act({ action: "install-bundled", id, version: "0.26.0" }))
          .statusCode,
      ).toBe(409);
      expect((await f.action("install")).statusCode).toBe(200);
      expect(await f.integration()).toMatchObject({
        managed: true,
        configured: false,
        planned: false,
      });
      expect(f.providerFetch).not.toHaveBeenCalled();
      await f.setConnected();
      expect((await f.get()).installed[0]).toMatchObject({ connected: true });
      const key = accountSecretKey(
        f.database.accounts.getLocal().id,
        id === "webshare"
          ? WEBSHARE_WST_SECRET_KEY
          : HELLSPY_SESSION_SECRET_KEY,
      );
      await f.secretStore.set(key, "test-token");
      expect(
        (await f.act({ ...f.install(), action: "uninstall", sha256: "stale" }))
          .statusCode,
      ).toBe(409);
      expect(await f.secretStore.has(key)).toBe(true);
      f.tickets.issue({
        grantId: "current",
        profileId: "default",
        providerId: id,
        titleId: "sai:preview:lake-house",
        variantId: "v1",
        directUrl: "https://cdn.example.org/file",
        expiresAt: "2026-12-19T10:10:00Z",
      });
      expect((await f.action("disable")).statusCode).toBe(200);
      expect(f.tickets.get("current")).toBeNull();
      await f.restart();
      expect((await f.connect()).statusCode).toBe(404);
      expect(await f.integration()).toMatchObject({
        configured: true,
        disabled: true,
        managed: true,
      });
      expect((await f.action("enable")).statusCode).toBe(200);
      expect(await f.integration()).toMatchObject({
        configured: true,
        managed: true,
      });
      f.catalog.revision++;
      f.catalog.revoked.push({ id, version: "1.0.0" });
      expect((await f.refresh()).statusCode).toBe(200);
      expect((await f.action("enable")).statusCode).toBe(409);
      expect(await f.secretStore.has(key)).toBe(true);
      expect((await f.action("uninstall")).statusCode).toBe(200);
      expect(await f.secretStore.has(key)).toBe(false);
      expect(f.state.isConfigured(id)).toBe(false);
      await f.restart();
      expect(await f.integration()).toBeUndefined();
      expect(f.providerFetch).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it("preserves an existing Webshare account and applies only reviewed search limits, including after offline restart", async () => {
  const f = await setup("webshare", true);
  try {
    expect(await f.integration()).toMatchObject({ configured: true });
    expect(f.transport).not.toHaveBeenCalled();
    await f.refresh();
    expect((await f.get()).available[0]).toMatchObject({
      legacyConnected: true,
    });
    expect((await f.action("install")).statusCode).toBe(200);
    expect(await f.integration()).toMatchObject({
      configured: true,
      managed: true,
    });
    await f.restart();
    expect(f.transport).toHaveBeenCalledTimes(2);
    expect(await f.search()).toEqual([]);
    const init = f.providerFetch.mock.calls[0]![1];
    expect(new URLSearchParams(String(init.body)).get("limit")).toBe("3");
    const stored = await f.secretStore.get(
      profileSecretKey("default", WEBSHARE_WST_SECRET_KEY),
    );
    expect(stored).toBe("stored-wst");
    expect(JSON.stringify(await f.get())).not.toContain(stored);
    expect((await f.action("disable")).statusCode).toBe(200);
    await expect(f.search()).rejects.toThrow();
    expect(f.providerFetch).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
  }
});

it("never authorizes the media drivers via a custom catalog, a different origin, or an invalid package proof", async () => {
  const f = await setup("hellspy");
  try {
    const add = await f.act({
      action: "add-repository",
      repo: "custom",
      url: "https://other.example.org/v1.json",
      publicKey: f.officialKey,
    });
    expect(add.statusCode).toBe(200);
    expect((await f.get()).available).toHaveLength(0);
    expect((await f.act({ ...f.install(), repo: "custom" })).statusCode).toBe(
      409,
    );
    f.pkg.manifest.permissions.origins = ["https://other.example.org"];
    await f.refresh();
    expect((await f.get()).available).toHaveLength(0);
    f.pkg.manifest.permissions.origins = ["https://api.hellspy.to"];
    f.catalog.revision++;
    await f.refresh();
    expect((await f.action("install")).statusCode).toBe(200);
    await f.setConnected();
    const saved = f.database.settings.get<{
      installed: { current: { proof: { signature: string } } }[];
    }>("server.plugins.v1")!;
    saved.installed[0]!.current.proof.signature = "invalid";
    f.database.settings.set("server.plugins.v1", saved);
    await f.restart();
    expect((await f.get()).installed).toHaveLength(0);
    expect(await f.integration()).toBeUndefined();
    await f.refresh();
    await f.restart();
    expect(await f.integration()).toBeUndefined();
    expect(f.providerFetch).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("keeps an adopted service retired when its pin is missing or it is uninstalled and a connection is restored", async () => {
  const f = await setup("hellspy", true);
  try {
    await f.refresh();
    expect((await f.action("install")).statusCode).toBe(200);
    await f.restart("");
    expect(await f.integration()).toBeUndefined();
    expect((await f.connect()).statusCode).toBe(404);
    await f.restart();
    expect(await f.integration()).toMatchObject({
      managed: true,
      configured: true,
    });
    expect((await f.disconnect()).statusCode).toBe(204);
    expect((await f.action("uninstall")).statusCode).toBe(200);
    await f.setConnected();
    await f.restart();
    expect(await f.integration()).toBeUndefined();
  } finally {
    await f.close();
  }
});

it("restores the previous reviewed package and aborts in-flight requests when disabled", async () => {
  const f = await setup("webshare", true);
  try {
    await f.refresh();
    const first = f.install();
    expect((await f.act(first)).statusCode).toBe(200);
    f.pkg.manifest.version = "1.0.1";
    if (f.pkg.adapter.type !== "media-service") throw Error();
    f.pkg.adapter.searchLimit = 7;
    f.catalog.revision++;
    await f.refresh();
    expect((await f.action("install")).statusCode).toBe(200);
    await f.restart();
    await f.search();
    expect(
      new URLSearchParams(f.providerFetch.mock.calls[0]![1].body).get("limit"),
    ).toBe("7");
    const rollback = await f.act({
      ...f.install(),
      action: "rollback",
      rollbackVersion: first.version,
    });
    expect(rollback.statusCode).toBe(200);
    await f.search();
    expect(
      new URLSearchParams(f.providerFetch.mock.calls[1]![1].body).get("limit"),
    ).toBe("3");
    const started = Promise.withResolvers<void>();
    f.providerFetch.mockImplementationOnce(
      async (_url, { signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
          started.resolve();
        }),
    );
    const request = expect(f.search()).rejects.toThrow();
    await started.promise;
    expect((await f.act({ ...first, action: "disable" })).statusCode).toBe(200);
    await request;
  } finally {
    await f.close();
  }
});
