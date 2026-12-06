import Fastify from "fastify";
import { openStreamerDatabase } from "@streamer-ai/database";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { registerBugReports } from "../src/routes/bug-reports.js";
import { EncryptedFileSecretStore } from "../src/stores/secret-store.js";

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
    github.mockRejectedValueOnce(Error("offline"));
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
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app.close();
    db.close();
    await rm(dir, { recursive: true });
  }
});
