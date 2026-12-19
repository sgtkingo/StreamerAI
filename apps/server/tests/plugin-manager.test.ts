import { describe, it, expect, vi } from "vitest";
import {
  PluginManager,
  type PluginManagerOptions,
} from "../src/plugins/manager.js";
import { pluginFixture } from "./plugin-fixture.js";

function setup() {
  const fixture = pluginFixture();
  let saved: unknown = null;
  const store = vi.fn((_key: string, value: unknown) => {
    saved = structuredClone(value);
  });
  const transport = vi.fn(fixture.transport);
  const activate = vi.fn();
  const options: PluginManagerOptions = {
    now: fixture.now,
    transport,
    officialKey: fixture.officialKey,
    settings: { get: <T>() => structuredClone(saved) as T | null, set: store },
    prepare: (packages) => () =>
      activate(packages.map((p) => p.manifest.version)),
  };
  const restart = () => new PluginManager(options);
  return {
    ...fixture,
    transport,
    store,
    options,
    restart,
    activate,
    manager: restart(),
  };
}
const refresh = { action: "refresh" };
const change = (manager: PluginManager, action: string) => {
  const { manifest, artifact, rollbackVersion } =
    manager.snapshot().installed[0]!;
  return {
    action,
    id: manifest.id,
    version: manifest.version,
    sha256: artifact.sha256,
    rollbackVersion,
  };
};
describe("owner-installed packages", () => {
  it("checks catalogs daily without automatically installing releases and stops on close", async () => {
    vi.useFakeTimers();
    const { manager, transport } = setup();
    try {
      manager.start();
      await vi.advanceTimersByTimeAsync(3001);
      expect(manager.snapshot().available).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(86400000);
      expect(transport).toHaveBeenCalledTimes(2);
      expect(manager.snapshot().installed).toEqual([]);
      manager.close();
      await vi.advanceTimersByTimeAsync(86400000);
      expect(transport).toHaveBeenCalledTimes(2);
    } finally {
      manager.close();
      vi.useRealTimers();
    }
  });
  it("verifies and persists a package, updates, rolls back offline and removes it", async () => {
    const { manager, restart, activate, install, pkg, catalog, transport } =
      setup();
    expect(manager.snapshot().available).toHaveLength(0);
    await manager.act(refresh);
    expect((await manager.act(install())).installed[0]).toMatchObject({
      enabled: true,
      rollbackVersion: null,
    });
    expect(activate).toHaveBeenLastCalledWith(["1.0.0"]);
    pkg.manifest.version = "1.10.0";
    catalog.revision++;
    const stale = change(manager, "disable");
    await manager.act(refresh);
    expect((await manager.act(install())).installed[0]?.rollbackVersion).toBe(
      "1.0.0",
    );
    await expect(manager.act(stale)).rejects.toMatchObject({
      code: "PLUGIN_CONFLICT",
    });
    const reloaded = restart();
    expect(activate).toHaveBeenLastCalledWith(["1.10.0"]);
    transport.mockClear();
    await reloaded.act(change(reloaded, "disable"));
    expect(activate).toHaveBeenLastCalledWith([]);
    await reloaded.act(change(reloaded, "rollback"));
    expect(activate).toHaveBeenLastCalledWith([]);
    await reloaded.act(change(reloaded, "enable"));
    expect(activate).toHaveBeenLastCalledWith(["1.0.0"]);
    await reloaded.act(change(reloaded, "uninstall"));
    expect(restart().snapshot().installed).toEqual([]);
    expect(transport).not.toHaveBeenCalled();
  });
  it("refuses stale, substituted and expired catalogs, keeping the previous snapshot", async () => {
    const { manager, restart, catalog, transport, options, install, pkg } =
      setup();
    catalog.revision = 7;
    await manager.act(refresh);
    const rejected = { code: "PLUGIN_VERIFICATION_FAILED" };
    transport.mockResolvedValueOnce(
      Buffer.from(JSON.stringify(pluginFixture().envelope())),
    );
    await expect(manager.act(refresh)).rejects.toMatchObject(rejected);
    pkg.manifest.name = "Substitution";
    await expect(manager.act(refresh)).rejects.toMatchObject(rejected);
    catalog.revision--;
    await expect(restart().act(refresh)).rejects.toMatchObject(rejected);
    expect(manager.snapshot().available[0]?.manifest.name).toBe(
      "Test subtitles",
    );
    options.now = () => new Date("2027-01-01");
    await expect(manager.act(refresh)).rejects.toMatchObject(rejected);
    await expect(manager.act(install())).rejects.toMatchObject({
      code: "PLUGIN_UNAVAILABLE",
    });
    expect(restart().snapshot().available).toEqual([]);
  });
  it("pins the reviewed hash, length and manifest and never activates on failed writes", async () => {
    const { manager, transport, install, store, activate, entry } = setup();
    await manager.act(refresh);
    await expect(
      manager.act({ ...install(), sha256: "different" }),
    ).rejects.toMatchObject({ code: "PLUGIN_CONFLICT" });
    expect(transport).toHaveBeenCalledTimes(1);
    transport.mockResolvedValueOnce(Buffer.from("{}"));
    await expect(manager.act(install())).rejects.toMatchObject({
      code: "PLUGIN_VERIFICATION_FAILED",
    });
    store.mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    await expect(manager.act(install())).rejects.toThrow("disk full");
    expect(activate).not.toHaveBeenCalled();
    expect(manager.snapshot().installed).toEqual([]);
    const mismatch = entry();
    mismatch.manifest = { ...mismatch.manifest, description: "Different" };
    const other = setup();
    other.transport.mockResolvedValueOnce(
      Buffer.from(JSON.stringify(other.envelope([mismatch]))),
    );
    await other.manager.act(refresh);
    await expect(other.manager.act(other.install())).rejects.toMatchObject({
      code: "PLUGIN_VERIFICATION_FAILED",
    });
  });
  it("revokes cached installations even after restart and prevents downgrade", async () => {
    const { manager, restart, activate, install, catalog, pkg } = setup();
    await manager.act(refresh);
    await manager.act(install());
    pkg.manifest.version = "0.9.9";
    catalog.revision++;
    await manager.act(refresh);
    await expect(manager.act(install())).rejects.toMatchObject({
      code: "PLUGIN_CONFLICT",
    });
    catalog.revoked.push({ id: pkg.manifest.id, version: "1.0.0" });
    catalog.revision++;
    await manager.act(refresh);
    expect(activate).toHaveBeenLastCalledWith([]);
    expect(restart().snapshot().installed[0]).toMatchObject({
      enabled: false,
      revoked: true,
    });
    await expect(manager.act(change(manager, "enable"))).rejects.toMatchObject({
      code: "PLUGIN_REVOKED",
    });
  });
  it("protects repository ownership, builtins and concurrent actions", async () => {
    const { manager, transport, officialKey, install } = setup();
    const add = {
      action: "add-repository",
      repo: "other",
      url: "https://other.example/catalog.json",
      publicKey: officialKey,
    };
    await expect(
      manager.act({ ...add, url: "https://localhost/" }),
    ).rejects.toMatchObject({ code: "PLUGIN_INVALID_REQUEST" });
    expect(transport).not.toHaveBeenCalled();
    await manager.act(add);
    await manager.act(refresh);
    const pending = manager.act(install());
    await expect(manager.act(install())).rejects.toMatchObject({
      code: "PLUGIN_CONFLICT",
    });
    await pending;
    await expect(
      manager.act({ ...install(), repo: "other" }),
    ).rejects.toMatchObject({ code: "PLUGIN_CONFLICT" });
    await expect(
      manager.act({ action: "remove-repository", repo: "official" }),
    ).rejects.toThrow();
    await manager.act({ action: "remove-repository", repo: "other" });
    const fresh = setup();
    fresh.pkg.manifest.id = "webshare";
    await fresh.manager.act(refresh);
    expect(fresh.manager.snapshot().available).toEqual([]);
    await expect(fresh.manager.act(fresh.install())).rejects.toMatchObject({
      code: "PLUGIN_CONFLICT",
    });
  });
});
