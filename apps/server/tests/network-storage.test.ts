import { it, expect, vi } from "vitest";
import {
  NETWORK_STORAGE_IDS,
  type MediaProvider,
  type ProviderContext,
} from "@streamer-ai/contracts";
import { openStreamerDatabase } from "@streamer-ai/database";
import { accountSecretKey } from "../src/stores/account-integrations.js";
import { createApp } from "../src/app.js";
import { storageService } from "../src/media-drivers/network-storage.js";
import {
  InvalidStorage,
  StorageUnavailable,
  parseLocation,
  parseFiles,
  type StorageClient,
} from "../src/media-drivers/network-storage-client.js";
import {
  byteRange,
  NetworkPlaybackProxy,
} from "../src/media-drivers/network-proxy.js";
import type { NetworkId } from "../src/media-drivers/network-provider.js";
import { NonPersistentMemorySecretStore } from "../src/stores/secret-store.js";
import { SqliteIntegrationStateStore } from "../src/stores/integration-state-store.js";
import { InMemoryPlaybackTicketStore } from "../src/services/playback-ticket-store.js";

const extra = {
  ftp: { port: 21, allowInsecure: true },
  ftps: { port: 21 },
  sftp: { port: 22, hostKey: "ssh-ed25519 " + "A".repeat(68) },
  nas: { port: 445, share: "Movies" },
};
const config = (id: NetworkId) => ({
  host: "storage.lan",
  path: "/private-library",
  username: "test-user",
  password: "secret-value",
  ...extra[id],
});
const context: ProviderContext = {
  profileId: "default",
  locale: "en",
  requestId: "smoke",
  secretRef: null,
  deadlineAt: new Date(Date.now() + 60000).toISOString(),
};
const content = Buffer.from("abcdefghijklmnopqrstuvwxyz");
const entry = {
  Path: "drama/Test Film 2026.mkv",
  Size: content.length,
  IsDir: false,
  ModTime: "v1",
};

async function setup(id: NetworkId) {
  const database = openStreamerDatabase({ filename: ":memory:" });
  const secretStore = new NonPersistentMemorySecretStore();
  const state = new SqliteIntegrationStateStore(database);
  const tickets = new InMemoryPlaybackTicketStore();
  const list = vi.fn<StorageClient["list"]>(async (_, location) =>
    parseFiles(location, [entry]),
  );
  const read = vi.fn<StorageClient["read"]>(
    async function* (_, location, file, offset, count) {
      expect(location.password).toBe("secret-value");
      expect(file.relative).toBe(entry.Path);
      yield content.subarray(offset, offset + count);
    },
  );
  let provider: MediaProvider;
  const create = () =>
    createApp({
      environment: "test",
      logger: false,
      database,
      secretStore,
      playbackTicketStore: tickets,
      integrationStateStore: state,
      bundledMediaServices: [
        (deps) => {
          const service = storageService(id, { list, read })(deps);
          provider = service.provider;
          return service;
        },
      ],
    });
  let app = create();
  const endpoint = "/api/v1/integrations/" + id;
  const items = async () =>
    (await app.inject({ url: "/api/v1/integrations" })).json().items;
  const get = async () =>
    (await app.inject({ url: "/api/v1/plugins" }))
      .json()
      .bundled.find((s: { id: string }) => s.id === id);
  const act = async (action: string) =>
    app.inject({
      method: "POST",
      url: "/api/v1/plugins/actions",
      payload: { id, action, version: (await get()).version },
    });
  return {
    database,
    secretStore,
    list,
    read,
    state,
    tickets,
    items,
    get,
    install: () => act("install-bundled"),
    uninstall: () => act("uninstall-bundled"),
    connect: (payload: object = config(id), headers = {}) =>
      app.inject({
        method: "POST",
        url: endpoint + "/connect",
        payload,
        headers,
      }),
    recheck: () =>
      app.inject({ method: "POST", url: endpoint + "/recheck", payload: {} }),
    disconnect: () => app.inject({ method: "DELETE", url: endpoint }),
    search: (profileId = "default") =>
      provider.searchText!(
        { query: "film", limit: 8, offset: 0 },
        { ...context, profileId },
      ),
    play: (candidateId: string) =>
      provider.createPlayback(
        {
          profileId: "default",
          titleId: "movie-1",
          variant: { providerId: id, candidateId, variantId: candidateId },
          startPositionSeconds: 0,
        },
        context,
      ),
    restart: async () => {
      await app.close();
      app = create();
    },
    close: async () => {
      await app.close();
      database.close();
    },
  };
}

