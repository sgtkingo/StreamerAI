import { afterEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  openStreamerDatabase,
  type StreamerDatabase,
} from "@streamer-ai/database";
import { LocalAccessService } from "../src/services/local-access.js";
import { householdIdKey } from "../src/services/household-state.js";
import { lanVisibilityKey } from "../src/services/server-discovery.js";

const health = vi.hoisted(() => vi.fn());
const registration = vi.hoisted(() => vi.fn());
vi.mock("../src/services/warp-health.js", () => ({ checkWarpHealth: health }));
vi.mock("@streamer-ai/discovery", async (original) => ({
  ...(await original<typeof import("@streamer-ai/discovery")>()),
  registeredWarpTeam: registration,
}));

const qrUrls = vi.hoisted(() => [] as string[]);
vi.mock("qrcode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("qrcode")>();
  return {
    ...actual,
    toDataURL: (
      value: string,
      options: import("qrcode").QRCodeToDataURLOptions,
    ) => {
      qrUrls.push(value);
      return actual.toDataURL(value, options);
    },
  };
});

const fixtures: {
  app: FastifyInstance;
  db: StreamerDatabase;
  directory: string;
}[] = [];
afterEach(async () => {
  qrUrls.length = 0;
  for (const { app, db, directory } of fixtures.splice(0)) {
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
const cookie = (response: { headers: Record<string, unknown> }) =>
  String(response.headers["set-cookie"]).split(";", 1)[0]!;
function fixture(
  advertiseUrl?: string,
  origin = "http://localhost",
  cloud?: ConstructorParameters<typeof LocalAccessService>[1]["cloud"],
  legacyOrigin?: string,
) {
  let time = Date.now();
  const directory = mkdtempSync(join(tmpdir(), "streamerai-access-test-"));
  const db = openStreamerDatabase({ filename: ":memory:" });
  const app = Fastify();
  if (legacyOrigin)
    db.settings.set("server.cloudflareTunnel", {
      origin: legacyOrigin,
      teamDomain: "old.cloudflareaccess.com",
      audience: "a".repeat(64),
    });
  const access = new LocalAccessService(db, {
    enabled: true,
    dataDirectory: directory,
    origin,
    advertiseUrl,
    cloud,
    verifyMasterPin: async (pin) => pin === "01234567",
    householdStatus: async () => ({
      householdReady: true,
      householdName: "Test home",
      masterPinEnabled: true,
      cloudConfigured: false,
    }),
    now: () => new Date(time),
  });
  access.register(app);
  app.get("/api/v1/private", async () => ({ secret: "household" }));
  fixtures.push({ app, db, directory });
  return {
    app,
    access,
    db,
    advance: (ms: number) => {
      time += ms;
    },
  };
}
describe("installation access", () => {
  const privateAddress = "https://private.example.com:8445";
  const tunnelRoute = "/api/v1/installation/cloudflare-tunnel";
  async function ownerHeaders(app: FastifyInstance) {
    return {
      host: "localhost",
      cookie: cookie(
        await app.inject({
          headers: { host: "localhost" },
          method: "POST",
          url: "/api/v1/installation/authorize",
          payload: { masterPin: "01234567", admin: true },
        }),
      ),
    };
  }
  it("limits diagnostics to owners, caches checks and keeps suggested teams out of links until saved", async () => {
    const { app, db, advance } = fixture(privateAddress, "https://localhost");
    db.settings.set("server.warpInvites", true);
    const url = tunnelRoute + "/health";
    const viewer = await app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      headers: { host: "localhost" },
      payload: { masterPin: "01234567", admin: false },
    });
    expect(
      (await app.inject({ url, headers: { host: "localhost" } })).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          url,
          headers: { host: "localhost", cookie: cookie(viewer) },
        })
      ).statusCode,
    ).toBe(403);
    expect(health).not.toHaveBeenCalled();
    expect(registration).not.toHaveBeenCalled();
    health.mockResolvedValue({
      connectors: 2,
      ready: 2,
      gatewayVerified: true,
    });
    registration.mockResolvedValue("server-team");
    const headers = await ownerHeaders(app);
    const check = () => app.inject({ url, headers });
    const result = await check();
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.json()).toEqual({
      connectors: 2,
      ready: 2,
      gatewayVerified: true,
      suggestedTeam: "server-team",
    });
    await check();
    expect(health).toHaveBeenCalledExactlyOnceWith(
      privateAddress,
      db.settings.get("server.instanceId"),
    );
    expect(registration).toHaveBeenCalledOnce();
    expect(db.settings.get("server.warpTeam")).toBeNull();
    expect(
      (await app.inject({ url: tunnelRoute, headers })).json()
        .advertisedConnectionLink,
    ).not.toContain("warpTeam");
    advance(30000);
    await check();
    expect(health).toHaveBeenCalledTimes(2);
    await app.inject({
      method: "PUT",
      url: tunnelRoute + "/warp",
      headers,
      payload: { requiresWarp: true, warpTeam: "confirmed" },
    });
    expect((await check()).json()).not.toHaveProperty("suggestedTeam");
    expect(registration).toHaveBeenCalledTimes(2);
  });
  it("allows only the owner to change LAN visibility and preserves direct identity checks", async () => {
    const { app, db } = fixture();
    const url = "/api/v1/installation/connection";
    const update = {
      method: "PUT",
      url,
      payload: { lanVisible: false },
    } as const;
    expect(
      (await app.inject({ ...update, headers: { host: "localhost" } }))
        .statusCode,
    ).toBe(401);
    const viewer = await app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      headers: { host: "localhost" },
      payload: { masterPin: "01234567", admin: false },
    });
    expect(
      (
        await app.inject({
          ...update,
          headers: { host: "localhost", cookie: cookie(viewer) },
        })
      ).statusCode,
    ).toBe(403);
    const headers = await ownerHeaders(app);
    expect((await app.inject({ url, headers })).json().lanVisible).toBe(true);
    expect((await app.inject({ ...update, headers })).json().lanVisible).toBe(
      false,
    );
    expect(db.settings.get(lanVisibilityKey)).toBe(false);
    expect(
      (
        await app.inject({
          url: "/api/v1/installation/discovery",
          headers: { host: "localhost" },
        })
      ).statusCode,
    ).toBe(200);
  });

  it("publishes an invitation and grants only one viewer at the invited HTTPS origin", async () => {
    const transport = vi.fn(async () =>
      Response.json({
        code: "012345",
        expiresAt: Date.now() + 300_000,
      }),
    );
    const { app, db, advance } = fixture(privateAddress, "https://localhost", {
      url: "https://cloud.example.test",
      getCredential: async () => ({ token: "secret" }),
      fetch: transport,
    });
    const account = db.accounts.getLocal();
    db.accounts.linkCloudUser(account.id, { cloudUserId: "cloud-account" });
    const householdId = randomUUID();
    db.settings.set(householdIdKey(account.id), householdId);
    const serverId = db.settings.get<string>("server.instanceId");
    const url = "/api/v1/installation/connection/invite";
    const headers = await ownerHeaders(app);
    const publish = () =>
      app.inject({ method: "POST", url, headers, payload: {} });
    const invitation = await publish();
    expect(invitation.statusCode).toBe(200);
    expect(invitation.json()).toMatchObject({
      code: "012345",
      expiresInMs: 300_000,
    });
    expect(transport).toHaveBeenCalledWith(
      new URL("https://cloud.example.test/v1/connection-invites"),
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining(householdId),
      }),
    );
    const qr = new URL(qrUrls.at(-1)!);
    const redeem = (host: string, key: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/installation/connection/redeem",
        headers: { host },
        payload: { key, serverId },
      });
    const host = new URL(privateAddress).host;
    expect(qr.origin + qr.pathname).toBe("https://cloud.example.test/connect");
    expect((await redeem("localhost", qr.hash.slice(1))).statusCode).toBe(403);
    const joined = await redeem(host, qr.hash.slice(1));
    expect(joined.statusCode).toBe(200);
    expect(joined.headers["set-cookie"]).toContain("HttpOnly");
    expect(joined.headers["set-cookie"]).toContain("Secure");
    const status = await app.inject({
      url: "/api/v1/installation/status",
      headers: { host, cookie: cookie(joined) },
    });
    expect(status.json()).toMatchObject({ role: "viewer", paired: true });
    expect((await redeem(host, qr.hash.slice(1))).statusCode).toBe(403);
    const next = await publish();
    expect(next.json().id).not.toBe(invitation.json().id);
    const nextKey = new URL(qrUrls.at(-1)!).hash.slice(1);
    expect(nextKey).not.toBe(qr.hash.slice(1));
    const change = (method: "POST" | "DELETE", inviteId: string) =>
      app.inject({ method, url, headers, payload: { inviteId } });
    expect((await change("POST", invitation.json().id)).statusCode).toBe(409);
    await change("DELETE", invitation.json().id);
    expect((await publish()).json().id).toBe(next.json().id);
    transport.mockRejectedValueOnce(new Error("Cloud offline"));
    expect((await change("DELETE", next.json().id)).statusCode).toBe(503);
    expect((await redeem(host, nextKey)).statusCode).toBe(403);
    expect((await change("DELETE", next.json().id)).statusCode).toBe(200);
    expect(transport).toHaveBeenLastCalledWith(
      expect.any(URL),
      expect.objectContaining({ method: "DELETE" }),
    );
    expect((await change("POST", next.json().id)).statusCode).toBe(409);
    await publish();
    const lastKey = new URL(qrUrls.at(-1)!).hash.slice(1);
    advance(300_000);
    expect((await redeem(host, lastKey)).statusCode).toBe(403);
  });
  async function warpFixture() {
    const transport = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      Response.json({ code: "012345", expiresAt: Date.now() + 300000 }),
    );
    const { app, db } = fixture(privateAddress, "https://localhost", {
      url: "https://cloud.example.test",
      getCredential: async () => ({ token: "secret" }),
      fetch: transport,
    });
    const account = db.accounts.getLocal();
    db.accounts.linkCloudUser(account.id, { cloudUserId: "cloud-account" });
    db.settings.set(householdIdKey(account.id), randomUUID());
    const headers = await ownerHeaders(app);
    const route = "/api/v1/installation/connection";
    const publish = () =>
      app.inject({
        method: "POST",
        url: route + "/invite",
        headers,
        payload: {},
      });
    const toggle = (requiresWarp: boolean, warpTeam?: unknown) =>
      app.inject({
        method: "PUT",
        url: tunnelRoute + "/warp",
        headers,
        payload: { requiresWarp, warpTeam },
      });
    return { app, db, route, headers, publish, toggle, transport };
  }
  it("cancels the existing invitation when switching the WARP requirement", async () => {
    const { app, route, headers, publish, toggle, transport } =
      await warpFixture();
    expect((await publish()).statusCode).toBe(200);
    expect(JSON.parse(String(transport.mock.calls[0]![1]?.body)).origin).toBe(
      privateAddress,
    );
    const enabled = await toggle(true);
    expect(enabled.statusCode).toBe(200);
    expect(
      new URL(enabled.json().advertisedConnectionLink).searchParams.get("warp"),
    ).toBe("1");
    expect(transport.mock.calls[1]![1]?.method).toBe("DELETE");
    expect((await app.inject({ url: route, headers })).json()).toMatchObject({
      requiresWarp: true,
      invitationOrigin: privateAddress,
      inviteId: null,
    });
    expect((await publish()).statusCode).toBe(200);
    expect(JSON.parse(String(transport.mock.calls[2]![1]?.body))).toMatchObject(
      { origin: privateAddress, requiresWarp: true },
    );
    expect((await toggle(false)).statusCode).toBe(200);
    expect((await app.inject({ url: route, headers })).json()).toMatchObject({
      requiresWarp: false,
      invitationOrigin: privateAddress,
      inviteId: null,
    });
  });
  it("only replaces invitations for valid WARP team changes", async () => {
    const { app, db, route, headers, publish, toggle, transport } =
      await warpFixture();
    expect((await toggle(true, "first")).statusCode).toBe(200);
    expect((await publish()).statusCode).toBe(200);
    const oldKey = new URL(qrUrls.at(-1)!).hash.slice(1);
    transport.mockClear();
    for (const team of [
      "",
      "Bad",
      "home.example",
      "-home",
      "home-",
      "a".repeat(64),
      ["home"],
    ])
      expect((await toggle(true, team)).statusCode).toBe(400);
    expect((await toggle(false, "home")).statusCode).toBe(400);
    expect(transport).not.toHaveBeenCalled();
    const updated = (await toggle(true, "home-42")).json();
    expect(updated.warpTeam).toBe("home-42");
    expect(
      new URL(updated.advertisedConnectionLink).searchParams.get("warpTeam"),
    ).toBe("home-42");
    expect(transport.mock.lastCall?.[1]?.method).toBe("DELETE");
    expect((await app.inject({ url: route, headers })).json()).toMatchObject({
      warpTeam: "home-42",
      inviteId: null,
    });
    const rejected = await app.inject({
      method: "POST",
      url: route + "/redeem",
      headers: { host: new URL(privateAddress).host },
      payload: { key: oldKey, serverId: db.settings.get("server.instanceId") },
    });
    expect(rejected.statusCode).toBe(403);
    expect((await publish()).statusCode).toBe(200);
    expect(
      JSON.parse(String(transport.mock.lastCall?.[1]?.body)),
    ).toMatchObject({ requiresWarp: true, warpTeam: "home-42" });
    transport.mockClear();
    expect((await toggle(true)).json().warpTeam).toBe("home-42");
    expect(transport).not.toHaveBeenCalled();
    expect((await toggle(true, null)).json()).not.toHaveProperty("warpTeam");
    expect(transport.mock.lastCall?.[1]?.method).toBe("DELETE");
    expect((await toggle(true, "home")).statusCode).toBe(200);
    const disabled = (await toggle(false)).json();
    expect(disabled).not.toHaveProperty("warpTeam");
    expect(
      new URL(disabled.advertisedConnectionLink).searchParams.has("warpTeam"),
    ).toBe(false);
    expect((await toggle(true)).json()).not.toHaveProperty("warpTeam");
  });
  it("requires a local owner and an advertised private HTTPS address for WARP", async () => {
    const { app } = fixture(undefined, "https://localhost");
    const url = tunnelRoute + "/warp";
    const payload = { requiresWarp: true };
    expect(
      (
        await app.inject({
          method: "PUT",
          url,
          headers: { host: "localhost" },
          payload,
        })
      ).statusCode,
    ).toBe(401);
    const headers = await ownerHeaders(app);
    expect(
      (await app.inject({ method: "PUT", url, headers, payload })).statusCode,
    ).toBe(409);
  });
  it("shares the advertised HTTPS origin and server identity with the owner", async () => {
    const { app } = fixture(privateAddress, "https://localhost");
    expect(
      (await app.inject({ url: tunnelRoute, headers: { host: "localhost" } }))
        .statusCode,
    ).toBe(401);
    const result = await app.inject({
      url: tunnelRoute,
      headers: await ownerHeaders(app),
    });
    expect(result.statusCode).toBe(200);
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.json()).toMatchObject({
      advertisedOrigin: privateAddress,
      requiresWarp: false,
    });
    const link = new URL(result.json().advertisedConnectionLink);
    const discovery = await app.inject({
      url: "/api/v1/installation/discovery",
      headers: { host: new URL(privateAddress).host },
    });
    expect(discovery.json().url).toBe(privateAddress);
    expect(link.protocol).toBe("streamerai:");
    expect(link.host).toBe("connect");
    expect(link.searchParams.get("url")).toBe(privateAddress);
    expect(link.searchParams.get("serverId")).toBe(discovery.json().serverId);
  });
  it.each([
    [undefined, "https://localhost"],
    ["https://localhost:8443", "https://localhost"],
    ["https://127.0.0.1:8443", "https://localhost"],
    ["http://10.20.30.40:8080", "https://localhost"],
    [privateAddress, "http://localhost"],
  ])(
    "omits private invitations for %s with web origin %s",
    async (address, origin) => {
      const { app } = fixture(address, origin);
      const result = await app.inject({
        url: tunnelRoute,
        headers: await ownerHeaders(app),
      });
      expect(result.json()).toMatchObject({
        advertisedOrigin: null,
        advertisedConnectionLink: null,
      });
    },
  );
  it("ignores an old Access registration and rejects the retired hostname and management routes", async () => {
    const retired = "https://old.example.com";
    const { app } = fixture(
      privateAddress,
      "https://localhost",
      undefined,
      retired,
    );
    const headers = await ownerHeaders(app);
    const status = await app.inject({ url: tunnelRoute, headers });
    expect(status.json()).toMatchObject({ advertisedOrigin: privateAddress });
    expect(status.json()).not.toHaveProperty("config");
    expect(status.json()).not.toHaveProperty("connectionLink");
    const settings = await app.inject({
      url: "/api/v1/installation/connection",
      headers,
    });
    expect(settings.json().invitationOrigin).toBe(privateAddress);
    for (const method of ["PUT", "DELETE"] as const) {
      const response = await app.inject({
        method,
        url: tunnelRoute,
        headers,
        payload: { origin: retired },
      });
      expect(response.statusCode).toBe(404);
    }
    for (const host of ["old.example.com", "old.example.com:443"]) {
      const result = await app.inject({
        url: "/api/v1/installation/discovery",
        headers: { host },
      });
      expect(result.statusCode).toBe(403);
      expect(result.json().error.code).toBe("HOST_REJECTED");
    }
    expect(
      (
        await app.inject({
          url: "/api/v1/installation/discovery",
          headers: { host: "localhost", "cf-access-jwt-assertion": "retired" },
        })
      ).statusCode,
    ).toBe(403);
  });
  it("does not fall back to a legacy hostname for invitations", async () => {
    const { app } = fixture(
      undefined,
      "https://localhost",
      undefined,
      "https://old.example.com",
    );
    const headers = await ownerHeaders(app);
    const result = await app.inject({
      url: "/api/v1/installation/connection",
      headers,
    });
    expect(result.json().invitationOrigin).toBeNull();
  });
  it("lets the updater read the server version without a session while other server routes stay owner-only", async () => {
    const { app } = fixture();
    app.get("/api/v1/server/version", async () => ({ serverVersion: "1.2.3" }));
    app.get("/api/v1/server/diagnostics", async () => ({ private: true }));
    const version = await app.inject({ url: "/api/v1/server/version" });
    expect(version.statusCode).toBe(200);
    expect(version.json()).toEqual({ serverVersion: "1.2.3" });
    expect(
      (await app.inject({ url: "/api/v1/server/diagnostics" })).statusCode,
    ).toBe(401);
  });
  it("keeps an administrator session when pairing is approved in another tab of the same browser", async () => {
    const { app } = fixture();
    await app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      payload: { masterPin: "01234567", admin: true },
    });
    const started = await app.inject({
      method: "POST",
      url: "/api/v1/installation/pair",
      payload: { name: "Browser" },
    });
    const ownerResponse = await app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      payload: { masterPin: "01234567", admin: true },
    });
    const owner = cookie(ownerResponse),
      pair = started.json();
    const decision = await app.inject({
      method: "POST",
      url: "/api/v1/installation/decision",
      headers: { cookie: owner },
      payload: { requestId: pair.requestId, code: pair.code, approve: true },
    });
    expect(decision.statusCode).toBe(200);
    const poll = await app.inject({
      method: "POST",
      url: "/api/v1/installation/poll",
      headers: { cookie: `${owner}; ${cookie(started)}` },
      payload: { requestId: pair.requestId },
    });
    expect(poll.json()).toEqual({ status: "approved" });
    expect(poll.headers["set-cookie"]).toBeUndefined();
    const status = await app.inject({
      url: "/api/v1/installation/status",
      headers: { cookie: owner },
    });
    expect(status.json()).toMatchObject({
      paired: true,
      role: "owner",
      clientId: ownerResponse.json().clientId,
    });
  });
  it("keeps client identity and access while cloud management is attached or detached", async () => {
    const { app, access, db } = fixture();
    db.accounts.upsert({ id: "household-main", name: "Home" });
    db.settings.set(
      "household.id.household-main",
      "11111111-1111-4111-8111-111111111111",
    );
    access.bindHousehold("household-main");
    const claimed = await app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      payload: { masterPin: "01234567", admin: true },
    });
    const owner = cookie(claimed);
    const status = async () =>
      (
        await app.inject({
          url: "/api/v1/installation/status",
          headers: { cookie: owner },
        })
      ).json();
    const initial = await status();
    expect(initial).toMatchObject({
      paired: true,
      householdId: "11111111-1111-4111-8111-111111111111",
      clientId: claimed.json().id,
    });
    expect(initial.serverId).toBe(db.settings.get("server.instanceId"));
    db.accounts.linkCloudUser("household-main", { cloudUserId: "cloud-owner" });
    expect(await status()).toEqual(initial);
    db.accounts.detachDeletedCloudUser("household-main", "cloud-owner");
    expect(await status()).toEqual(initial);
    expect(access.householdAccountId()).toBe("household-main");
    expect(() => access.bindHousehold("missing-household")).toThrow();
    expect(access.householdAccountId()).toBe("household-main");
  });
  it("binds existing and newly paired clients to the canonical household", async () => {
    const { app, access, db } = fixture();
    const claimed = await app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      payload: { masterPin: "01234567", admin: true },
    });
    const owner = cookie(claimed);
    const started = await app.inject({
      method: "POST",
      url: "/api/v1/installation/pair",
      payload: { name: "TV" },
    });
    const request = started.json();
    await app.inject({
      method: "POST",
      url: "/api/v1/installation/decision",
      headers: { cookie: owner },
      payload: {
        requestId: request.requestId,
        code: request.code,
        approve: true,
      },
    });
    db.accounts.upsert({ id: "restored-household", name: "Restored home" });
    db.settings.set(
      "household.id.restored-household",
      "22222222-2222-4222-8222-222222222222",
    );
    access.bindHousehold("restored-household");
    const approved = await app.inject({
      method: "POST",
      url: "/api/v1/installation/poll",
      headers: { cookie: cookie(started) },
      payload: { requestId: request.requestId },
    });
    expect(approved.json().status).toBe("approved");
    for (const token of [owner, cookie(approved)]) {
      const status = (
        await app.inject({
          url: "/api/v1/installation/status",
          headers: { cookie: token },
        })
      ).json();
      expect(status).toMatchObject({
        paired: true,
        householdId: "22222222-2222-4222-8222-222222222222",
      });
      expect(status.clientId).toMatch(/^[a-f0-9-]{36}$/);
    }
  });
  it("upgrades a legacy client binding and rejects credentials copied to another server", async () => {
    const original = fixture();
    const other = fixture();
    const claimed = await original.app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      payload: { masterPin: "01234567", admin: true },
    });
    const owner = cookie(claimed);
    const state = original.db.settings.get<{
      claimed: boolean;
      devices: Record<string, unknown>[];
    }>("server.localAccess")!;
    delete state.devices[0]!.serverId;
    original.db.settings.set("server.localAccess", state);
    expect(
      (
        await original.app.inject({
          url: "/api/v1/installation/status",
          headers: { cookie: owner },
        })
      ).json().paired,
    ).toBe(true);
    const upgraded =
      original.db.settings.get<typeof state>("server.localAccess")!;
    expect(upgraded.devices[0]!.serverId).toBe(
      original.db.settings.get("server.instanceId"),
    );
    other.db.settings.set("server.localAccess", upgraded);
    const foreign = await other.app.inject({
      url: "/api/v1/installation/status",
      headers: { cookie: owner },
    });
    expect(foreign.json()).toMatchObject({
      paired: false,
      clientId: null,
      householdId: null,
    });
    expect(
      (
        await other.app.inject({
          url: "/api/v1/private",
          headers: { cookie: owner },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await original.app.inject({
          url: "/api/v1/private",
          headers: { cookie: owner },
        })
      ).statusCode,
    ).toBe(200);
  });
  it("requires the household Master PIN and blocks unapproved clients", async () => {
    const { app } = fixture();
    expect((await app.inject("/api/v1/private")).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/installation/authorize",
          payload: { masterPin: "99999999", admin: true },
        })
      ).statusCode,
    ).toBe(403);
    const owner = await app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      payload: { masterPin: "01234567", admin: true },
    });
    expect(owner.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          url: "/api/v1/private",
          headers: { cookie: cookie(owner) },
        })
      ).statusCode,
    ).toBe(200);
  });
  it("binds approval to the requesting browser and supports revocation", async () => {
    const { app, advance } = fixture();
    const owner = cookie(
      await app.inject({
        method: "POST",
        url: "/api/v1/installation/authorize",
        payload: { masterPin: "01234567", admin: true },
      }),
    );
    const request = await app.inject({
      method: "POST",
      url: "/api/v1/installation/pair",
      payload: { name: "Living room" },
    });
    const body = request.json();
    const poll = () =>
      app.inject({
        method: "POST",
        url: "/api/v1/installation/poll",
        headers: { cookie: cookie(request) },
        payload: { requestId: body.requestId },
      });
    expect((await poll()).json().status).toBe("pending");
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/installation/poll",
          payload: { requestId: body.requestId },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/installation/decision",
          headers: { cookie: owner },
          payload: {
            requestId: body.requestId,
            code: body.code,
            approve: true,
          },
        })
      ).statusCode,
    ).toBe(200);
    advance(3000);
    const approved = await poll();
    expect(approved.json().status).toBe("approved");
    const viewer = cookie(approved);
    expect(
      (
        await app.inject({
          url: "/api/v1/private",
          headers: { cookie: viewer },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          url: "/api/v1/installation/devices",
          headers: { cookie: viewer },
        })
      ).statusCode,
    ).toBe(403);
    const devices = (
      await app.inject({
        url: "/api/v1/installation/devices",
        headers: { cookie: owner },
      })
    ).json().devices;
    const id = devices.find(
      (device: { role: string }) => device.role === "viewer",
    ).id;
    await app.inject({
      method: "POST",
      url: "/api/v1/installation/revoke",
      headers: { cookie: owner },
      payload: { deviceId: id },
    });
    expect(
      (
        await app.inject({
          url: "/api/v1/private",
          headers: { cookie: viewer },
        })
      ).statusCode,
    ).toBe(401);
    expect((await poll()).statusCode).toBe(403);
  });
  it("enforces a polling interval and denies a pairing after five incorrect codes", async () => {
    const { app, advance } = fixture();
    const owner = cookie(
      await app.inject({
        method: "POST",
        url: "/api/v1/installation/authorize",
        payload: { masterPin: "01234567", admin: true },
      }),
    );
    const request = await app.inject({
      method: "POST",
      url: "/api/v1/installation/pair",
      payload: { name: "Code check" },
    });
    const body = request.json();
    const poll = () =>
      app.inject({
        method: "POST",
        url: "/api/v1/installation/poll",
        headers: { cookie: cookie(request) },
        payload: { requestId: body.requestId },
      });
    expect((await poll()).json().status).toBe("pending");
    const tooFast = await poll();
    expect(tooFast.statusCode).toBe(429);
    expect(tooFast.headers["retry-after"]).toBe("3");
    for (let attempt = 0; attempt < 5; attempt++) {
      const wrong = await app.inject({
        method: "POST",
        url: "/api/v1/installation/decision",
        headers: { cookie: owner },
        payload: { requestId: body.requestId, code: "WRONG", approve: true },
      });
      expect(wrong.statusCode).toBe(403);
    }
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/installation/decision",
          headers: { cookie: owner },
          payload: {
            requestId: body.requestId,
            code: body.code,
            approve: true,
          },
        })
      ).statusCode,
    ).toBe(404);
    advance(3000);
    expect((await poll()).json().status).toBe("denied");
  });
  it("limits the alternate health host to loopback connections", async () => {
    const { app } = fixture();
    expect(
      (
        await app.inject({
          url: "/api/v1/installation/status",
          remoteAddress: "192.168.1.100",
          headers: { host: "127.0.0.1:4400" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          url: "/api/v1/installation/status",
          remoteAddress: "127.0.0.1",
          headers: { host: "127.0.0.1:4400" },
        })
      ).statusCode,
    ).toBe(200);
  });
  it("rejects foreign origins, DNS rebinding hosts and expired pairing", async () => {
    const { app, advance } = fixture();
    expect(
      (
        await app.inject({
          url: "/api/v1/installation/status",
          headers: { host: "evil.example" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/installation/authorize",
          headers: { origin: "https://evil.example" },
          payload: { masterPin: "01234567", admin: true },
        })
      ).statusCode,
    ).toBe(403);
    await app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      payload: { masterPin: "01234567", admin: true },
    });
    const request = await app.inject({
      method: "POST",
      url: "/api/v1/installation/pair",
      payload: { name: "Expired" },
    });
    advance(301_000);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/installation/poll",
      headers: { cookie: cookie(request) },
      payload: { requestId: request.json().requestId },
    });
    expect(response.json().status).toBe("expired");
  });
});
