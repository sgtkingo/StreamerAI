import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "./client";

afterEach(() => vi.unstubAllGlobals());

it("sends subtitle credentials to their own setup routes and strips extra response fields", async () => {
  const fetcher = vi.fn(async (url: string) =>
    Response.json({
      integrationId: url.split("/")[4],
      ok: true,
      status: "connected",
      messageCode: "CONNECTED",
      token: "secret",
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  const open = await apiClient.connectOpenSubtitles("consumer-key", "alex");
  const ws = await apiClient.connectWebshareSubtitles(
    "viewer",
    "example",
    "alex",
  );
  expect(open).not.toHaveProperty("token");
  expect(ws).not.toHaveProperty("token");
  for (const [id, credentials] of [
    ["opensubtitles", { token: "consumer-key" }],
    ["webshare-subtitles", { username: "viewer", password: "example" }],
  ] as const) {
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/integrations/" + id + "/connect",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        credentials: "same-origin",
        body: JSON.stringify({ ...credentials, profileId: "alex" }),
      }),
    );
  }
});

const storage = {
  host: "storage.lan",
  port: 2121,
  username: "viewer",
  password: "example value",
  path: "/media",
};
const checked = {
  configured: true,
  fileCount: 3,
  checkedAt: "2026-01-01T10:00:00.000Z",
};

it.each([
  ["ftp", { allowInsecure: true }],
  ["ftps", {}],
  ["sftp", { hostKey: "ssh-ed25519 example" }],
  ["nas", { share: "Videos", domain: "media" }],
] as const)(
  "sends only %s settings to the server and returns a public storage status",
  async (id, fields) => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(Response.json({ ...storage, ...checked }));
    vi.stubGlobal("fetch", fetcher);
    const result = await apiClient.connectNetworkStorage(
      id,
      {
        ...storage,
        share: "Videos",
        domain: "media",
        hostKey: "ssh-ed25519 example",
        allowInsecure: true,
      },
      "alex",
    );
    expect(result).toEqual(checked);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/integrations/" + id + "/connect",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        body: JSON.stringify({ profileId: "alex", ...storage, ...fields }),
      }),
    );
  },
);

it("rechecks and disconnects network storage without resending the connection settings", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(checked))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  expect(await apiClient.recheckNetworkStorage("nas", "my profile")).toEqual(
    checked,
  );
  expect(fetcher).toHaveBeenCalledWith(
    "/api/v1/integrations/nas/recheck",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ profileId: "my profile" }),
    }),
  );
  await apiClient.disconnectIntegration("nas", "my profile");
  expect(fetcher).toHaveBeenLastCalledWith(
    "/api/v1/integrations/nas?profileId=my%20profile",
    expect.objectContaining({ method: "DELETE" }),
  );
  expect(fetcher.mock.calls[1]?.[1]).not.toHaveProperty("body");
});

it.each([
  ["NETWORK_STORAGE_BUSY", "in progress"],
  ["NETWORK_STORAGE_FAILED", "could not read"],
  ["NETWORK_STORAGE_INVALID", "storage address"],
  ["NETWORK_STORAGE_UNAVAILABLE", "rclone"],
])("uses a safe explanation for %s", async (code, message) => {
  vi.stubGlobal("fetch", async () =>
    Response.json(
      { error: { code, message: storage.password } },
      { status: 400 },
    ),
  );
  await expect(
    apiClient.connectNetworkStorage("ftps", storage),
  ).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
});

it("rejects malformed or private storage status data", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ ...checked, checkedAt: storage.host }),
  );
  await expect(apiClient.recheckNetworkStorage("ftp")).rejects.toThrow(
    "invalid storage status",
  );
});

it.each(["connect_tmdb", "connect_metadata"])(
  "recognizes %s on a completed setup with no TMDB record",
  async (step) => {
    vi.stubGlobal("fetch", async () =>
      Response.json({
        complete: true,
        integrations: {},
        requiredSteps: [step],
        capabilities: { playback: true },
      }),
    );
    expect(await apiClient.getSetupStatus()).toMatchObject({
      tmdb: "not-configured",
      playback: true,
    });
  },
);

it("identifies the Fast Search provider and preserves legacy requests", async () => {
  const fetcher = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", fetcher);
  await apiClient.startDirectDownload!("a", "film", "dir", false, "example");
  expect(fetcher).toHaveBeenLastCalledWith(
    "/api/v1/profiles/a/offline-downloads/direct",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        candidateId: "film",
        rootId: "dir",
        replaceExisting: false,
        providerId: "example",
      }),
    }),
  );
  await apiClient.startDirectDownload!("a", "film", "dir");
  expect(fetcher).toHaveBeenLastCalledWith(
    "/api/v1/profiles/a/offline-downloads/direct",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ candidateId: "film", rootId: "dir" }),
    }),
  );
});

it("reads the local plugin catalog and only submits the selected release identity", async () => {
  const catalog = { repositories: [], available: [], installed: [] };
  const fetcher = vi.fn(async () => Response.json(catalog));
  vi.stubGlobal("fetch", fetcher);
  expect(await apiClient.getPlugins!()).toEqual(catalog);
  expect(fetcher).toHaveBeenCalledWith(
    "/api/v1/plugins",
    expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
  );
  const action = {
    action: "install",
    repo: "official",
    id: "sample",
    version: "1.0.0",
    sha256: "a".repeat(64),
  } as const;
  expect(await apiClient.managePlugin!(action)).toEqual(catalog);
  expect(fetcher).toHaveBeenLastCalledWith(
    "/api/v1/plugins/actions",
    expect.objectContaining({ method: "POST", body: JSON.stringify(action) }),
  );
});

it("redacts upstream messages from marketplace failures", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json(
      {
        error: {
          code: "PLUGIN_VERIFICATION_FAILED",
          message: "private details",
        },
      },
      { status: 400 },
    ),
  );
  await expect(
    apiClient.managePlugin!({ action: "refresh" }),
  ).rejects.toMatchObject({
    message:
      "StreamerAI could not verify this download. Check the repository and signing key.",
  });
});

it("rechecks browser pairing when its installation authorization expires", async () => {
  const expired = vi.fn();
  window.addEventListener("streamer:auth-required", expired);
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: "INSTALLATION_ACCESS_REQUIRED" } }),
        { status: 401 },
      ),
    );
  vi.stubGlobal("fetch", fetcher);
  try {
    await expect(apiClient.getProfiles()).rejects.toMatchObject({
      code: "INSTALLATION_ACCESS_REQUIRED",
      message: expect.stringContaining("Connect this browser"),
    });
    expect(expired).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/profiles",
      expect.objectContaining({
        credentials: "same-origin",
        cache: "no-store",
      }),
    );
  } finally {
    window.removeEventListener("streamer:auth-required", expired);
  }
});

it("requests data in the current UI language and keeps raw errors private", async () => {
  const prior = document.documentElement.lang;
  const fetcher = vi.fn().mockResolvedValue(
    Response.json(
      {
        error: {
          code: "NETWORK_STORAGE_BUSY",
          message: "provider credentials",
        },
      },
      { status: 409 },
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  try {
    document.documentElement.lang = "cs";
    await expect(apiClient.getIntegrations("alex")).rejects.toMatchObject({
      code: "NETWORK_STORAGE_BUSY",
      message:
        "Probíhá kontrola úložiště. Počkejte na její dokončení a zkuste to znovu.",
    });
    expect(
      new Headers(fetcher.mock.calls[0]![1].headers).get("Accept-Language"),
    ).toBe("cs");
  } finally {
    document.documentElement.lang = prior;
  }
});