it.each(NETWORK_STORAGE_IDS)(
  "installs %s only by request and preserves a working account on failed replacement",
  async (id) => {
    const f = await setup(id);
    try {
      expect(await f.get()).toMatchObject({
        installed: false,
        preinstalled: false,
        publisher: "official",
      });
      expect((await f.connect()).statusCode).toBe(404);
      expect((await f.install()).statusCode).toBe(200);
      expect(
        (await f.connect(config(id), { "x-streamer-mcp-token": "demo" }))
          .statusCode,
      ).not.toBe(200);
      expect(
        (await f.connect({ ...config(id), profileId: "unknown" })).statusCode,
      ).toBe(404);
      expect(f.list).not.toHaveBeenCalled();
      const response = await f.connect();
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toEqual({
        configured: true,
        fileCount: 1,
        checkedAt: expect.any(String),
      });
      expect(await f.items()).toContainEqual(
        expect.objectContaining({ id, configured: true, planned: false }),
      );
      expect((await f.search())[0]?.releaseName).toBe("Test Film 2026.mkv");
      expect(f.list).toHaveBeenCalledTimes(1);
      f.list.mockRejectedValueOnce(new Error("secret-value storage.lan"));
      const failure = await f.connect({
        ...config(id),
        password: "other-value",
      });
      expect(failure.statusCode).toBe(502);
      expect(failure.body).not.toMatch(/secret-value|storage.lan|other-value/);
      await f.restart();
      expect(await f.get()).toMatchObject({ installed: true, connected: true });
      expect((await f.recheck()).statusCode).toBe(200);
      expect(f.list.mock.calls.at(-1)?.[1].password).toBe("secret-value");
      const [film] = await f.search();
      expect(
        JSON.stringify([
          film,
          await f.get(),
          await f.items(),
          f.database.integrations.list(),
        ]),
      ).not.toMatch(
        /secret-value|storage\.lan|private-library|test-user|drama\//,
      );
      const grant = await f.play(film!.ref.candidateId);
      expect(grant.url).toMatch(/^\/api\/v1\/playback\/grants\//);
      const url = f.tickets.get(grant.grantId)!.directUrl;
      const head = await fetch(url, { method: "HEAD" });
      expect(head.headers.get("content-length")).toBe("26");
      expect((await fetch(url + "bad")).status).toBe(404);
      expect(
        (await fetch(url, { headers: { Range: "bytes=26-" } })).status,
      ).toBe(416);
      expect(f.read).not.toHaveBeenCalled();
      const range = await fetch(url, { headers: { Range: "bytes=4-9" } });
      expect(range.status).toBe(206);
      expect(range.headers.get("content-range")).toBe("bytes 4-9/26");
      expect(await range.text()).toBe("efghij");
      expect((await f.uninstall()).statusCode).toBe(200);
      expect(f.tickets.get(grant.grantId)).toBeNull();
      expect((await fetch(url)).status).toBe(404);
      expect(await f.search()).toEqual([]);
      await f.restart();
      expect((await f.get()).installed).toBe(false);
      expect((await f.install()).statusCode).toBe(200);
      expect((await f.get()).connected).toBe(false);
      expect((await f.recheck()).statusCode).toBe(400);
    } finally {
      await f.close();
    }
  },
);

it("rejects unsafe endpoints, traversal, missing consent, missing pins and malformed shares before connecting", () => {
  const base = config("ftp");
  for (const bad of [
    { host: "localhost" },
    { host: "127.0.0.1" },
    { host: "169.254.169.254" },
    { host: "::1" },
    { host: "ftp://host" },
    { host: "name@host" },
    { host: "::ffff:127.0.0.1" },
    { path: "/../x" },
    { path: "/a//b" },
    { path: "/a\\b" },
    { path: "/a\nb" },
    { port: 0 },
    { port: 65536 },
    { password: "bad\r\n" },
    { allowInsecure: false },
  ])
    expect(() => parseLocation("ftp", { ...base, ...bad })).toThrow(
      InvalidStorage,
    );
  expect(() => parseLocation("sftp", base)).toThrow(InvalidStorage);
  expect(() => parseLocation("nas", { ...base, share: "dir/sub" })).toThrow(
    InvalidStorage,
  );
  const safe = parseLocation("nas", {
    ...config("nas"),
    host: "192.168.10.2",
    domain: "WORKGROUP",
  });
  const files = parseFiles(safe, [
    entry,
    entry,
    ...[
      "../outside.mp4",
      "/outside.mkv",
      "sub\\evil.mkv",
      "notes.txt",
      "a/../film.mp4",
    ].map((Path) => ({ ...entry, Path })),
  ]);
  expect(files).toHaveLength(1);
  expect(files[0]!.id).toMatch(/^[a-f0-9]{64}$/);
  expect(files[0]!.id).not.toBe(
    parseFiles({ ...safe, path: "/other" }, [entry])[0]!.id,
  );
});

it("shares the storage index within one account and keeps other accounts separate", async () => {
  const f = await setup("nas");
  try {
    await f.install();
    f.database.profiles.create({ id: "second", name: "Second", locale: "en" });
    f.database.accounts.upsert({ id: "other" });
    f.database.profiles.create({
      accountId: "other",
      id: "other-profile",
      name: "Viewer",
      locale: "en",
    });
    expect((await f.connect()).statusCode).toBe(200);
    expect(await f.search("second")).toHaveLength(1);
    expect(await f.search("other-profile")).toEqual([]);
    expect(f.list).toHaveBeenCalledTimes(1);
    await f.restart();
    expect(await f.search("second")).toHaveLength(1);
    expect(await f.search("other-profile")).toEqual([]);
    expect(f.list).toHaveBeenCalledTimes(2);
    // A session cannot configure a different account through its profile route.
    await f.secretStore.set(
      accountSecretKey("other", "storage.nas"),
      "other-secret",
    );
    await f.state.set(
      {
        integrationId: "nas",
        configured: true,
        status: "connected",
        updatedAt: new Date().toISOString(),
      },
      "other-profile",
    );
    const keys = [f.database.accounts.getLocal().id, "other"].map((id) =>
      accountSecretKey(id, "storage.nas"),
    );
    for (const key of keys) expect(await f.secretStore.has(key)).toBe(true);
    const unrelated = accountSecretKey("other", "storage.ftp");
    await f.secretStore.set(unrelated, "preserved");
    expect((await f.uninstall()).statusCode).toBe(200);
    for (const key of keys) expect(await f.secretStore.has(key)).toBe(false);
    expect(await f.secretStore.get(unrelated)).toBe("preserved");
    for (const profile of ["default", "second", "other-profile"])
      expect(f.state.isConfigured("nas", profile)).toBe(false);
  } finally {
    await f.close();
  }
});

it("keeps playback working during a recheck and refuses concurrent account changes", async () => {
  const f = await setup("ftp");
  try {
    await f.install();
    await f.connect();
    const [film] = await f.search();
    const grant = await f.play(film!.ref.candidateId);
    let started!: () => void, finish!: () => void;
    const isStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const isFinished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    f.list.mockImplementationOnce(async (_, location) => {
      started();
      await isFinished;
      return parseFiles(location, [entry]);
    });
    const checking = f.recheck().then((result) => result.statusCode);
    await isStarted;
    try {
      expect((await f.disconnect()).statusCode).toBe(409);
      expect((await f.uninstall()).statusCode).toBe(409);
      const response = await fetch(f.tickets.get(grant.grantId)!.directUrl);
      expect(await response.text()).toBe(content.toString());
    } finally {
      finish();
    }
    expect(await checking).toBe(200);
  } finally {
    await f.close();
  }
});

it("blocks a reconnect while uninstall is clearing the vault", async () => {
  const f = await setup("ftp");
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  try {
    await f.install();
    await f.connect();
    const remove = f.secretStore.delete.bind(f.secretStore);
    vi.spyOn(f.secretStore, "delete").mockImplementationOnce(async (key) => {
      started.resolve();
      await resume.promise;
      await remove(key);
    });
    const removing = f.uninstall();
    await started.promise;
    try {
      expect((await f.connect()).statusCode).toBe(409);
      expect((await f.uninstall()).statusCode).toBe(409);
    } finally {
      resume.resolve();
    }
    expect((await removing).statusCode).toBe(200);
  } finally {
    await f.close();
  }
});

it("does not reuse the previous account's URL for identical files", async () => {
  const proxy = new NetworkPlaybackProxy();
  const [item] = parseFiles(parseLocation("nas", config("nas")), [entry]);
  const read = async function* () {
    yield content;
  };
  try {
    const first = await proxy.open(item!, read);
    expect(await proxy.open(item!, read)).toBe(first);
    const other = await proxy.open({ ...item! }, read);
    expect(other).not.toBe(first);
    expect((await fetch(first)).status).toBe(404);
    expect(await (await fetch(other)).text()).toBe(content.toString());
  } finally {
    proxy.close();
  }
});

it("handles partial requests and rejects multi-range reads", () => {
  expect(byteRange("bytes=-5", 10)).toEqual({ start: 5, end: 9 });
  expect(byteRange("bytes=3-20", 10)).toEqual({ start: 3, end: 9 });
  expect(byteRange("bytes=1-", 10)).toEqual({ start: 1, end: 9 });
  for (const header of [
    "bytes=0-1,4-6",
    "bytes=4-3",
    "bytes=-0",
    "bytes=-",
    "bytes=10-",
  ])
    expect(byteRange(header, 10)).toBeUndefined();
});

it("protects the last working connection on vault or state errors and distinguishes a missing runtime", async () => {
  const f = await setup("sftp");
  try {
    await f.install();
    f.list.mockRejectedValueOnce(new StorageUnavailable());
    expect((await f.connect()).json().error.code).toBe(
      "NETWORK_STORAGE_UNAVAILABLE",
    );
    expect((await f.connect()).statusCode).toBe(200);
    vi.spyOn(f.state, "delete").mockRejectedValueOnce(
      new Error("storage failed"),
    );
    const failed = await f.uninstall();
    expect(failed.statusCode).toBe(502);
    expect(failed.json().error.code).toBe("PLUGIN_DISCONNECT_FAILED");
    expect(await f.get()).toMatchObject({ installed: true, connected: true });
    expect((await f.recheck()).statusCode).toBe(200);
    vi.spyOn(f.state, "set").mockRejectedValueOnce(
      new Error("store unavailable"),
    );
    expect(
      (await f.connect({ ...config("sftp"), password: "replacement" }))
        .statusCode,
    ).toBe(502);
    expect((await f.recheck()).statusCode).toBe(200);
    expect(f.list.mock.calls.at(-1)?.[1].password).toBe("secret-value");
  } finally {
    await f.close();
  }
});
