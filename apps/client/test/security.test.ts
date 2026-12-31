import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  isSafeExternalUrl,
  isServerNavigation,
  isServerMicrophoneRequest,
  isTrustedShellFrame,
  parseConnectionInput,
  REMOTE_WEB_PREFERENCES,
  resolveCloudConnection,
} from "../src/security.js";
import {
  configureWarp,
  loadClientState,
  saveClientState,
  savedWarpFor,
} from "../src/settings.js";
import { WarpPanel } from "../src/warp-panel.js";

const directories: string[] = [];
it("grants only audio capture to the selected server origin", () => {
  const server = "https://streamer.local:8443";
  expect(isServerMicrophoneRequest(server + "/", server, ["audio"])).toBe(true);
  expect(
    isServerMicrophoneRequest("https://other.example", server, ["audio"]),
  ).toBe(false);
  for (const types of [[], ["video"], ["audio", "video"], ["unknown"]])
    expect(isServerMicrophoneRequest(server, server, types)).toBe(false);
});
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    if (
      dirname(resolve(directory)) !== resolve(tmpdir()) ||
      !basename(directory).startsWith("streamerai-client-")
    )
      throw new Error(
        "Refusing to remove a directory outside the client test.",
      );
    await rm(directory, { recursive: true, force: true });
  }
});

it("limits native IPC to the top-level local chooser and excludes remote frames", () => {
  const url = "file:///app/renderer.html";
  expect(isTrustedShellFrame({ url, parent: null }, url)).toBe(true);
  for (const frame of [
    null,
    { url: "https://home.local", parent: null },
    { url: url + "?untrusted", parent: null },
    { url, parent: {} },
  ])
    expect(isTrustedShellFrame(frame, url)).toBe(false);
  expect(REMOTE_WEB_PREFERENCES).toMatchObject({
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: true,
    webviewTag: false,
    allowRunningInsecureContent: false,
  });
  expect(REMOTE_WEB_PREFERENCES).not.toHaveProperty("preload");
});
it("accepts manual/QR server addresses while blocking native URL handlers and account credentials", () => {
  expect(
    parseConnectionInput(
      "streamerai://connect?url=https%3A%2F%2Fhome.local%3A8443&serverId=server-1",
    ),
  ).toEqual({ url: "https://home.local:8443", expectedServerId: "server-1" });
  expect(parseConnectionInput("http://127.0.0.1:8080/")).toEqual({
    url: "http://127.0.0.1:8080",
  });
  for (const value of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://user:secret@host",
    "streamerai://other?url=https%3A%2F%2Fhost",
    "https://host/#setup=secret",
    "http://public.example",
    "http://fd.public.example",
  ])
    expect(() => parseConnectionInput(value)).toThrow();
  expect(
    isSafeExternalUrl("https://cloud.streamer-ai.workers.dev/account"),
  ).toBe(true);
  for (const value of [
    "file:///test",
    "ms-settings:display",
    "intent://app",
    "https://user:secret@host",
    "http://external.example",
  ])
    expect(isSafeExternalUrl(value)).toBe(false);
  expect(
    isServerNavigation(
      "https://home.local/api/v1/profiles",
      "https://home.local",
    ),
  ).toBe(true);
  expect(
    isServerNavigation(
      "https://home.local.attacker.example",
      "https://home.local",
    ),
  ).toBe(false);
});
it("preserves WARP requirements on both native cloud entry points", async () => {
  const origin = "https://private.example.test:8445";
  const lookup = async () =>
    Response.json({ origin, serverId: "server-1", requiresWarp: true });
  const key = "a".repeat(64);
  for (const input of [
    "012345",
    "https://cloud.streamer-ai.workers.dev/connect#" + key,
  ]) {
    const result = parseConnectionInput(
      await resolveCloudConnection(input, lookup),
    );
    expect(result).toEqual({
      url: origin,
      expectedServerId: "server-1",
      invitation: input === "012345" ? "manual" : key,
      requiresWarp: true,
    });
  }
});

