import { expect, it } from "vitest";
import type { InstalledPlugin, PluginOffer } from "../api/plugins";
import { offerStatus, publisherName, readPluginLink } from "./pluginCatalog";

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
