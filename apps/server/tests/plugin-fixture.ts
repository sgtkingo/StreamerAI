import { createHash, generateKeyPairSync, sign } from "node:crypto";
import type { PluginPackage, CatalogEntry } from "@streamer-ai/sdk";
import type { PluginTransport } from "../src/plugins/transport.js";
export function pluginFixture() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const officialKey = publicKey
    .export({ format: "der", type: "spki" })
    .toString("base64");
  const now = () => new Date("2026-12-19T10:00:00Z");
  const url = "https://packages.example.org/captions.streamer.json";
  const pkg: PluginPackage = {
    manifest: {
      schemaVersion: 1,
      sdkVersion: 1,
      id: "test-subtitles",
      name: "Test subtitles",
      version: "1.0.0",
      author: "Example",
      description: "Offline captions",
      category: "subtitle",
      permissions: { origins: [] },
    },
    adapter: {
      type: "subtitle-pack",
      tracks: [
        {
          title: "Film",
          year: 2026,
          season: null,
          episode: null,
          language: "en",
          releaseName: "Film.2026",
          format: "srt",
          content: "1\n00:00:00,000 --> 00:00:01,000\nHello",
        },
      ],
    },
  };
  const entry = (): CatalogEntry => {
    const data = Buffer.from(JSON.stringify(pkg));
    return {
      manifest: pkg.manifest,
      publisher: "community",
      artifact: {
        url,
        bytes: data.length,
        sha256: createHash("sha256").update(data).digest("hex"),
      },
    };
  };
  const install = () => ({
    action: "install",
    id: pkg.manifest.id,
    version: pkg.manifest.version,
    repo: "official",
    sha256: entry().artifact.sha256,
  });
  const catalog = {
    revision: 1,
    expiresAt: "2026-12-30T00:00:00Z",
    revoked: [] as { id: string; version: string }[],
  };
  const envelope = (plugins = [entry()]) => {
    const bytes = Buffer.from(
      JSON.stringify({ schemaVersion: 1, ...catalog, plugins }),
    );
    return {
      payload: bytes.toString("base64"),
      signature: sign(null, bytes, privateKey).toString("base64"),
    };
  };
  const transport: PluginTransport = async (_, options) =>
    Buffer.from(
      JSON.stringify(options.purpose === "catalog" ? envelope() : pkg),
    );
  return {
    pkg,
    install,
    entry,
    transport,
    envelope,
    catalog,
    now,
    officialKey,
  };
}
