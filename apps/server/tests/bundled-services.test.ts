import { it, expect, vi } from "vitest";
import { openStreamerDatabase } from "@streamer-ai/database";
import { NonPersistentMemorySecretStore } from "../src/stores/secret-store.js";
import { accountSecretKey } from "../src/stores/account-integrations.js";
import { TMDB_READ_TOKEN_SECRET_KEY } from "../src/integrations/tmdb-client.js";
import { createApp } from "../src/app.js";
import { SERVER_VERSION } from "../src/version.js";
import { NonPersistentMemoryIntegrationStateStore } from "../src/stores/integration-state-store.js";

it("keeps local and sync preinstalled and lets an owner retire and reinstall a connected community service offline", async () => {
  const database = openStreamerDatabase({ filename: ":memory:" });
  const providerFetch = vi.fn().mockRejectedValue(new Error("offline"));
  const state = new NonPersistentMemoryIntegrationStateStore();
  const secrets = new NonPersistentMemorySecretStore();
  const start = () =>
    createApp({
      database,
      environment: "test",
      logger: false,
      providerFetch,
      secretStore: secrets,
      integrationStateStore: state,
    });
  let app = start();
  const apply = (
    id: string,
    action = "uninstall-bundled",
    version = SERVER_VERSION,
  ) =>
    app.inject({
      method: "POST",
      url: "/api/v1/plugins/actions",
      payload: { id, action, version },
    });
  const bundled = async () =>
    (await app.inject({ url: "/api/v1/plugins" })).json().bundled;
  const items = async () =>
    (await app.inject({ url: "/api/v1/integrations" })).json().items;
  try {
    const before = await bundled();
    const tmdb = accountSecretKey(
      database.accounts.getLocal().id,
      TMDB_READ_TOKEN_SECRET_KEY,
    );
    await secrets.set(tmdb, "tmdb-secret");
    await state.set({
      integrationId: "tmdb",
      status: "connected",
      configured: true,
      updatedAt: new Date().toISOString(),
    });
    expect((await apply("tmdb")).statusCode).toBe(200);
    expect(await secrets.has(tmdb)).toBe(false);
    expect(state.isConfigured("tmdb")).toBe(false);
    expect((await apply("tmdb", "install-bundled")).statusCode).toBe(200);
    for (const id of ["webshare", "hellspy"])
      expect(before).toContainEqual(
        expect.objectContaining({
          id,
          publisher: "community",
          installed: id === "webshare",
          preinstalled: false,
        }),
      );
    expect(before).not.toContainEqual(
      expect.objectContaining({ id: "ollama" }),
    );
    for (const id of ["local-files", "local-subtitles", "cloudflare-sync"]) {
      expect(before).toContainEqual(
        expect.objectContaining({
          id,
          publisher: "official",
          preinstalled: true,
          installed: true,
        }),
      );
      expect((await apply(id)).statusCode).toBe(409);
    }
    await state.set({
      integrationId: "webshare",
      configured: true,
      status: "connected",
      updatedAt: new Date().toISOString(),
    });
    expect(
      (await apply("webshare", "uninstall-bundled", "0.0.1")).statusCode,
    ).toBe(409);
    expect(state.isConfigured("webshare")).toBe(true);
    expect((await apply("webshare")).statusCode).toBe(200);
    expect(state.isConfigured("webshare")).toBe(false);
    await app.close();
    app = start();
    expect(await bundled()).toContainEqual(
      expect.objectContaining({ id: "webshare", installed: false }),
    );
    expect(await items()).not.toContainEqual(
      expect.objectContaining({ id: "webshare" }),
    );
    const prefs = await app.inject({
      url: "/api/v1/profiles/default/media-source-preferences",
    });
    expect(prefs.json().providerOrder).not.toContain("webshare");
    const blocked = await app.inject({
      method: "POST",
      url: "/api/v1/integrations/webshare/connect",
      payload: { username: "test", password: "password" },
    });
    expect(blocked.statusCode).toBe(404);
    expect(blocked.json().error.code).toBe("INTEGRATION_NOT_INSTALLED");
    expect(providerFetch).not.toHaveBeenCalled();
    expect((await apply("webshare", "install-bundled")).statusCode).toBe(200);
    expect(await items()).not.toContainEqual(
      expect.objectContaining({ id: "hellspy" }),
    );
    expect((await apply("hellspy", "install-bundled")).statusCode).toBe(200);
    expect(await items()).toContainEqual(
      expect.objectContaining({ id: "hellspy" }),
    );
    expect(await items()).toContainEqual(
      expect.objectContaining({ id: "webshare", configured: false }),
    );
    expect(providerFetch).not.toHaveBeenCalled();
  } finally {
    await app.close();
    database.close();
  }
});
