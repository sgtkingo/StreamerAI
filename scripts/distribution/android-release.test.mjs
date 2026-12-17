import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const script = new URL(
  "../../apps/client/scripts/android-release.sh",
  import.meta.url,
);
const bash =
  process.platform === "win32"
    ? join(process.env.ProgramFiles, "Git/bin/bash.exe")
    : "bash";
const central = "https://repo.maven.apache.org/maven2/";
const mirror = "https://maven-central.storage-download.googleapis.com/maven2/";
const rateLimit =
  "Could not GET '" +
  central +
  "com/squareup/javawriter/2.5.0/javawriter-2.5.0.pom'. Received status code 429 from server: Too Many Requests";
const mirrorFlag = "-PstreamerCentralMirror=true";

// Use the real release script with a local wrapper and no network or sleeps.
function run(t, errors, hit = false) {
  const cwd = mkdtempSync(join(tmpdir(), "streamer-android-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  copyFileSync(script, join(cwd, "release.sh"));
  errors.forEach((error, index) =>
    writeFileSync(join(cwd, "error-" + (index + 1)), error + "\n"),
  );
  writeFileSync(
    join(cwd, "gradlew"),
    [
      "#!/usr/bin/env bash",
      'echo "$*" >> calls',
      'file=error-$(wc -l < calls | tr -d " ")',
      'if [[ -f $file ]]; then cat "$file" >&2; exit 17; fi',
    ].join("\n") + "\n",
    { mode: 0o755 },
  );
  const result = spawnSync(
    bash,
    ["-c", 'sleep() { echo "wait $1"; }; source ./release.sh'],
    {
      cwd,
      encoding: "utf8",
      timeout: 15000,
      env: { ...process.env, ANDROID_CACHE_HIT: String(hit) },
    },
  );
  assert.ifError(result.error);
  const calls = readFileSync(join(cwd, "calls"), "utf8").trim().split(/\r?\n/);
  const base =
    "assembleRelease testDebugUnitTest --no-daemon --console=plain --max-workers=2";
  for (const args of calls) assert.ok(args.startsWith(base), args);
  return {
    status: result.status,
    flags: calls.map((args) => args.slice(base.length).trim()),
    output: result.stdout,
  };
}

test("a full cache builds offline and an incomplete cache can fetch missing dependencies", (t) => {
  const offline = run(t, [], true);
  assert.equal(offline.status, 0);
  assert.deepEqual(offline.flags, ["--offline " + mirrorFlag]);
  const partial = run(
    t,
    ["No cached version of x available for offline mode."],
    true,
  );
  assert.equal(partial.status, 0);
  assert.deepEqual(partial.flags, ["--offline " + mirrorFlag, ""]);
});

test("a real Maven Central 429 switches to the mirror on the next attempt", (t) => {
  const result = run(t, [rateLimit]);
  assert.equal(result.status, 0);
  assert.deepEqual(result.flags, ["", mirrorFlag]);
  assert.match(result.output, /wait 10/);
});

test("server errors back off, stop after three attempts and preserve Gradle's exit status", (t) => {
  const result = run(t, [
    rateLimit,
    "Could not HEAD '" +
      mirror +
      "a.jar'. Received status code 503 from server",
    rateLimit,
  ]);
  assert.equal(result.status, 17);
  assert.deepEqual(result.flags, ["", mirrorFlag, ""]);
  assert.match(result.output, /wait 90/);
});

test("never retry compilation, signing or test failures, even after a previous 429", (t) => {
  for (const [failure, hit] of [
    ["Compilation failed at line 429", false],
    ["Keystore password incorrect", true],
    ["Could not GET '" + central + "a.jar'. Received status code 403", false],
    [
      "Could not GET 'https://other.example/maven2/a.jar'. Received status code 429",
      false,
    ],
    ["429 tests completed, 1 failed", false],
  ]) {
    const result = run(t, [failure], hit);
    assert.equal(result.status, 17);
    assert.equal(result.flags.length, 1);
    assert.doesNotMatch(result.output, /wait /);
  }
  const afterRetry = run(t, [rateLimit, "Compilation failed"]);
  assert.equal(afterRetry.status, 17);
  assert.deepEqual(afterRetry.flags, ["", mirrorFlag]);
});
