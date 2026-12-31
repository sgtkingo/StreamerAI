import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { createApp } from "../src/app.js";
import { readRuntimeConfig } from "../src/runtime-config.js";
import { describe, it, expect, vi } from "vitest";
import { DesktopAgentHost } from "../src/integrations/desktop-agent-host.js";
import { LocalAgentHost } from "../src/integrations/local-agent-host.js";
import { cliExecutable, findCli } from "../src/integrations/cli-command.js";
import { ClientAgent } from "../../client/src/desktop-agent.js";

const headers = { host: "localhost:8443", "x-streamer-desktop": "cli" };
const models = [
  { id: "fast", label: "Fast", reasoningEfforts: ["low" as const] },
];
const channel = randomUUID();
const actor = { channel, provider: "codex" };
const api = "/api/v1/admin/desktop-agent/";
describe("Local CLI connector", () => {
  it("restricts the local bridge to the configured HTTPS port", async () => {
    const app = Fastify();
    new DesktopAgentHost().register(app, () => true, 9443);
    const connect = (host: string, origin: string) =>
      app.inject({
        url: api + "connect",
        method: "POST",
        headers: { ...headers, host, origin },
        payload: { ...actor, models },
      });
    try {
      expect(
        (await connect("localhost:8443", "https://localhost:8443")).statusCode,
      ).toBe(403);
      expect(
        (await connect("localhost:9443", "https://localhost:8443")).statusCode,
      ).toBe(403);
      expect(
        (await connect("localhost:9443", "https://localhost:9443")).statusCode,
      ).toBe(200);
    } finally {
      await app.close();
    }
  });
  it("uses the paired owner session on the installer's HTTPS origin and refuses a paired viewer", async () => {
    const directory = mkdtempSync(join(tmpdir(), "streamer-agent-owner-"));
    const origin = "https://localhost:8443";
    const app = createApp({
      environment: "test",
      logger: false,
      runtimeConfig: readRuntimeConfig({
        NODE_ENV: "test",
        STREAMERAI_ACCESS_MODE: "paired",
        STREAMERAI_WEB_ORIGIN: origin,
        STREAMERAI_DATA_DIR: directory,
      }),
    });
    const post = (url: string, payload: object, cookie = "") =>
      app.inject({
        method: "POST",
        url,
        headers: { ...headers, "x-forwarded-for": "::1", cookie },
        payload,
      });
    const cookie = (r: { headers: Record<string, unknown> }) =>
      String(r.headers["set-cookie"]).split(";")[0]!;
    try {
      const owner = cookie(await post("/api/v1/installation/setup", {}));
      const pin = { masterPin: "01234567" };
      await post("/api/v1/auth/local", pin, owner);
      const viewer = cookie(
        await post("/api/v1/installation/authorize", { ...pin, admin: false }),
      );
      const payload = { ...actor, models };
      expect((await post(api + "connect", payload, viewer)).statusCode).toBe(
        403,
      );
      const status = (
        await app.inject({
          url: "/api/v1/installation/status",
          headers: { ...headers, cookie: owner },
        })
      ).json();
      expect(status).toMatchObject({
        role: "owner",
        serverId: expect.any(String),
        clientId: expect.any(String),
      });
      const network = (cookie: string) =>
        app.inject({
          url: "/api/v1/admin/network",
          headers: { ...headers, cookie },
        });
      expect((await network(viewer)).statusCode).toBe(403);
      expect((await network(owner)).json()).toEqual({ managed: false });
      const connected = await post(api + "connect", payload, owner);
      expect(connected.statusCode, connected.body).toBe(200);
      expect((await post(api + "disconnect", actor, owner)).statusCode).toBe(
        200,
      );
    } finally {
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("only accepts local owner requests with model descriptions, never commands", async () => {
    const app = Fastify();
    const host = new DesktopAgentHost();
    host.register(app, (r) => r.headers.authorization === "owner");
    const payload = { ...actor, models };
    const post = (extra: Record<string, string>, data: object = payload) =>
      app.inject({
        method: "POST",
        url: api + "connect",
        headers: { ...headers, authorization: "owner", ...extra },
        payload: data,
      });
    for (const override of [
      { authorization: "viewer" },
      { host: "other:8443" },
      { "x-forwarded-for": "192.168.3.2" },
      { origin: "https://other.invalid" },
      { "x-streamer-desktop": "" },
    ]) {
      expect((await post(override)).statusCode).toBe(403);
    }
    expect((await post({}, { ...payload, command: "run" })).statusCode).toBe(
      400,
    );
    expect((await post({})).statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: api + "poll",
          headers: { ...headers, authorization: "owner" },
          payload: { ...actor, channel: randomUUID() },
        })
      ).statusCode,
    ).toBe(409);
    await app.close();
  });
  it.each(["codex", "claude"] as const)(
    "relays structured %s turns, rejects unknown models and releases sessions",
    async (provider) => {
      const app = Fastify();
      const server = new DesktopAgentHost();
      server.register(app, () => true);
      const local = new LocalAgentHost();
      const sendMessage = vi.fn().mockResolvedValue('{"ready":true}');
      vi.spyOn(local, "listModels").mockResolvedValue({
        provider,
        models,
        status: "available",
        source: "local",
        recommendedModel: "fast",
        message: "ok",
      });
      vi.spyOn(local, "startSession").mockResolvedValue({
        sendMessage,
      } as never);
      const end = vi.spyOn(local, "endSession");
      const client = new ClientAgent(
        provider,
        local,
        async (action, payload) => {
          const res = await app.inject({
            method: "POST",
            url: api + action,
            headers,
            payload,
          });
          expect(res.statusCode).toBe(200);
          return res.json();
        },
      );
      try {
        expect(await client.start(() => {})).toBe(true);
        expect((await server.status(provider)).available).toBe(true);
        expect(server.cachedRecommendedModel(provider)).toBe("fast");
        const session = await server.startSession(
          provider,
          "server-key",
          "not-a-local-thread",
        );
        const options = { model: "fast", reasoningEffort: "low" as const };
        expect(await session.sendMessage("test", {}, undefined, options)).toBe(
          '{"ready":true}',
        );
        expect(local.startSession).toHaveBeenCalledWith(provider, session.id);
        expect(sendMessage).toHaveBeenCalledWith(
          "test",
          {},
          expect.any(AbortSignal),
          options,
        );
        await expect(
          session.sendMessage("reject", {}, undefined, { model: "--other" }),
        ).rejects.toThrow("did not complete");
        expect(sendMessage).toHaveBeenCalledOnce();
        await server.endSession("server-key");
        await vi.waitFor(() => expect(end).toHaveBeenCalledWith(session.id));
      } finally {
        await client.close();
        await app.close();
      }
    },
  );
  it("cancels work on disconnect and forgets the desktop model list", async () => {
    const host = new DesktopAgentHost();
    const app = Fastify();
    host.register(app, () => true);
    await app.inject({
      method: "POST",
      url: api + "connect",
      headers,
      payload: { ...actor, models },
    });
    const session = await host.startSession("codex", "key");
    const rejected = expect(session.sendMessage("test", {})).rejects.toThrow(
      "did not complete",
    );
    await app.inject({
      method: "POST",
      url: api + "disconnect",
      headers,
      payload: actor,
    });
    await rejected;
    expect(host.cachedRecommendedModel("codex")).toBeNull();
    await host.endSession("key");
    await app.close();
  });
  it("finds desktop and PATH binaries with spaces and rejects arbitrary programs", () => {
    const root = mkdtempSync(join(tmpdir(), "streamer cli "));
    try {
      const folder = join(root, ".local", "bin");
      mkdirSync(folder, { recursive: true });
      const file = join(
        folder,
        process.platform === "win32" ? "codex.exe" : "codex",
      );
      writeFileSync(file, "", { mode: 0o700 });
      expect(findCli("codex", { HOME: root, PATH: "" })).toBe(file);
      expect(findCli("codex", { PATH: folder })).toBe(file);
      expect(cliExecutable("claude", file)).toBeUndefined();
      expect(cliExecutable("codex", "codex")).toBeUndefined();
      expect(cliExecutable("codex", file + " --other")).toBeUndefined();
      expect(cliExecutable("codex", "\\\\remote\\codex.exe")).toBeUndefined();
      if (process.platform === "win32") {
        const extension = join(
          root,
          ".vscode",
          "extensions",
          "openai.chatgpt-1.11",
          "bin",
          "windows-" + (process.arch === "arm64" ? "aarch64" : "x86_64"),
        );
        mkdirSync(extension, { recursive: true });
        const bundled = join(extension, "codex.exe");
        writeFileSync(bundled, "");
        rmSync(file);
        expect(findCli("codex", { USERPROFILE: root, PATH: "" })).toBe(bundled);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
