import type {
  BundledService,
  InstalledPlugin,
  PluginOffer,
} from "../api/plugins";

const slug = /^[a-z][a-z0-9-]{0,79}$/;
const release = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;

/** A link can select an existing catalog entry, never a URL, key or action. */
export function readPluginLink(search: string) {
  const params = new URLSearchParams(search);
  if (params.get("tab") !== "services") return;
  if (params.has("bundle")) {
    const bundle = params.get("bundle")!;
    if (
      params.getAll("tab").length !== 1 ||
      params.getAll("bundle").length !== 1 ||
      ["plugin", "repo", "version"].some((key) => params.has(key)) ||
      !slug.test(bundle)
    )
      return "invalid" as const;
    return { bundle };
  }
  if (!params.has("plugin")) return;
  const id = params.get("plugin")!;
  const repo = params.get("repo") ?? "";
  const version = params.get("version") ?? "";
  if (
    ["tab", "plugin", "repo", "version"].some(
      (key) => params.getAll(key).length !== 1,
    ) ||
    !slug.test(id) ||
    !slug.test(repo) ||
    !release.test(version)
  )
    return "invalid" as const;
  return { id, version, repo };
}

export function clearPluginLink(url: URL) {
  if (!url.searchParams.has("plugin") && !url.searchParams.has("bundle"))
    return;
  for (const key of ["plugin", "repo", "version", "bundle"])
    url.searchParams.delete(key);
}

/** Only canonical relative links can cross the public marketplace boundary. */
export function readMarketplacePath(path: unknown) {
  if (path === "/admin?tab=cloud") return { path, link: "cloud" as const };
  if (
    typeof path !== "string" ||
    path.length > 200 ||
    !path.startsWith("/admin?")
  )
    return;
  const link = readPluginLink(path.slice("/admin".length));
  if (!link || link === "invalid") return;
  const expected =
    "bundle" in link
      ? `/admin?tab=services&bundle=${link.bundle}`
      : `/admin?tab=services&plugin=${link.id}&version=${link.version}&repo=official`;
  if (path === expected) return { path, link };
}

export function publisherName(offer: PluginOffer | BundledService) {
  if ("repo" in offer && offer.repo !== "official") return "Custom";
  return offer.publisher === "official" ? "Official" : "Community";
}

export function isMediaAccountId(id: string) {
  return id === "webshare" || id === "hellspy";
}

/** Only these catalog entries use StreamerAI's built-in account forms. */
export function isAccountService(offer: PluginOffer) {
  return (
    offer.repo === "official" &&
    offer.publisher === "community" &&
    offer.manifest.category === "media" &&
    isMediaAccountId(offer.manifest.id)
  );
}

function isNewer(next: string, previous: string) {
  if (!release.test(next) || !release.test(previous)) return false;
  const current = previous.split(".").map(Number);
  for (const [index, part] of next.split(".").map(Number).entries()) {
    if (part !== current[index]) return part > current[index];
  }
  return false;
}

export function offerStatus(offer: PluginOffer, installed: InstalledPlugin[]) {
  const existing = installed.find(
    (item) => item.manifest.id === offer.manifest.id,
  );
  if (!existing) return "Install";
  if (existing.repo !== offer.repo) return "Different repository";
  if (
    existing.manifest.category !== offer.manifest.category ||
    existing.publisher !== offer.publisher
  )
    return "Unavailable";
  if (isNewer(offer.manifest.version, existing.manifest.version))
    return "Update";
  return existing.manifest.version === offer.manifest.version &&
    existing.artifact.sha256 === offer.artifact.sha256
    ? "Installed"
    : "Unavailable";
}
