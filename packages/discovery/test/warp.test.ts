import { expect, it, vi } from "vitest";
import { registeredWarpTeam } from "../src/warp.js";

it("returns only a validated short team from Cloudflare registration", async () => {
  const run = vi
    .fn()
    .mockResolvedValue(
      JSON.stringify({ account: { organization: "Home-1", id: "private" } }),
    );
  expect(await registeredWarpTeam(run)).toBe("home-1");
  expect(run).toHaveBeenCalledWith(["--json", "registration", "show"], 2500);
  for (const data of [
    "invalid",
    "{}",
    '{"account":{"organization":"team.example"}}',
    '{"account":{"organization":42}}',
  ]) {
    expect(await registeredWarpTeam(async () => data)).toBeUndefined();
  }
  expect(
    await registeredWarpTeam(
      vi.fn().mockRejectedValue(new Error("not installed")),
    ),
  ).toBeUndefined();
});
