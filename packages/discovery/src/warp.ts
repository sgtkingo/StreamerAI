import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export function validWarpTeam(team: unknown): team is string {
  return (
    typeof team === "string" &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team)
  );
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

export async function runWarpCli(
  args: string[],
  timeout = 5000,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (process.platform !== "win32" && process.platform !== "linux")
    throw Error("Unsupported platform");
  const command = promisify(execFile)(cli, args, {
    windowsHide: true,
    signal,
    timeout,
    maxBuffer: 64 * 1024,
  });
  // An interactive prompt (e.g. first-run terms) needs the official app.
  command.child.stdin?.end();
  return (await command).stdout;
}

// Only the short organization slug may leave the CLI integration.
export async function registeredWarpTeam(
  run = runWarpCli,
): Promise<string | undefined> {
  try {
    const data = JSON.parse(
      await run(["--json", "registration", "show"], 2500),
    );
    const name = data?.account?.organization;
    if (typeof name === "string" && validWarpTeam(name.toLowerCase()))
      return name.toLowerCase();
  } catch {
    // Registration can be absent, inaccessible to the service, or interactive.
  }
}
