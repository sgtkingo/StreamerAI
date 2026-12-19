import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "./client";

afterEach(() => vi.unstubAllGlobals());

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
