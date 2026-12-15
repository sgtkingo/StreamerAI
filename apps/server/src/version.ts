import { readFileSync } from "node:fs";

const RELEASE_VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

/**
 * The single server version source: the server package manifest. Both the
 * development tree (src/) and the installed release (app/dist/) keep that
 * manifest one directory above this module. `pnpm release:version` keeps the
 * workspace manifests in step.
 */
function readServerManifest() {
  try {
    const manifest = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version?: unknown };
    if (
      typeof manifest.version === "string" &&
      RELEASE_VERSION.test(manifest.version)
    )
      return {
        version: manifest.version,
        official:
          "issuesRepository" in manifest &&
          manifest.issuesRepository === "sgtkingo/StreamerAI",
      };
  } catch {
    // Fall through to a recognisable non-release value.
  }
  return { version: "0.0.0", official: false };
}

export const { version: SERVER_VERSION, official: OFFICIAL_BUILD } =
  readServerManifest();
