import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parsePackage } from "@streamer-ai/sdk";

const bin = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
function sandbox(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), "streamer-cli-"));
  t.after(() => temp.remove());
  return temp.path;
}

function run(cwd, args, expected = 0) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(
    result.status,
    expected,
    result.error?.message ?? result.stderr + result.stdout,
  );
  return expected === 0 ? result.stdout : result.stderr;
}
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const save = (file, value) => writeFileSync(file, JSON.stringify(value));
const digest = (value) => createHash("sha256").update(value).digest("hex");

test("scaffold a real offline pack and prepare deterministic community files", (t) => {
  const root = sandbox(t);
  const dir = join(root, "river");
  run(root, ["create", "river", "--author", "River Films"]);
  run(dir, ["validate"]);
  run(dir, ["test"]);
  run(dir, ["dev", "--once"]);
  const file = join(dir, "dist", "river-1.0.0.streamer.json");
  const artifact = readFileSync(file);
  const service = parsePackage(json(file));
  assert.equal(service.manifest.author, "River Films");
  assert.equal(service.adapter.type, "subtitle-pack");
  assert.match(service.adapter.tracks[0].content, /Water/);
  assert.ok(run(dir, ["build"]).includes(digest(artifact)));
  assert.match(run(dir, ["publish"]), /No files were uploaded/);
  const path = join("plugins", "community", "river.streamer.json");
  assert.deepEqual(
    readFileSync(join(dir, "dist", "contribution", path)),
    artifact,
  );
  const market = join(root, "market");
  mkdirSync(join(market, "plugins", "community"), { recursive: true });
  const args = ["publish", "--marketplace", market];
  run(dir, args);
  const target = join(market, path);
  assert.deepEqual(readFileSync(target), artifact);
  const manifest = join(dir, "manifest.json");
  save(manifest, { ...json(manifest), author: "Another author" });
  assert.match(run(dir, [...args, "--update"], 1), /reuse/);
  assert.deepEqual(readFileSync(target), artifact);
  save(manifest, { ...json(manifest), version: "1.10.0" });
  assert.match(run(dir, args, 1), /--update/);
  run(dir, [...args, "--update"]);
  assert.equal(json(target).manifest.version, "1.10.0");
  save(manifest, { ...json(manifest), version: "1.2.0" });
  assert.match(run(dir, [...args, "--update"], 1), /reuse/);
});

test("reject unsafe project names and unsupported categories, without clobbering source", (t) => {
  const root = sandbox(t);
  for (const args of [
    ["create", "sub/service"],
    ["create", "."],
    ["create", "webshare"],
    ["create", "hellspy", "--category", "media"],
    ["create", "river", "--category", "agent"],
    ["create", "river", "--endpoint", "http://localhost:9000"],
    ["create", "river", "--category", "metadata"],
    ["create", "river", "--publisher", "official"],
  ])
    run(root, args, 1);
  const dir = join(root, "river");
  assert.equal(existsSync(dir), false);
  run(root, ["create", "river"]);
  run(root, ["create", "river", "--author", "Different"], 1);
  assert.match(run(dir, ["publish"], 1), /author/);
  const file = join(dir, "manifest.json");
  save(file, { ...json(file), entry: "index.js" });
  assert.match(run(dir, ["validate"], 1), /manifest fields/);
  writeFileSync(file, "{");
  assert.match(run(dir, ["build"], 1), /UTF-8 JSON/);
});

test("builds reviewed media declarations without accepting a custom endpoint", (t) => {
  const dir = sandbox(t);
  const manifest = {
    schemaVersion: 1,
    sdkVersion: 1,
    id: "hellspy",
    name: "Hellspy",
    version: "1.0.0",
    author: "StreamerAI community",
    description: "Search Hellspy.",
    category: "media",
    permissions: { origins: ["https://api.hellspy.to"] },
  };
  const adapter = {
    type: "media-service",
    protocol: "hellspy-v1",
    searchLimit: 64,
    downloads: false,
    siblingSubtitles: false,
  };
  save(join(dir, "manifest.json"), manifest);
  save(join(dir, "adapter.json"), adapter);
  run(dir, ["validate"]);
  run(dir, ["test"]);
  assert.match(
    run(dir, ["test", "--health-response", "health.json"], 1),
    /HTTP/,
  );
  run(dir, ["build"]);
  assert.deepEqual(json(join(dir, "dist", "hellspy-1.0.0.streamer.json")), {
    manifest,
    adapter,
  });
  save(join(dir, "adapter.json"), {
    type: "http-json",
    endpoint: "https://api.hellspy.to/",
  });
  run(dir, ["publish"], 1);
});

