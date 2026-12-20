import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, lstatSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type {
  BuiltinInferenceStatus,
  InferenceBackend,
} from "@streamer-ai/contracts";

export const BUILD = "b13368";
type Job = NonNullable<BuiltinInferenceStatus["job"]>;
interface Asset {
  url: string;
  bytes: number;
  sha256: string;
}
function archive(name: string, bytes: number, sha256: string): Asset {
  return {
    url:
      "https://github.com/ggml-org/llama.cpp/releases/download/" +
      BUILD +
      "/" +
      name,
    bytes,
    sha256,
  };
}
export const runtimes: Partial<Record<InferenceBackend, Asset[]>> =
  process.arch !== "x64"
    ? {}
    : process.platform === "win32"
      ? {
          cpu: [
            archive(
              "llama-b13368-bin-win-cpu-x64.zip",
              27446602,
              "6ddc1b22f4d41c191097cb1474e6ccc64d76f006c2b178cb04c61e64cddc103f",
            ),
          ],
          cuda: [
            archive(
              "llama-b13368-bin-win-cuda-12.4-x64.zip",
              389543210,
              "3295675782a69300436556f588fc56c3bd09200c6c9a259aca1114c0bcd56654",
            ),
            archive(
              "cudart-llama-bin-win-cuda-12.4-x64.zip",
              391443627,
              "8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6",
            ),
          ],
          vulkan: [
            archive(
              "llama-b13368-bin-win-vulkan-x64.zip",
              30696248,
              "77549767d85ad0fa04d8c5823394baad7b24ee032e2f444b065c65d51e125a07",
            ),
          ],
        }
      : process.platform === "linux"
        ? {
            cpu: [
              archive(
                "llama-b13368-bin-ubuntu-x64.tar.gz",
                24501903,
                "20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83",
              ),
            ],
            cuda: [
              archive(
                "llama-b13368-bin-ubuntu-cuda-12.8-x64.tar.gz",
                242645820,
                "ded84158a9ea5af84349398dee449a17ab266584a2aa77ddfd1cf8dd7729cf82",
              ),
              archive(
                "cudart-llama-b13368-bin-ubuntu-cuda-12.8-x64.tar.gz",
                594379620,
                "c9bd3c9415eecbd5295e160845264d153e6715977be83b3469130d2900f5bc22",
              ),
            ],
          }
        : {};
export const pinned = [
  {
    id: "qwen3.5-4b",
    label: "Qwen3.5 4B · Q4_K_M",
    url: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf",
    bytes: 2740937888,
    sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
  },
  {
    id: "qwen3-8b",
    label: "Qwen3 8B · Q4_K_M",
    url: "https://huggingface.co/Qwen/Qwen3-8B-GGUF/resolve/7c41481f57cb95916b40956ab2f0b139b296d974/Qwen3-8B-Q4_K_M.gguf",
    bytes: 5027783488,
    sha256: "d98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785",
  },
  {
    id: "qwen3.5-2b",
    label: "Qwen3.5 2B · Q4_K_M",
    url: "https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/Qwen3.5-2B-Q4_K_M.gguf",
    bytes: 1280835840,
    sha256: "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223",
  },
];

export function regular(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return stat?.isFile() ? stat : null;
}
export function runtimeDir(root: string, backend: InferenceBackend) {
  return join(root, [BUILD, process.platform, process.arch, backend].join("-"));
}
export function executable(root: string, backend: InferenceBackend) {
  return join(
    runtimeDir(root, backend),
    process.platform === "win32" ? "llama-server.exe" : "llama-server",
  );
}

export async function download(
  asset: Asset,
  path: string,
  job: Pick<Job, "stage" | "received">,
  signal: AbortSignal,
) {
  job.stage = "downloading";
  let url = new URL(asset.url);
  // Only release artifacts and the pinned model repositories can redirect.
  for (let i = 0; i < 6; i++) {
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      !(
        [
          "github.com",
          "release-assets.githubusercontent.com",
          "huggingface.co",
        ].includes(url.hostname) || url.hostname.endsWith(".hf.co")
      )
    )
      throw Error("Invalid download origin");
    const response = await fetch(url, { signal, redirect: "manual" });
    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.has("location")
    ) {
      await response.body?.cancel();
      url = new URL(response.headers.get("location")!, url);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw Error("Download failed");
    }
    const hash = createHash("sha256");
    let bytes = 0;
    await pipeline(
      response.body,
      async function* (chunks: AsyncIterable<Uint8Array>) {
        for await (const chunk of chunks) {
          bytes += chunk.byteLength;
          if (bytes > asset.bytes) throw Error("Unexpected size");
          job.received += chunk.byteLength;
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(path, { flags: "wx", mode: 0o600 }),
      { signal },
    );
    if (bytes !== asset.bytes || hash.digest("hex") !== asset.sha256)
      throw Error("Invalid checksum");
    return;
  }
  throw Error("Too many redirects");
}

export async function installAssets(
  root: string,
  job: Job,
  signal: AbortSignal,
) {
  const packages = runtimes[job.backend];
  if (!packages) throw Error("Unsupported platform");
  const model = pinned.find((m) => m.id === job.model);
  const file = join(root, "models", job.model + ".gguf");
  await mkdir(join(root, "models"), { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(root, ".install-"));
  try {
    if (!regular(executable(root, job.backend))) {
      const unpack = join(stage, "runtime");
      await mkdir(unpack);
      for (const [index, asset] of packages.entries()) {
        if (job.received + asset.bytes > job.total)
          throw Error("Download changed");
        const path = join(stage, String(index));
        await download(asset, path, job, signal);
        job.stage = "installing";
        const win = process.platform === "win32";
        await promisify(execFile)(
          win
            ? join(process.env.SystemRoot!, "System32", "tar.exe")
            : "/bin/tar",
          [
            win ? "-xf" : "-xzf",
            path,
            "-C",
            unpack,
            ...(win ? [] : ["--strip-components=1"]),
          ],
          { signal, windowsHide: true, timeout: 120000 },
        );
      }
      signal.throwIfAborted();
      await rename(unpack, runtimeDir(root, job.backend));
    }
    if (model && !regular(file)) {
      if (job.received + model.bytes > job.total)
        throw Error("Download changed");
      const path = join(stage, "model");
      await download(model, path, job, signal);
      signal.throwIfAborted();
      await rename(path, file);
    } else if (model) {
      job.stage = "checking";
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(file, { signal }))
        hash.update(chunk);
      if (hash.digest("hex") !== model.sha256) throw Error("Invalid checksum");
    }
    if (!regular(file) || !regular(executable(root, job.backend)))
      throw Error("Missing file");
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}
