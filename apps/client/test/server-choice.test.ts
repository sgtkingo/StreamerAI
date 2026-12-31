import { it, expect, vi } from "vitest";
import {
  ServerConnectionError,
  type ServerAnnouncement,
} from "@streamer-ai/discovery";
import {
  localServerOrigin,
  serverChoices,
  resolveChoice,
  launchRequest,
} from "../src/server-choice.js";
import { validTeam, downloadWarp, parseWarpStatus } from "../src/warp-setup.js";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
it("prioritizes the fixed local setup action over discovery and pairing links", () => {
  const invite = "streamerai://connect?url=https://other";
  expect(launchRequest(["client", invite, "--setup-local"])).toBe(
    "--setup-local",
  );
  expect(
    launchRequest(["client", "--setup-local=https://other"]),
  ).toBeUndefined();
  expect(launchRequest(["client", invite])).toBe(invite);
});
it("only accepts a numeric port for the installed localhost server", () => {
  expect(localServerOrigin("STREAMERAI_HTTPS_PORT=9443\r\n")).toBe(
    "https://localhost:9443",
  );
  for (const bad of ["9443@other", "8443/other", "65536", "80"])
    expect(() => localServerOrigin("STREAMERAI_HTTPS_PORT=" + bad)).toThrow();
});
const saved: ServerAnnouncement = {
  protocol: "streamerai-discovery",
  version: 1,
  serverId: "server",
  householdId: "home",
  name: "Home",
  url: "https://home.local:8443",
};
const lan = { ...saved, url: "https://192.168.1.15:8443" };
it("tries the paired origin first, then a different verified address of the same server", async () => {
  const choices = serverChoices(
    [lan, lan, { ...lan, url: "http://192.168.1.15:8080" }],
    saved,
  ).get("server")!;
  expect(choices).toEqual([saved, lan]);
  const verify = vi
    .fn()
    .mockRejectedValueOnce(Error("net::ERR_ADDRESS_UNREACHABLE"))
    .mockResolvedValue(lan);
  expect(await resolveChoice(saved.url, "server", choices, verify)).toEqual(
    lan,
  );
  expect(verify.mock.calls).toEqual([
    [saved.url, "server"],
    [lan.url, "server"],
  ]);
});
it.each(["access", "identity"] as const)(
  "does not retry after %s errors",
  async (kind) => {
    const verify = vi
      .fn()
      .mockRejectedValue(new ServerConnectionError("stop", kind));
    await expect(
      resolveChoice(saved.url, "server", [saved, lan], verify),
    ).rejects.toMatchObject({ kind });
    expect(verify).toHaveBeenCalledOnce();
  },
);
it("reports only known WARP client states, ignoring reasons and malformed output", () => {
  expect(
    parseWarpStatus(
      '{"status":"Disconnected","reason":"Manual Disconnection"}',
    ),
  ).toBe("disconnected");
  expect(parseWarpStatus('{"status":"Connected"}')).toBe("connected");
  expect(parseWarpStatus('{"status":"Connecting"}')).toBe("connecting");
  expect(parseWarpStatus('{"status":"Unknown","previous":"Connected"}')).toBe(
    "unknown",
  );
  expect(parseWarpStatus("error")).toBe("unknown");
});
it("validates organization names and rejects an unverified MSI", async () => {
  expect(validTeam("home-123")).toBe(true);
  for (const name of ["--help", "team.example.com", "foo; cmd", ""])
    expect(validTeam(name)).toBe(false);
  const temp = await mkdtemp(join(tmpdir(), "warp-verification-"));
  try {
    await expect(
      downloadWarp(temp, async () => new Response("invalid")),
    ).rejects.toThrow("Invalid installer");
    expect(await readdir(temp)).toEqual([]);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
