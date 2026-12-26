import { t } from "./i18n.js";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  runWarpCli as runCli,
  validWarpTeam as validTeam,
} from "@streamer-ai/discovery";
export { validTeam };

export const warpInstaller = {
  url: "https://downloads.cloudflareclient.com/v1/download/windows/version/2026.9.4083.0",
  bytes: 68591616,
  sha256: "886a97433afffe0233ea61cff18d6893ebe1586df5a67db5d8075385db1e2c5e",
};
export async function downloadWarp(
  directory: string,
  fetcher: typeof fetch,
  progress?: (percent: number) => void,
  signal?: AbortSignal,
) {
  const response = await fetcher(warpInstaller.url, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.any([
      AbortSignal.timeout(120000),
      ...(signal ? [signal] : []),
    ]),
  });
  if (!response.ok || !response.body) throw Error(t("Download unavailable"));
  const folder = await mkdtemp(join(directory, "streamerai-warp-"));
  const file = join(folder, "Cloudflare_WARP.msi");
  const hash = createHash("sha256");
  let size = 0;
  let lastPercent = -1;
  try {
    await pipeline(
      Readable.fromWeb(
        response.body as import("node:stream/web").ReadableStream,
      ),
      new Transform({
        transform(chunk: Buffer, _encoding, next) {
          size += chunk.length;
          if (size > warpInstaller.bytes)
            return next(Error("Unexpected installer size"));
          hash.update(chunk);
          const percent = Math.floor((100 * size) / warpInstaller.bytes);
          if (percent !== lastPercent) progress?.(percent);
          lastPercent = percent;
          next(null, chunk);
        },
      }),
      createWriteStream(file, { flags: "wx" }),
    );
    if (
      size !== warpInstaller.bytes ||
      hash.digest("hex") !== warpInstaller.sha256
    )
      throw Error("Invalid installer");
    return file;
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}
export function linuxPackageManager(release: string) {
  const id = /^ID=["']?([a-z0-9_-]+)["']?$/m.exec(release)?.[1];
  if (id === "debian" || id === "ubuntu") return "APT";
  if (id === "rhel" || id === "fedora") return "DNF";
  return undefined;
}

export function parseWarpStatus(stdout: string) {
  // Only expose the connection state to the renderer, never registration details.
  try {
    const { status } = JSON.parse(stdout);
    switch (status) {
      case "Connected":
        return "connected";
      case "Disconnected":
        return "disconnected";
      case "Connecting":
        return "connecting";
      case "Disconnecting":
        return "disconnecting";
      default:
        return "unknown";
    }
  } catch {
    return "unknown";
  }
}

export async function readWarpStatus(run = runCli) {
  try {
    return parseWarpStatus(await run(["--json", "status"]));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? "missing"
      : "unknown";
  }
}

// Prompt once per outage. A cancelled reconnect stays cancelled until
// the tunnel actually comes back, even if the CLI keeps reporting offline.
export function watchWarp(
  active: () => boolean,
  reachable: () => Promise<boolean>,
  reconnect: () => Promise<void>,
  read = readWarpStatus,
) {
  let checking = false;
  let armed = true;
  return setInterval(async () => {
    if (checking || !active()) return;
    checking = true;
    try {
      const status = await read();
      if (!active()) return;
      if (status === "connected") armed = true;
      if (status !== "disconnected" || !armed) return;
      // The saved HTTPS origin may still be reachable over the LAN.
      if ((await reachable()) || !active()) return;
      armed = false;
      await reconnect();
    } finally {
      checking = false;
    }
  }, 10000);
}

type Registration = "none" | "match" | "other" | "unknown";

// A CLI failure alone never proves it is safe to register a new organization.
function missingRegistration(message: string) {
  return /\b(registration[ _-]?missing|missing[ _-]?registration|registration not found)\b/i.test(
    message,
  );
}

export async function readWarpRegistration(
  team: string,
  run = runCli,
): Promise<Registration> {
  if (!validTeam(team)) return "unknown";
  try {
    const output = await run(["--json", "registration", "show"]);
    const data = JSON.parse(output);
    if (typeof data?.account?.organization === "string")
      return data.account.organization.toLowerCase() === team
        ? "match"
        : "other";
    if (data?.account || data?.id) return "other";
    if (missingRegistration(output)) return "none";
  } catch (reason) {
    const error = reason as { stdout?: string; stderr?: string };
    if (
      missingRegistration(error.stdout ?? "") ||
      missingRegistration(error.stderr ?? "")
    )
      return "none";
  }
  return "unknown";
}

export async function inspectWarp(team?: string, run = runCli) {
  const platform = process.platform;
  const supported = platform === "win32" || platform === "linux";
  const status = supported ? await readWarpStatus(run) : "unknown";
  const manager =
    platform === "linux" && status === "missing"
      ? linuxPackageManager(
          await readFile("/etc/os-release", "utf8").catch(() => ""),
        )
      : undefined;
  const registration =
    team && supported && status !== "missing"
      ? await readWarpRegistration(team, run)
      : "unknown";
  return { platform, status, registration, manager } as const;
}

export async function enrollWarp(team: string, run = runCli) {
  if ((await readWarpRegistration(team, run)) !== "none")
    throw Error(t("Check the existing Cloudflare registration."));
  await run(["registration", "new", team], 120000);
}

export async function connectWarp(team: string, run = runCli) {
  if ((await readWarpRegistration(team, run)) !== "match")
    throw Error(t("Check the Cloudflare organization."));
  await run(["connect"]);
}

// Scope the CLI to one panel, including the registration checks before
// enrollment and connection. A cancelled panel must not start another process.
export function warpCommands(signal: AbortSignal, execute = runCli) {
  const run = (args: string[], timeout?: number) => {
    signal.throwIfAborted();
    return execute(args, timeout, signal);
  };
  return {
    inspect: (team?: string) => inspectWarp(team, run),
    connect: (team: string) => connectWarp(team, run),
    enroll: (team: string) => enrollWarp(team, run),
  };
}