test("cue smoke test rejects empty intervals and checks WebVTT", (t) => {
  const root = sandbox(t);
  run(root, ["create", "captions"]);
  const dir = join(root, "captions");
  const file = join(dir, "adapter.json");
  const input = json(file);
  const [track] = input.tracks;
  track.format = "vtt";
  save(file, input);
  assert.match(run(dir, ["test"], 1), /WEBVTT/);
  track.content = "WEBVTT\n\n00:04.000 --> 00:01.000\nMusic\n";
  save(file, input);
  assert.match(run(dir, ["build"], 1), /cue/);
  track.content = "WEBVTT\n\n00:00.000 --> 00:01.000\nMusic\n";
  save(file, input);
  run(dir, ["test"]);
  symlinkSync(root, join(dir, "dist"), "junction");
  assert.match(run(dir, ["build"], 1), /symlinks/);
});

for (const category of ["metadata", "subtitle"]) {
  test(
    "HTTP " + category + " starter handles health, lookup and item details",
    async (t) => {
      const root = sandbox(t);
      const dir = join(root, "river");
      const endpoint = "https://films.example/v1";
      run(root, [
        "create",
        "river",
        "--category",
        category,
        "--endpoint",
        endpoint,
        "--author",
        "River Films",
      ]);
      const worker = (await import(pathToFileURL(join(dir, "worker.mjs"))))
        .default;
      const call = async (operation, request) => {
        const result = await worker.fetch(
          new Request(endpoint, {
            method: "POST",
            body: JSON.stringify({
              schemaVersion: 1,
              locale: "en",
              operation,
              request,
            }),
          }),
        );
        assert.equal(result.status, 200);
        return result.json();
      };
      const health = await call("health", {});
      const captured = join(dir, "health.json");
      save(captured, health);
      const check = ["test", "--health-response", captured];
      run(dir, check);
      save(captured, { ...health, connectorVersion: "0.1.0" });
      run(dir, check, 1);
      const search =
        category === "subtitle"
          ? { kind: "movie", title: "River", languages: ["en"] }
          : { query: "river" };
      const [item] = await call("search", search);
      assert.equal(item.ref.providerId, "river");
      assert.equal(item.provenance.connectorVersion, health.connectorVersion);
      const details = await call(
        category === "subtitle" ? "fetch" : "getTitle",
        item.ref,
      );
      if (category === "subtitle")
        assert.equal(details.checksumSha256, digest(details.content));
      else assert.equal(details.title, "River");
      run(dir, ["build"]);
      const pkg = parsePackage(
        json(join(dir, "dist", "river-1.0.0.streamer.json")),
      );
      assert.equal(pkg.adapter.endpoint, endpoint);
      assert.deepEqual(pkg.manifest.permissions.origins, [
        "https://films.example",
      ]);
      save(join(dir, "adapter.json"), {
        ...pkg.adapter,
        endpoint: "https://other.example",
      });
      run(dir, ["validate"], 1);
    },
  );
}

test(
  "dev watches edits and replaces the local artifact",
  { timeout: 15000 },
  async (t) => {
    const root = sandbox(t);
    run(root, ["create", "watch-me"]);
    const dir = join(root, "watch-me");
    const source = join(dir, "manifest.json");
    const artifact = join(dir, "dist", "watch-me-1.0.0.streamer.json");
    const child = spawn(process.execPath, [bin, "dev"], {
      cwd: dir,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = new Promise((resolve) => child.once("close", resolve));
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("dev failed to rebuild")),
          8000,
        );
        child.once("close", () => clearTimeout(timer));
        child.once("error", reject);
        child.stderr.on("data", (chunk) => reject(new Error(chunk.toString())));
        let edits = 0;
        child.stdout.on("data", (chunk) => {
          if (!chunk.toString().includes("SHA-256")) return;
          if (edits++ === 0) save(source, { ...json(source), name: "Changed" });
          else resolve();
        });
      });
      assert.equal(json(artifact).manifest.name, "Changed");
    } finally {
      child.kill();
      await closed;
    }
  },
);
