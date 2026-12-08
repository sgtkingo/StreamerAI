import { describe, expect, it, vi } from "vitest";
import { ProviderResultCache } from "../src/services/provider-result-cache.js";

describe("provider result cache", () => {
  it("shares an active request and expires a successful empty result sooner", async () => {
    let time = 10;
    const cache = new ProviderResultCache<string[]>(() => new Date(time), 3);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue(["source"]);
    const load = () =>
      cache.load("search", fetch, (items) => (items.length ? 60 : 5));
    await expect(Promise.all([load(), load()])).resolves.toEqual([[], []]);
    expect(fetch).toHaveBeenCalledOnce();
    time += 5;
    await expect(load()).resolves.toEqual(["source"]);
    time += 5;
    await expect(load()).resolves.toEqual(["source"]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("allows a retry after an upstream failure and keeps a newer verified value", async () => {
    const cache = new ProviderResultCache<string[]>(() => new Date(10), 3);
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue([]);
    await expect(cache.load("search", fetch, () => 600)).rejects.toThrow(
      "network",
    );
    const pending = cache.load("search", fetch, () => 600);
    cache.set("search", ["verified"], 600);
    await pending;
    await expect(cache.load("search", fetch, () => 600)).resolves.toEqual([
      "verified",
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
