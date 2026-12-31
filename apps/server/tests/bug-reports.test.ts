import Fastify from "fastify";
import { openStreamerDatabase } from "@streamer-ai/database";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { registerBugReports } from "../src/routes/bug-reports.js";
import {
  NonPersistentMemorySecretStore,
  EncryptedFileSecretStore,
} from "../src/stores/secret-store.js";

it("keeps reports locally, gates moderation and publishes or closes the linked issue", async () => {
  const app = Fastify();
  const db = openStreamerDatabase({ filename: ":memory:" });
  const dir = await mkdtemp(join(tmpdir(), "streamer-report-test-"));
  const files = { filename: join(dir, "vault"), keyFilename: join(dir, "key") };
  await writeFile(files.keyFilename, randomBytes(32).toString("base64"));
  const secrets = new EncryptedFileSecretStore(files);
  vi.stubEnv("STREAMERAI_GITHUB_REPO", "demo/reports");
  vi.stubEnv("STREAMERAI_ISSUES_PAT", "test-token");
  const github = vi
    .fn()
    .mockImplementation(async () => Response.json({ number: 7 }));
  vi.stubGlobal("fetch", github);
  const headers = { owner: "yes" };
  registerBugReports(
    app,
    db,
    secrets,
    (r) => r.headers.owner === "yes",
    () => [{ time: "2026-12-01", code: "PLAYBACK_MANIFEST_FAILED", level: 50 }],
  );
  try {
    const id = randomUUID();
    const payload = {
      id,
      description: "Playback stopped",
      screenshot: "data:image/png;base64,iVBORw0KGgo=",
    };
    const send = () =>
      app.inject({ method: "POST", url: "/api/v1/bug-reports", payload });
    const manage = (action: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/admin/reports/" + id + "/" + action,
        headers,
      });
    const defaults = await app.inject({
      url: "/api/v1/admin/reports",
      headers,
    });
    expect(defaults.json().mode).toBe("automatic");
    expect((await send()).json().published).toBe(true);
    expect(github).toHaveBeenCalledOnce();
    await app.inject({
      method: "PUT",
      url: "/api/v1/admin/reports/mode",
      headers,
      payload: { mode: "review" },
    });
    await manage("delete");
    github.mockClear();
    expect((await send()).statusCode).toBe(201);
    expect(await readFile(files.filename, "utf8")).not.toContain("test-token");
    expect(
      await new EncryptedFileSecretStore(files).get("support.github.pat"),
    ).toContain("test-token");
    expect((await send()).statusCode).toBe(200);
    expect(github).not.toHaveBeenCalled();
    expect((await app.inject("/api/v1/admin/reports")).statusCode).toBe(403);
    expect((await manage("approve")).statusCode).toBe(200);
    expect(github.mock.calls[0]?.[1].body).toContain(
      "PLAYBACK_MANIFEST_FAILED",
    );
    expect((await manage("solve")).statusCode).toBe(200);
    expect(github.mock.calls[1]?.[1].method).toBe("PATCH");
    expect((await manage("delete")).statusCode).toBe(200);
    expect(
      (
        await app.inject({
          url: "/api/v1/admin/reports/" + id + "/image",
          headers,
        })
      ).statusCode,
    ).toBe(404);
    await app.inject({
      method: "PUT",
      url: "/api/v1/admin/reports/mode",
      headers,
      payload: { mode: "automatic" },
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    github.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect((await send()).statusCode).toBe(201);
    const list = (
      await app.inject({ url: "/api/v1/admin/reports", headers })
    ).json();
    expect(list.reports[0]).toMatchObject({
      id,
      issue: null,
      solved: false,
      screenshot: true,
    });
    expect(JSON.stringify(list)).not.toContain("test-token");
    expect(list.reports[0].publishError).toContain("503");
    github.mockResolvedValueOnce(Response.json([]));
    await vi.advanceTimersByTimeAsync(90_000);
    await vi.waitFor(async () => {
      const updated = (
        await app.inject({ url: "/api/v1/admin/reports", headers })
      ).json();
      expect(updated.reports[0].issue).toBe(7);
      expect(updated.reports[0].publishError).toBeUndefined();
    });
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app.close();
    db.close();
    await rm(dir, { recursive: true });
  }
});

it("keeps the image on the server and sends only the report through the official relay", async () => {
  const app = Fastify();
  const db = openStreamerDatabase({ filename: ":memory:" });
  const relay = vi
    .fn()
    .mockImplementation(async () => Response.json({ number: 42 }));
  vi.stubGlobal("fetch", relay);
  let cloudToken: string | null = null;
  registerBugReports(
    app,
    db,
    new NonPersistentMemorySecretStore(),
    () => true,
    () => [],
    async () => cloudToken,
  );
  try {
    const status = () => app.inject("/api/v1/bug-reports");
    const local = await status();
    expect(local.headers["cache-control"]).toBe("no-store");
    expect(local.json()).toEqual({
      destination: "cloud-sign-in",
      canConnectCloud: true,
    });
    cloudToken = "device-token";
    expect((await status()).json()).toEqual({
      destination: "cloud",
      canConnectCloud: false,
    });
    expect(relay).not.toHaveBeenCalled();
    const payload = {
      id: randomUUID(),
      description: "Playback stopped",
      screenshot: "data:image/png;base64,iVBORw0KGgo=",
    };
    const result = await app.inject({
      method: "POST",
      url: "/api/v1/bug-reports",
      payload,
    });
    expect(result.json()).toMatchObject({ published: true });
    expect(relay.mock.calls[0]![1].body).not.toContain("base64");
    const list = (await app.inject("/api/v1/admin/reports")).json();
    expect(list.reports[0]).toMatchObject({
      issue: 42,
      repo: "sgtkingo/StreamerAI",
      screenshot: true,
    });
    expect(JSON.stringify(list)).not.toContain("device-token");
  } finally {
    vi.unstubAllGlobals();
    await app.close();
    db.close();
  }
});

it("resumes a cloud rate-limit delay after restart and recovers from a transient 500", async () => {
  const db = openStreamerDatabase({ filename: ":memory:" });
  const start = () => {
    const app = Fastify();
    registerBugReports(
      app,
      db,
      new NonPersistentMemorySecretStore(),
      () => true,
      () => [],
      async () => "device",
    );
    return app;
  };
  const relay = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "retry-after": "3600" } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ number: 55 }));
  vi.stubGlobal("fetch", relay);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  let app = start();
  try {
    const id = randomUUID();
    const get = async () =>
      (await app.inject("/api/v1/admin/reports")).json().reports[0];
    await app.inject({
      method: "POST",
      url: "/api/v1/bug-reports",
      payload: { id, description: "Playback stopped" },
    });
    expect(await get()).toMatchObject({
      retry: { at: Date.now() + 3_600_000, attempt: 1 },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    await app.close();
    app = start();
    await app.ready();
    await vi.advanceTimersByTimeAsync(3_539_999);
    expect(relay).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect((await get()).publishError).toContain("500");
    await vi.advanceTimersByTimeAsync(360_000);
    expect((await get()).issue).toBe(55);
    expect((await get()).retry).toBeUndefined();
    expect(relay).toHaveBeenCalledTimes(3);
  } finally {
    await app.close();
    db.close();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
