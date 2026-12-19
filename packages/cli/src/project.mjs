import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { URL } from "node:url";
import { TextDecoder } from "node:util";
import {
  assertPublicUrl,
  MAX_PACKAGE_BYTES,
  parsePackage,
} from "@streamer-ai/sdk";

const encode = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");

export function createProject(
  id,
  { category = "subtitle", endpoint, author = "Your name" },
) {
  if (
    !["subtitle", "metadata"].includes(category) ||
    (category === "metadata" && endpoint === undefined)
  )
    throw new Error(
      "Choose subtitle or supply --category metadata with --endpoint.",
    );

  const remote = endpoint !== undefined;
  const { manifest, adapter } = parsePackage({
    manifest: {
      schemaVersion: 1,
      sdkVersion: 1,
      id,
      name: id,
      author,
      version: "1.0.0",
      category,
      description: remote
        ? "Look up titles using a remote service."
        : "English subtitles for the short film River.",
      permissions: {
        origins: remote ? [assertPublicUrl(endpoint).origin] : [],
      },
    },
    adapter: remote
      ? { type: "http-json", endpoint }
      : {
          type: "subtitle-pack",
          tracks: [
            {
              title: "River",
              year: 2026,
              season: null,
              episode: null,
              language: "en",
              releaseName: "River.2026",
              format: "srt",
              content:
                "1\n00:00:00,000 --> 00:00:02,000\nWater laps against the dock.\n",
            },
          ],
        },
  });
  // Only a validated slug is used as a path. Never reuse an existing project.
  mkdirSync(id);
  writeFileSync(join(id, "manifest.json"), encode(manifest), { flag: "wx" });
  writeFileSync(join(id, "adapter.json"), encode(adapter), { flag: "wx" });
  writeFileSync(join(id, ".gitignore"), "dist/\n", { flag: "wx" });
  if (remote) {
    copyFileSync(
      new URL("./example-worker.mjs", import.meta.url),
      join(id, "worker.mjs"),
      constants.COPYFILE_EXCL,
    );
    writeFileSync(
      join(id, "health.request.json"),
      encode({
        schemaVersion: 1,
        operation: "health",
        request: {},
        locale: "en",
      }),
      { flag: "wx" },
    );
  }
}

function readJson(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_PACKAGE_BYTES)
    throw new Error("Expected a regular JSON file up to 1 MiB.");
  const bytes = readFileSync(file);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error("Expected UTF-8 JSON in " + file);
  }
}

export function readProject() {
  const service = parsePackage({
    manifest: readJson("manifest.json"),
    adapter: readJson("adapter.json"),
  });
  if (service.manifest.category === "media")
    throw new Error("Remote media is reserved for a future runtime.");
  return service;
}

function checkCue(track) {
  // A smoke check only. Streamer performs full cue parsing during playback.
  const vtt = track.format === "vtt";
  const lines = track.content.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (vtt && !/^WEBVTT(?:[ \t]|$)/.test(lines[0]))
    throw new Error("Missing WEBVTT header.");
  const timestamp = vtt
    ? /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/
    : /^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/;
  function millis(value) {
    const parts = timestamp.exec(value);
    if (!parts) return NaN;
    const [, hours = "0", minutes, seconds, ms] = parts;
    return (
      ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 +
      Number(ms)
    );
  }
  if (
    !lines.some((line, i) => {
      const [start, arrow, end] = line.trim().split(/\s+/);
      return (
        arrow === "-->" && millis(start) < millis(end) && lines[i + 1]?.trim()
      );
    })
  )
    throw new Error("Expected at least one timed subtitle cue with text.");
}

export function testProject(service, healthResponse) {
  if (service.adapter.type === "subtitle-pack") {
    if (healthResponse !== undefined)
      throw new Error("Health responses apply only to HTTP services.");
    for (const track of service.adapter.tracks) checkCue(track);
  } else if (healthResponse !== undefined) {
    const health = readJson(healthResponse);
    if (
      health?.status !== "healthy" ||
      health.connectorVersion !== service.manifest.version ||
      health.code !== null ||
      !(
        health.latencyMs === null ||
        (Number.isSafeInteger(health.latencyMs) && health.latencyMs >= 0)
      ) ||
      typeof health.checkedAt !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
        health.checkedAt,
      ) ||
      !Number.isFinite(Date.parse(health.checkedAt)) ||
      Object.keys(health).length !== 5
    )
      throw new Error(
        "Expected a healthy response for the current service version.",
      );
  }
  const bytes = encode(service);
  if (bytes.length > MAX_PACKAGE_BYTES)
    throw new Error("Built package exceeds 1 MiB.");
  parsePackage(JSON.parse(bytes.toString("utf8")));
  return bytes;
}

function directory(path) {
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path);
  if (!lstatSync(path).isDirectory())
    throw new Error("Expected a directory, without symlinks.");
}

function writeArtifact(path, bytes) {
  // Avoid overwriting a symlink target or leaving an incomplete build for a file watcher.
  const temp = path + "." + randomUUID() + ".tmp";
  writeFileSync(temp, bytes, { flag: "wx" });
  try {
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

export function buildProject(service, bytes) {
  const { id, version } = service.manifest;
  directory("dist");
  const file = join("dist", id + "-" + version + ".streamer.json");
  writeArtifact(file, bytes);
  return (
    file +
    " (" +
    bytes.length +
    " bytes) SHA-256 " +
    createHash("sha256").update(bytes).digest("hex")
  );
}

export function prepareContribution(service, bytes, { marketplace, update }) {
  const { id, version, author, category } = service.manifest;
  if (author === "Your name")
    throw new Error("Set the author in manifest.json before publishing.");
  const root = marketplace ?? join("dist", "contribution");
  const plugins = join(root, "plugins");
  const community = join(plugins, "community");
  if (marketplace === undefined) {
    for (const dir of [root, plugins, community]) directory(dir);
  } else if (
    !lstatSync(plugins).isDirectory() ||
    !lstatSync(community).isDirectory()
  ) {
    throw new Error("Expected a marketplace checkout with plugins/community.");
  }
  const target = join(community, id + ".streamer.json");
  if (lstatSync(target, { throwIfNoEntry: false })) {
    const previous = parsePackage(readJson(target)).manifest;
    const newer =
      version.localeCompare(previous.version, "en", { numeric: true }) > 0;
    if (previous.id !== id || previous.category !== category || !newer) {
      if (previous.id === id && readFileSync(target).equals(bytes))
        return target;
      throw new Error(
        "Refusing to overwrite an unrelated service or reuse an existing version.",
      );
    }
    if (marketplace !== undefined && !update)
      throw new Error(
        "Review the existing contribution and pass --update to replace it.",
      );
  } else {
    writeFileSync(target, bytes, { flag: "wx" });
    return target;
  }
  writeArtifact(target, bytes);
  return target;
}
