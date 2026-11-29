import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { downloadComponent } from "./components.mjs";

// Only reviewed, immutable upstream binaries/source are used in installed releases.
const commit = "2eeeba56e9edd762b4b38467bab96c2517163158";
const output = path.resolve(process.argv[2] ?? "dist/speech-runtime");
const cache = path.resolve("dist/speech-build");
mkdirSync(output, { recursive: true });
mkdirSync(cache, { recursive: true });
function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.status !== 0)
    throw new Error(`${command} failed: ${result.stderr ?? result.error}`);
  return result.stdout.trim();
}
if (process.platform === "win32" && process.arch === "x64") {
  const archive = await downloadComponent(
    {
      id: "whisper-v1-8-3-x64",
      type: "zip",
      url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.3/whisper-bin-x64.zip",
      bytes: 3968674,
      sha256:
        "d824b1e37599f882b396e73f1ee0bfd5d0529f700314c48311dcbd00b803321d",
    },
    cache,
  );
  const members = run("tar", ["-tf", archive]).split(/\r?\n/);
  if (
    members.some(
      (name) =>
        name.startsWith("/") ||
        name.includes("\\") ||
        name.split("/").some((part) => part === ".." || part.includes(":")),
    )
  )
    throw new Error("Unsafe speech archive");
  const extracted = path.join(cache, "windows");
  mkdirSync(extracted, { recursive: true });
  run("tar", ["-xf", archive, "-C", extracted]);
  const files = readdirSync(extracted, { recursive: true }).map((file) =>
    path.join(extracted, file),
  );
  const executable = files.find(
    (file) => path.basename(file) === "whisper-cli.exe",
  );
  if (!executable) throw new Error("Speech runtime missing whisper-cli.exe");
  copyFileSync(executable, path.join(output, "whisper-cli.exe"));
  for (const file of files.filter((file) => file.endsWith(".dll")))
    copyFileSync(file, path.join(output, path.basename(file)));
} else if (process.platform === "linux") {
  const source = path.join(cache, "source");
  if (!readdirSync(cache).includes("source"))
    run("git", [
      "clone",
      "--depth",
      "1",
      "--branch",
      "v1.8.3",
      "https://github.com/ggml-org/whisper.cpp.git",
      source,
    ]);
  if (run("git", ["rev-parse", "HEAD"], source) !== commit)
    throw new Error("Speech source commit mismatch");
  const build = path.join(cache, "build");
  run("cmake", [
    "-S",
    source,
    "-B",
    build,
    "-DCMAKE_BUILD_TYPE=Release",
    "-DBUILD_SHARED_LIBS=OFF",
    "-DGGML_NATIVE=OFF",
    "-DGGML_OPENMP=OFF",
    "-DWHISPER_BUILD_TESTS=OFF",
  ]);
  run("cmake", [
    "--build",
    build,
    "--config",
    "Release",
    "--target",
    "whisper-cli",
    "-j",
    "2",
  ]);
  copyFileSync(
    path.join(build, "bin/whisper-cli"),
    path.join(output, "whisper-cli"),
  );
} else throw new Error("Build speech runtime on Windows x64 or Linux.");
const license = await fetch(
  `https://raw.githubusercontent.com/ggml-org/whisper.cpp/${commit}/LICENSE`,
);
if (!license.ok) throw new Error("Speech license download failed");
const { writeFileSync } = await import("node:fs");
writeFileSync(path.join(output, "LICENSE.txt"), await license.text());
console.log(`Speech runtime ready: ${output}`);
