import { describe, expect, it } from "vitest";
import {
  publicDestination,
  releaseRedirect,
  pluginTransport,
} from "../src/plugins/transport.js";

describe("marketplace transport", () => {
  it("only connects to public addresses after DNS resolution", () => {
    for (const address of [
      "bad",
      "127.0.0.1",
      "0.0.0.0",
      "10.1.1.2",
      "100.64.1.2",
      "169.254.169.254",
      "172.16.0.2",
      "192.168.1.2",
      "198.18.2.3",
      "224.1.1.1",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "2001:db8::1",
      "2002:7f00:1::",
      "64:ff9b::1",
    ])
      expect(publicDestination(address), address).toBe(false);
    for (const address of ["1.1.1.1", "2606:4700:4700::1111"])
      expect(publicDestination(address), address).toBe(true);
  });
  it("allows signed asset redirects only from GitHub Releases", () => {
    const source = new URL(
      "https://github.com/x/y/releases/download/v1/a.json",
    );
    const location =
      "https://release-assets.githubusercontent.com/obj?id=signed";
    expect(releaseRedirect(source, location).href).toBe(location);
    for (const bad of [
      "https://evil.com/",
      "http://release-assets.githubusercontent.com/",
      "https://x@release-assets.githubusercontent.com/",
      "https://release-assets.githubusercontent.com:4040/",
    ])
      expect(() => releaseRedirect(source, bad)).toThrow();
    expect(() =>
      releaseRedirect(new URL("https://other.example/"), location),
    ).toThrow();
  });
  it("rejects local and credentialed URLs before network I/O", async () => {
    for (const url of [
      "https://127.0.0.1/path",
      "http://home.example/",
      "https://token@catalog.example",
    ])
      await expect(async () =>
        pluginTransport(url, {
          purpose: "catalog",
          limit: 256,
          signal: AbortSignal.timeout(100),
        }),
      ).rejects.toThrow();
  });
});
