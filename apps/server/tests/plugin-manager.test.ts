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

describe("official service reservations", () => {
  const reserve = { action: "reserve", id: "opensubtitles" };
  const pending = { id: reserve.id, reserved: true, released: false };

  it("fulfills trusted server bundles once when a new server version ships them", async () => {
    const { manager, restart, transport } = setup();
    await manager.act({ action: "reserve", id: "google-drive" });
    const bundle = {
      id: "google-drive",
      category: "sync",
      publisher: "community",
      version: "2.0.0",
      installed: false,
    };
    const bundles = { list: () => [bundle], apply: vi.fn(() => true) };
    restart().reconcileBundles(bundles);
    expect(bundles.apply).not.toHaveBeenCalled();
    bundle.publisher = "official";
    restart().reconcileBundles(bundles);
    restart().reconcileBundles(bundles);
    expect(bundles.apply).toHaveBeenCalledExactlyOnceWith({
      action: "install-bundled",
      id: "google-drive",
      version: "2.0.0",
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it("only accepts known, unreleased plans and persists cancellation without a download", async () => {
    const { manager, restart, transport, options } = setup();
    expect(manager.snapshot().planned.map((item) => item.id)).toEqual([
      "imdb",
      "csfd",
      "opensubtitles",
      "titulky-com",
      "brave-search",
      "google-search",
      "google-drive",
    ]);
    await expect(manager.act({ ...reserve, id: "ftp" })).rejects.toMatchObject({
      code: "PLUGIN_INVALID_REQUEST",
    });
    await expect(manager.act({ ...reserve, repo: "other" })).rejects.toThrow();
    await manager.act(reserve);
    await expect(manager.act(reserve)).rejects.toThrow();
    expect(restart().snapshot().planned).toContainEqual(
      expect.objectContaining(pending),
    );
    await restart().act({ action: "cancel-reservation", id: reserve.id });
    expect(
      restart()
        .snapshot()
        .planned.some((item) => item.reserved),
    ).toBe(false);
    expect(transport).not.toHaveBeenCalled();
    options.officialKey = undefined;
    await expect(restart().act(reserve)).rejects.toMatchObject({
      code: "PLUGIN_UNAVAILABLE",
    });
  });

  it("installs the first matching signed release once, then leaves updates and removal to the owner", async () => {
    vi.useFakeTimers();
    const { manager, restart, transport, pkg, entry, envelope, catalog } =
      setup();
    pkg.manifest.id = reserve.id;
    await manager.act(reserve);
    const live = restart();
    const release = () =>
      transport.mockResolvedValueOnce(
        Buffer.from(
          JSON.stringify(envelope([{ ...entry(), publisher: "official" }])),
        ),
      );
    try {
      live.start();
      await vi.advanceTimersByTimeAsync(3001);
      expect(live.snapshot().installed).toEqual([]);
      expect(live.snapshot().available).toEqual([]);
      catalog.revision++;
      release();
      await vi.advanceTimersByTimeAsync(15 * 60 * 1000);
      expect(live.snapshot().installed[0]).toMatchObject({
        publisher: "official",
        enabled: true,
      });
      expect(
        restart()
          .snapshot()
          .planned.some((item) => item.id === reserve.id),
      ).toBe(false);
      expect(transport).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(15 * 60 * 1000);
      expect(transport).toHaveBeenCalledTimes(3);
      pkg.manifest.version = "2.0.0";
      catalog.revision++;
      release();
      await live.act(refresh);
      expect(live.snapshot().installed[0]?.manifest.version).toBe("1.0.0");
      await live.act(change(live, "uninstall"));
      release();
      await live.act(refresh);
      expect(live.snapshot().installed).toEqual([]);
      await expect(live.act(reserve)).rejects.toThrow();
    } finally {
      live.close();
      vi.useRealTimers();
    }
  });

  it("retries corrupted downloads, preserving the last successful refresh time and requiring consent for network access", async () => {
    const {
      manager,
      restart,
      pkg,
      entry,
      envelope,
      transport,
      now,
      options,
      activate,
    } = setup();
    pkg.manifest.id = "imdb";
    pkg.manifest.category = "metadata";
    pkg.manifest.permissions.origins = ["https://service.example"];
    pkg.adapter = {
      type: "http-json",
      endpoint: "https://service.example/api",
    };
    await manager.act({ action: "reserve", id: "imdb" });
    const signed = Buffer.from(
      JSON.stringify(envelope([{ ...entry(), publisher: "official" }])),
    );
    transport
      .mockResolvedValueOnce(signed)
      .mockResolvedValueOnce(Buffer.from("{}"));
    const failed = await manager.act(refresh);
    expect(failed.planned).toContainEqual(
      expect.objectContaining({ id: "imdb", reserved: true, released: true }),
    );
    expect(failed.installed).toEqual([]);
    const next = restart();
    const later = new Date(now().getTime() + 60000);
    options.now = () => later;
    transport.mockRejectedValueOnce(new Error("offline"));
    await expect(next.act(refresh)).rejects.toThrow();
    expect(next.snapshot().repositories[0]?.lastRefreshedAt).toBe(
      now().toISOString(),
    );
    transport.mockResolvedValueOnce(signed);
    const result = await next.act(refresh);
    expect(result.repositories[0]?.lastRefreshedAt).toBe(later.toISOString());
    expect(result.installed[0]).toMatchObject({ enabled: false });
    expect(activate).toHaveBeenLastCalledWith([]);
    await next.act(change(next, "enable"));
    expect(activate).toHaveBeenLastCalledWith(["1.0.0"]);
  });

  it("never fulfills a reservation from another repository, wrong category, withdrawn release or a changed trust key", async () => {
    const {
      manager,
      transport,
      restart,
      options,
      pkg,
      catalog,
      entry,
      envelope,
      officialKey,
    } = setup();
    await manager.act(reserve);
    pkg.manifest.id = reserve.id;
    const sign = () =>
      transport.mockResolvedValueOnce(
        Buffer.from(
          JSON.stringify(envelope([{ ...entry(), publisher: "official" }])),
        ),
      );
    sign();
    await manager.act({
      action: "add-repository",
      repo: "other",
      url: "https://other.example/index.json",
      publicKey: officialKey,
    });
    await manager.act({ action: "reserve", id: "imdb" });
    pkg.manifest.id = "imdb";
    sign();
    await manager.act({ action: "refresh", repo: "official" });
    pkg.manifest.id = reserve.id;
    catalog.revision++;
    catalog.revoked.push({ id: reserve.id, version: pkg.manifest.version });
    sign();
    await manager.act({ action: "refresh", repo: "official" });
    expect(transport).toHaveBeenCalledTimes(3);
    expect(manager.snapshot().installed).toEqual([]);
    expect(manager.snapshot().available).toEqual([]);
    options.officialKey = pluginFixture().officialKey;
    expect(
      restart()
        .snapshot()
        .planned.some((item) => item.reserved),
    ).toBe(false);
  });
});
