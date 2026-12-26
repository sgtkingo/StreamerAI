import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (
  args.some((arg) => !["--cpu", "--gpu", "--check"].includes(arg)) ||
  (args.includes("--cpu") && args.includes("--gpu"))
) {
  console.error("Usage: node scripts/docker-up.mjs [--cpu | --gpu] [--check]");
  process.exit(1);
}
const compose = ["compose", "-f", "compose.yaml"];
function docker(command, capture = false) {
  const result = spawnSync("docker", command, {
    cwd,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
}

const check = args.includes("--check");
if (!check) docker([...compose, "build"]);
if (!args.includes("--cpu")) {
  const config = JSON.parse(
    docker([...compose, "config", "--format", "json"], true),
  );
  const image = config.services.server.image ?? config.name + "-server";
  docker(["image", "inspect", "--format", "{{.Id}}", image], true);
  // Probe the actual Docker daemon, including remote hosts and Docker Desktop.
  const probe = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--pull=never",
      "--network",
      "none",
      "--read-only",
      "--gpus",
      "all",
      "--entrypoint",
      "nvidia-smi",
      image,
      "--query-gpu=name,memory.total",
      "--format=csv,noheader",
      "-i",
      "0",
    ],
    { cwd, encoding: "utf8", timeout: 30000 },
  );
  if (probe.status === 0 && probe.stdout.trim()) {
    console.log("NVIDIA GPU available:", probe.stdout.trim());
    compose.push("-f", "compose.cuda.yaml");
  } else {
    console.warn(
      "Docker could not access an NVIDIA GPU.",
      probe.error?.message ?? probe.stderr.trim(),
    );
    if (args.includes("--gpu")) process.exit(1);
  }
}
docker([...compose, "config", "--quiet"]);
console.log("Selected configuration:", compose.join(" "));
if (!check) docker([...compose, "up", "--no-build", "-d"]);
