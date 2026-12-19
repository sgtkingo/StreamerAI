import { it, expect, vi } from "vitest";
import { openStreamerDatabase } from "@streamer-ai/database";
import { createApp } from "../src/app.js";
import { SERVER_VERSION } from "../src/version.js";
import { NonPersistentMemoryIntegrationStateStore } from "../src/stores/integration-state-store.js";

it("keeps local and sync preinstalled and lets an owner retire and reinstall a disconnected community service offline", async () => {
  const database = openStreamerDatabase({ filename: ":memory:" });
  const providerFetch = vi.fn().mockRejectedValue(new Error("offline"));
  const state = new NonPersistentMemoryIntegrationStateStore();
  const start = () =>
    createApp({
      database,
      environment: "test",
      logger: false,
      providerFetch,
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
    for (const id of ["webshare", "hellspy"])
      expect(before).toContainEqual(
        expect.objectContaining({
          id,
          publisher: "community",
          installed: true,
          preinstalled: false,
        }),
      );
    expect(before).not.toContainEqual(
      expect.objectContaining({ id: "ollama" }),
    );
    for (const id of ["local-files", "cloudflare-sync"]) {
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
    expect((await apply("webshare")).statusCode).toBe(409);
    await state.delete("webshare");
    expect(
      (await apply("webshare", "uninstall-bundled", "0.0.1")).statusCode,
    ).toBe(409);
    expect((await apply("webshare")).statusCode).toBe(200);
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
    expect(await items()).toContainEqual(
      expect.objectContaining({ id: "webshare", configured: false }),
    );
    expect(providerFetch).not.toHaveBeenCalled();
  } finally {
    await app.close();
    database.close();
  }
});
