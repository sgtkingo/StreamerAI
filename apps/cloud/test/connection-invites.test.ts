import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { registeredHousehold } from "./household-helpers.js";
import { fixture } from "./helpers.js";

let f: ReturnType<typeof fixture>;
beforeEach(() => {
  f = fixture();
});
afterEach(() => f.close());

const route = "/v1/connection-invites";
const homeOrigin = "https://home.example.test:8443";
const lookup = (data: { key: string } | { code: string }) =>
  f.request(`${route}/resolve`, { method: "POST", data });

async function homeServer() {
  const home = await registeredHousehold(f);
  const serverId = randomUUID();
  const result = await f.request("/v1/households", {
    method: "POST",
    token: home.token,
    data: { householdId: home.householdId, name: "Test", serverId },
  });
  expect(result.status).toBe(200);
  return { ...home, serverId };
}

function invite(home: Awaited<ReturnType<typeof homeServer>>) {
  const key = randomBytes(32).toString("hex");
  return {
    key,
    qrHash: createHash("sha256").update(key).digest("hex"),
    serverId: home.serverId,
    origin: homeOrigin,
    householdId: home.householdId,
  };
}

it("looks up the same verified server by code or QR and expires old invitations after rotation", async () => {
  const home = await homeServer();
  const { key, ...data } = invite(home);
  const publish = () =>
    f.request(route, { method: "POST", token: home.token, data });
  const first = await publish();
  expect(first.status).toBe(200);
  const { code, expiresAt } = (await first.json()) as {
    code: string;
    expiresAt: number;
  };
  expect(code).toMatch(/^\d{6}$/);
  expect(expiresAt).toBe(f.now() + 300_000);
  expect(await (await lookup({ code })).json()).toEqual({
    origin: homeOrigin,
    serverId: home.serverId,
  });
  expect(await (await lookup({ key })).json()).toEqual({
    origin: homeOrigin,
    serverId: home.serverId,
  });
  const { key: replacement, ...next } = invite(home);
  const rotated = await f.request(route, {
    method: "POST",
    token: home.token,
    data: next,
  });
  expect(rotated.status).toBe(200);
  expect((await lookup({ code })).status).toBe(404);
  expect((await lookup({ key })).status).toBe(404);
  expect((await lookup({ key: replacement })).status).toBe(200);
  f.advance(300_000);
  expect((await lookup({ key: replacement })).status).toBe(404);
});

it("restricts publication to the registered device and stops serving cancelled or revoked grants", async () => {
  const home = await homeServer();
  const { key, ...data } = invite(home);
  expect(
    (await f.request(route, { method: "POST", account: "a", data })).status,
  ).toBe(403);
  expect(
    (
      await f.request(route, {
        method: "POST",
        token: home.token,
        data: { ...data, serverId: randomUUID() },
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await f.request(route, {
        method: "POST",
        token: home.token,
        data: { ...data, origin: "http://home.example.test" },
      })
    ).status,
  ).toBe(400);
  expect(
    (await f.request(route, { method: "POST", token: home.token, data }))
      .status,
  ).toBe(200);
  expect(
    (
      await f.request(route, {
        method: "DELETE",
        token: home.token,
        data: { qrHash: data.qrHash },
      })
    ).status,
  ).toBe(200);
  expect((await lookup({ key })).status).toBe(404);
  expect(
    (await f.request(route, { method: "POST", token: home.token, data }))
      .status,
  ).toBe(200);
  f.sqlite
    .prepare("UPDATE cloud_device SET revoked_at=? WHERE id=?")
    .run(f.now(), home.deviceId);
  expect((await lookup({ key })).status).toBe(404);
});

it("returns WARP requirements by code and QR and clears them on rotation", async () => {
  const home = await homeServer();
  const { key, ...data } = invite(home);
  const publish = (requiresWarp: unknown, warpTeam?: unknown) =>
    f.request(route, {
      method: "POST",
      token: home.token,
      data: { ...data, requiresWarp, warpTeam },
    });
  expect((await publish("false")).status).toBe(400);
  expect((await publish(false, "home")).status).toBe(400);
  for (const team of [
    "",
    "Home",
    "home.example",
    "-home",
    "home-",
    "a".repeat(64),
    1,
  ])
    expect((await publish(true, team)).status).toBe(400);
  expect((await publish(true)).status).toBe(200);
  expect(await (await lookup({ key })).json()).toEqual({
    origin: homeOrigin,
    serverId: home.serverId,
    requiresWarp: true,
    expiresAt: f.now() + 300_000,
  });
  const { code } = (await (await publish(true, "home-42")).json()) as {
    code: string;
  };
  for (const query of [{ key }, { code }]) {
    expect(await (await lookup(query)).json()).toEqual({
      origin: homeOrigin,
      serverId: home.serverId,
      requiresWarp: true,
      warpTeam: "home-42",
      ...("key" in query ? { expiresAt: f.now() + 300_000 } : {}),
    });
  }
  expect((await publish(false)).status).toBe(200);
  expect(await (await lookup({ key })).json()).toEqual({
    origin: homeOrigin,
    serverId: home.serverId,
  });
});

it("limits unsuccessful six-digit lookups", async () => {
  for (let attempt = 0; attempt < 10; attempt++)
    expect((await lookup({ code: "123456" })).status).toBe(404);
  const response = await lookup({ code: "123456" });
  expect(response.status).toBe(429);
  expect(response.headers.has("retry-after")).toBe(true);
});
