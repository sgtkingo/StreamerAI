import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";
import process from "node:process";

export const defaults = [8443, 4400, 8444];
export function networkText(ports) {
  if (
    ports.length !== 3 ||
    new Set(ports).size !== 3 ||
    ports.some((p) => !Number.isInteger(p) || p < 1024 || p > 65535)
  )
    throw Error("Choose three distinct ports from 1024 to 65535");
  const [https, api, tunnel] = ports;
  return (
    "STREAMERAI_HTTPS_PORT=" +
    https +
    "\nSTREAMERAI_PORT=" +
    api +
    "\nSTREAMERAI_TUNNEL_PORT=" +
    tunnel +
    "\nSTREAMERAI_WEB_ORIGIN=https://localhost:" +
    https +
    "\n"
  );
}
export function readPorts(file) {
  const raw = readFileSync(file, "utf8").replaceAll("\r", "");
  const ports = raw
    .trim()
    .split("\n")
    .slice(0, 3)
    .map((line) => Number(line.split("=")[1]));
  if (networkText(ports) !== raw) throw Error("Invalid network.env");
  return ports;
}
async function available(port, host) {
  return new Promise((resolve) => {
    const s = createServer();
    s.once("error", (err) =>
      resolve(
        host === "::1" && ["EAFNOSUPPORT", "EADDRNOTAVAIL"].includes(err.code),
      ),
    );
    s.listen({ port, host, exclusive: true }, () =>
      s.close(() => resolve(true)),
    );
  });
}
export async function choosePorts(probe = available) {
  const ports = [];
  for (let i = 0; i < 3; i++) {
    let port = defaults[i];
    for (let n = 0; n < 128; n++) {
      if (
        !ports.includes(port) &&
        !defaults.some((p, j) => j !== i && p === port) &&
        (await probe(port, "127.0.0.1")) &&
        (i !== 0 || (await probe(port, "::1")))
      )
        break;
      if (n === 127) throw Error("No free local port found");
      port = [9443, 4401, 9444][i] + n;
    }
    ports.push(port);
  }
  return ports;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const file = process.argv[2];
  if (!existsSync(file)) {
    const selected = await choosePorts();
    writeFileSync(file, networkText(selected), {
      flag: "wx",
      mode: 0o644,
    });
    defaults.forEach((value, i) => {
      if (selected[i] !== value)
        process.stdout.write(
          "Port " +
            value +
            " unavailable. Using " +
            selected[i] +
            " instead.\n",
        );
    });
  }
  const [https, api, tunnel] = readPorts(file);
  process.stdout.write(
    "Local HTTPS: https://localhost:" +
      https +
      "  API: " +
      api +
      "  Tunnel: " +
      tunnel +
      "\n",
  );
}
