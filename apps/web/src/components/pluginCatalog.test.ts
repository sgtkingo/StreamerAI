import { expect, it } from "vitest";
import type { InstalledPlugin, PluginOffer } from "../api/plugins";
import {
  offerStatus,
  publisherName,
  readMarketplacePath,
  readPluginLink,
} from "./pluginCatalog";

it("accepts only canonical relative installation paths from the public marketplace", () => {
  const signed =
    "/admin?tab=services&plugin=sample&version=1.2.3&repo=official";
  const bundled = "/admin?tab=services&bundle=local-files";
  const plan = "/admin?tab=services&reserve=google-drive";
  const cloud = "/admin?tab=cloud";
  expect(readMarketplacePath(signed)?.link).toEqual({
    repo: "official",
    id: "sample",
    version: "1.2.3",
  });
  expect(readMarketplacePath(bundled)?.link).toEqual({ bundle: "local-files" });
  expect(readMarketplacePath(plan)?.link).toEqual({ reserve: "google-drive" });
  expect(readMarketplacePath(cloud)?.link).toBe("cloud");
  for (const invalid of [
    null,
    [signed],
    "/admin?tab=devices",
    "https://example.org" + signed,
    "//example.org" + signed,
    "/path/.." + signed,
    signed + "#",
    signed + "&action=install",
    signed + "&repo=official",
    signed + "\n",
    signed.replace("sample", "%73ample"),
    signed.replace("official", "custom"),
    signed.replace("1.2.3", "1.02.3"),
    signed.replace(
      "version=1.2.3&repo=official",
      "repo=official&version=1.2.3",
    ),
    bundled.replace("local-files", "../local-files"),
    bundled + "&tab=services",
    plan + "&action=reserve",
    plan + "&repo=official",
    plan + "&reserve=imdb",
    plan + "&bundle=google-drive",
    plan + "&plugin=google-drive",
    plan.replace("google-drive", "../google-drive"),
    cloud + "#token",
    cloud + "&plugin=a",
  ])
    expect(readMarketplacePath(invalid)).toBeUndefined();
});

it("allows only exact, unambiguous marketplace selections", () => {
  const link = "?tab=services&plugin=sample&repo=official&version=1.2.3";
  expect(readPluginLink(link)).toEqual({
    repo: "official",
    id: "sample",
    version: "1.2.3",
  });
  expect(readPluginLink("?tab=services")).toBeUndefined();
  for (const invalid of [
    link + "&repo=other",
    link + "&bundle=webshare",
    link + "&reserve=sample",
    "?tab=services&bundle=webshare&bundle=tmdb",
    "?tab=services&bundle=webshare&repo=official",
    "?tab=services&bundle=../sample",
    "?tab=services&bundle=webshare&version=1.0.0",
    link + "&plugin=another",
    link.replace("official", "https://example.com"),
    link.replace("sample", "../sample"),
    link.replace("1.2.3", "1.02.3"),
    link.replace("1.2.3", "1234567890.0.0"),
    link.replace("&version=1.2.3", ""),
  ])
    expect(readPluginLink(invalid)).toBe("invalid");
});

it("never labels an external repository official or offers cross-repository updates", () => {
  const offer = {
    repo: "official",
    publisher: "community",
    manifest: { id: "sample", version: "1.10.0" },
    artifact: { sha256: "a" },
  } as PluginOffer;
  const installed = {
    ...offer,
    manifest: { ...offer.manifest, version: "1.9.9" },
  } as InstalledPlugin;
  expect(offerStatus(offer, [])).toBe("Install");
  expect(offerStatus(offer, [installed])).toBe("Update");
  expect(offerStatus({ ...offer, publisher: "official" }, [installed])).toBe(
    "Unavailable",
  );
  expect(offerStatus(installed, [installed])).toBe("Installed");
  expect(offerStatus(installed, [offer as InstalledPlugin])).toBe(
    "Unavailable",
  );
  expect(publisherName(offer)).toBe("Community");
  const custom = { ...offer, repo: "custom", publisher: "official" } as const;
  expect(publisherName(custom)).toBe("Custom");
  expect(offerStatus(custom, [installed])).toBe("Different repository");
});
