import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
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
const cli = join(
  process.env.ProgramFiles ?? "C:\\Program Files",
  "Cloudflare",
  "Cloudflare WARP",
  "warp-cli.exe",
);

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
    const { stdout } = await promisify(execFile)(cli, ["--json", "status"], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 64 * 1024,
    });
    return parseWarpStatus(stdout);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? "missing"
      : "unknown";
  }
}

export async function enrollWarp(team: string) {
  if (!validTeam(team)) throw Error("Invalid team");
  await promisify(execFile)(cli, ["registration", "new", team], {
    windowsHide: true,
    timeout: 120000,
  });
}
