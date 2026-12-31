import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import process from "node:process";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  choosePorts,
  networkText,
  readPorts,
} from "../../packaging/templates/network.mjs";
import { serviceXml } from "../../packaging/templates/updater.mjs";

test("installed service uses managed ports in preference to old runtime settings", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "streamer-ports-"));
  try {
    const release = path.join(dir, "releases", "0.33.1");
    const state = path.join(dir, "state");
    for (const folder of [
      path.join(release, "app/dist"),
      path.join(release, "service"),
      path.join(state, "keys"),
    ])
      mkdirSync(folder, { recursive: true });
    for (const name of ["start.mjs", "network.mjs"])
      copyFileSync(
        new URL("../../packaging/templates/" + name, import.meta.url),
        path.join(release, "service", name),
      );
    writeFileSync(
      path.join(dir, "network.env"),
      networkText([9443, 4401, 9444]),
    );
    writeFileSync(path.join(state, "keys/master.key"), "fixture");
    writeFileSync(path.join(state, "runtime.env"), "STREAMERAI_PORT=4400\\n");
    writeFileSync(
      path.join(release, "app/dist/start.js"),
      "const env=process.env;console.log([env.STREAMERAI_WEB_ORIGIN,env.STREAMERAI_PORT,env.STREAMERAI_TUNNEL_PORT].join(','))",
    );
    const result = spawnSync(
      process.execPath,
      [path.join(release, "service/start.mjs")],
      {
        windowsHide: true,
        encoding: "utf8",
        env: { ...process.env, STREAMERAI_STATE_ROOT: state },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "https://localhost:9443,4401,9444");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("port selection avoids conflicts including overlapping fallback ranges", async () => {
  const occupied = new Set([8443, 4400, 8444, 9443, 4401]);
  assert.deepEqual(
    await choosePorts(async (port) => !occupied.has(port)),
    [9444, 4402, 9445],
  );
  assert.deepEqual(await choosePorts(async () => true), [8443, 4400, 8444]);
  await assert.rejects(choosePorts(async () => false));
});
test("managed ports survive service regeneration and reject extra environment entries", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "streamer-ports-"));
  try {
    const network = path.join(dir, "network.env");
    const ports = [9443, 4401, 9444];
    for (const invalid of [
      [8443, 4400, 8443],
      [80, 4400, 8444],
      [65536, 4400, 8444],
    ])
      assert.throws(() => networkText(invalid));
    writeFileSync(network, networkText(ports));
    assert.deepEqual(readPorts(network), ports);
    assert.match(
      serviceXml("Gateway", { release: dir, state: dir, network }),
      /--envfile .*network\.env/,
    );
    writeFileSync(network, networkText(ports) + "EXTRA=1\n");
    assert.throws(() => readPorts(network));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
