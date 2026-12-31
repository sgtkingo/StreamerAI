import {
  accessSync,
  constants,
  existsSync,
  readdirSync,
  statSync,
} from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import type { LocalAgentName } from "./local-agent-host.js";

// GUI processes often inherit a different PATH than the user's login shell.
// Resolve native binaries directly, including npm's Windows shims. Never run
// cmd.exe, a PowerShell shim or shell input supplied by the UI.
export function cliExecutable(name: LocalAgentName, file: string) {
  if (!isAbsolute(file) || file.startsWith("\\\\") || file.startsWith("//"))
    return;
  const windows = process.platform === "win32";
  const binary = windows ? name + ".exe" : name;
  if (windows && basename(file).toLowerCase() === name + ".cmd") {
    return existsSync(file) ? npmExecutable(name, dirname(file)) : undefined;
  }
  if (
    windows
      ? basename(file).toLowerCase() !== binary
      : basename(file) !== binary
  )
    return;
  try {
    accessSync(file, constants.X_OK);
    if (statSync(file).isFile()) return file;
  } catch {
    /* Missing or inaccessible. */
  }
}

function npmExecutable(
  name: LocalAgentName,
  folder: string,
): string | undefined {
  const modules = join(folder, "node_modules");
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  if (name === "claude")
    return (
      cliExecutable(
        name,
        join(modules, "@anthropic-ai", "claude-code", "vendor", "claude.exe"),
      ) ??
      cliExecutable(
        name,
        join(
          modules,
          "@anthropic-ai",
          "claude-code",
          "node_modules",
          "@anthropic-ai",
          "claude-code-win32-" + arch,
          "claude.exe",
        ),
      )
    );
  const root = join(modules, "@openai", "codex");
  const vendor = join(
    "vendor",
    (arch === "arm64" ? "aarch64" : "x86_64") + "-pc-windows-msvc",
    "codex",
    "codex.exe",
  );
  return (
    cliExecutable(
      name,
      join(root, "node_modules", "@openai", "codex-win32-" + arch, vendor),
    ) ?? cliExecutable(name, join(root, vendor))
  );
}

export function findCli(name: LocalAgentName, env = process.env) {
  const override =
    env[
      name === "codex"
        ? "STREAMERAI_CODEX_COMMAND"
        : "STREAMERAI_CLAUDE_COMMAND"
    ];
  if (override) return cliExecutable(name, override) ?? override;
  const home = env.USERPROFILE || env.HOME;
  const windows = process.platform === "win32";
  const binary = windows ? name + ".exe" : name;
  const folders = [
    ...(home ? [join(home, ".local", "bin"), join(home, ".bun", "bin")] : []),
    ...(env.PATH ?? "")
      .split(delimiter)
      .map((p) => p.trim().replace(/^"|"$/g, "")),
    ...(windows && env.APPDATA ? [join(env.APPDATA, "npm")] : []),
    ...(!windows ? ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] : []),
  ];
  for (const folder of new Set(folders)) {
    if (!isAbsolute(folder) || folder.startsWith("\\\\")) continue;
    const exe =
      cliExecutable(name, join(folder, binary)) ??
      (windows && cliExecutable(name, join(folder, name + ".cmd")));
    if (exe) return exe;
  }
  if (!home) return;
  const os = windows
    ? "windows"
    : process.platform === "darwin"
      ? "macos"
      : "linux";
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  for (const editor of [".vscode", ".vscode-insiders", ".cursor"]) {
    const root = join(home, editor, "extensions");
    const prefix =
      name === "codex" ? "openai.chatgpt-" : "anthropic.claude-code-";
    try {
      const versions = readdirSync(root)
        .filter((v) => v.startsWith(prefix))
        .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
      for (const version of versions) {
        const exe = cliExecutable(
          name,
          join(
            root,
            version,
            name === "codex"
              ? join("bin", os + "-" + arch)
              : "resources/native-binary",
            binary,
          ),
        );
        if (exe) return exe;
      }
    } catch {
      /* Editor not installed. */
    }
  }
}