it("resolves server codes and scanned invitations through the fixed cloud origin", async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      origin: "https://home.example.test",
      serverId: "home-1",
    }),
  );
  const key = "a".repeat(64);
  for (const [input, query, invitation] of [
    ["012345", { code: "012345" }, "manual"],
    [`https://cloud.streamer-ai.workers.dev/connect#${key}`, { key }, key],
  ] as const) {
    const result = await resolveCloudConnection(input, fetcher);
    expect(fetcher).toHaveBeenLastCalledWith(
      "https://cloud.streamer-ai.workers.dev/v1/connection-invites/resolve",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        body: JSON.stringify(query),
      }),
    );
    expect(parseConnectionInput(result)).toEqual({
      url: "https://home.example.test",
      expectedServerId: "home-1",
      invitation,
    });
  }
  const other = `https://unrelated.example/connect#${key}`;
  expect(await resolveCloudConnection(other, fetcher)).toBe(other);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(() =>
    parseConnectionInput(
      "streamerai://connect?url=http%3A%2F%2F192.168.1.2&serverId=home-1&invitation=manual",
    ),
  ).toThrow("Invalid server invitation.");
});
it("binds saved settings to both identity and origin and retains an opt-out after cancellation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "streamerai-client-warp-"));
  directories.push(directory);
  const filename = join(directory, "settings.json");
  const selected = {
    protocol: "streamerai-discovery" as const,
    version: 1 as const,
    serverId: "home",
    householdId: null,
    name: "Cinema",
    url: "https://home.example",
  };
  const warp = { team: "cinema", autoConnect: true };
  const state = { ...(await loadClientState(filename)), selected, warp };
  const config = { ...warp, serverId: selected.serverId, url: selected.url };
  expect(() => configureWarp(state, { ...config, serverId: "old" })).toThrow(
    "changed",
  );
  expect(() =>
    configureWarp(state, { ...config, url: "https://other.example" }),
  ).toThrow("changed");
  await saveClientState(filename, state);
  let write: Promise<void> | undefined;
  const panel = new WarpPanel(
    selected.url,
    warp.team,
    true,
    vi.fn(),
    false,
    (autoConnect) => {
      write = saveClientState(
        filename,
        configureWarp(state, { ...config, autoConnect }),
      );
    },
  );
  const prompt = panel.ask("Connect", "", ["Cancel", "Verify"], {
    phase: "connect",
  });
  const id = panel.screen!.id;
  panel.respond({ id, autoConnect: false });
  panel.respond({ id, choice: 0, autoConnect: false });
  expect(await prompt).toBe(0);
  await write;
  expect((await loadClientState(filename)).warp).toEqual({
    team: "cinema",
    autoConnect: false,
  });
});

it("persists a random client identity independently of the selected household", async () => {
  const directory = await mkdtemp(join(tmpdir(), "streamerai-client-"));
  directories.push(directory);
  const filename = join(directory, "settings.json");
  const initial = await loadClientState(filename);
  expect(initial.clientId).toMatch(/^[a-f0-9-]{36}$/);
  expect(initial.selected).toBeNull();
  const selected = {
    protocol: "streamerai-discovery" as const,
    version: 1 as const,
    serverId: "server-1",
    householdId: "home",
    name: "Cinema",
    url: "https://home.local",
  };
  await saveClientState(filename, { ...initial, selected });
  expect(await loadClientState(filename)).toEqual({ ...initial, selected });
  const { url, serverId, householdId } = selected;
  const microphone = { url, serverId, householdId };
  await saveClientState(filename, {
    ...initial,
    selected,
    location: microphone,
  });
  const restored = await loadClientState(filename);
  expect(restored.location).toEqual(microphone);
  expect(restored.microphone).toBeUndefined();
  await saveClientState(filename, { ...restored, location: undefined });
  expect((await loadClientState(filename)).location).toBeUndefined();
  await saveClientState(filename, { ...initial, selected, microphone });
  expect((await loadClientState(filename)).microphone).toEqual(microphone);
  for (const changed of [
    { url: "https://other.local" },
    { serverId: "server-2" },
    { householdId: "other" },
  ]) {
    await saveClientState(filename, {
      ...initial,
      selected,
      location: { ...microphone, ...changed },
      microphone: { ...microphone, ...changed },
    });
    expect((await loadClientState(filename)).location).toBeUndefined();
    expect((await loadClientState(filename)).microphone).toBeUndefined();
  }
  await saveClientState(filename, { ...initial, microphone });
  expect((await loadClientState(filename)).microphone).toBeUndefined();
  const warp = { team: "my-team", autoConnect: true };
  await saveClientState(filename, { ...initial, selected, warp });
  const state = await loadClientState(filename);
  expect(
    savedWarpFor(state, selected.url, selected.url, selected.serverId),
  ).toEqual(warp);
  expect(
    savedWarpFor(state, selected.url, selected.url, "other"),
  ).toBeUndefined();
  expect(
    savedWarpFor(state, "https://other.example", "https://other.example"),
  ).toBeUndefined();
  expect(
    savedWarpFor(
      state,
      "streamerai://connect?url=" + selected.url,
      selected.url,
    ),
  ).toBeUndefined();
  await saveClientState(filename, {
    ...initial,
    selected,
    warp: { ...warp, team: "--bad" },
  });
  expect((await loadClientState(filename)).warp).toBeUndefined();
  expect(await readFile(filename, "utf8")).not.toContain("token");
  await writeFile(
    filename,
    JSON.stringify({
      ...initial,
      selected: { ...selected, url: "file:///etc/passwd" },
    }),
  );
  expect(await loadClientState(filename)).toEqual({
    ...initial,
    selected: null,
  });
});
