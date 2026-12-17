import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export const warpInstaller = {
  url: "https://downloads.cloudflareclient.com/v1/download/windows/version/2026.9.4083.0",
  bytes: 68591616,
  sha256: "886a97433afffe0233ea61cff18d6893ebe1586df5a67db5d8075385db1e2c5e",
};
export function validTeam(team: unknown): team is string {
  return (
    typeof team === "string" &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team)
  );
}
export async function downloadWarp(directory: string, fetcher: typeof fetch) {
  const response = await fetcher(warpInstaller.url, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok || !response.body) throw Error("Download unavailable");
  const folder = await mkdtemp(join(directory, "streamerai-warp-"));
  const file = join(folder, "Cloudflare_WARP.msi");
  const hash = createHash("sha256");
  let size = 0;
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
// Never resolve an executable via PATH or pass an invitation to a shell.
const cli =
  process.platform === "linux"
    ? "/usr/bin/warp-cli"
    : join(
        process.env.ProgramFiles ?? "C:\\Program Files",
        "Cloudflare",
        "Cloudflare WARP",
        "warp-cli.exe",
      );

async function runCli(args: string[], timeout = 5000) {
  const command = promisify(execFile)(cli, args, {
    windowsHide: true,
    timeout,
    maxBuffer: 64 * 1024,
  });
  // An interactive prompt (e.g. first-run terms) needs the official app.
  command.child.stdin?.end();
  return (await command).stdout;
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

export async function readWarpStatus() {
  try {
    return parseWarpStatus(await runCli(["--json", "status"]));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? "missing"
      : "unknown";
  }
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

export async function inspectWarp(team?: string) {
  const platform = process.platform;
  const supported = platform === "win32" || platform === "linux";
  const status = supported ? await readWarpStatus() : "unknown";
  const manager =
    platform === "linux" && status === "missing"
      ? linuxPackageManager(
          await readFile("/etc/os-release", "utf8").catch(() => ""),
        )
      : undefined;
  const registration =
    team && supported && status !== "missing"
      ? await readWarpRegistration(team)
      : "unknown";
  return { platform, status, registration, manager } as const;
}

export async function enrollWarp(team: string, run = runCli) {
  if ((await readWarpRegistration(team, run)) !== "none")
    throw Error("Check the existing Cloudflare registration.");
  await run(["registration", "new", team], 120000);
}

export async function connectWarp(team: string, run = runCli) {
  if ((await readWarpRegistration(team, run)) !== "match")
    throw Error("Check the Cloudflare organization.");
  await run(["connect"]);
}
