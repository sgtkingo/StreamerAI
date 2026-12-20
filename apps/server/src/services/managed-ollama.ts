import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { createZstdDecompress } from "node:zlib";
import {
  ollamaModelDownload,
  type AgentDownload,
  type AgentFamily,
} from "@streamer-ai/contracts";
import { download, regular } from "./inference-assets.js";
import { SERVER_OLLAMA_ORIGIN } from "./ollama-setup.js";

const version = "0.40.14";
const windows = process.platform === "win32";
const archive = windows
  ? {
      name: "ollama-windows-amd64.zip",
      bytes: 1601954968,
      sha256:
        "65d68cade6cf6375f398b518224f8c8a15e062387f38cf477abfc848de7e7e29",
    }
  : {
      name: "ollama-linux-amd64.tar.zst",
      bytes: 1525335029,
      sha256:
        "993e83d08c3d13d17c55009a3e2664c8a25445e644aec3a68bef5abb6abce67d",
    };

// A private, unprivileged portable runtime. Never run a PATH-discovered
// installer, change a system service or download to a user-supplied URL.
export class ManagedOllama {
  private child?: ChildProcess;
  get owned() {
    return !!this.child;
  }
  private readonly dir: string;
  private readonly binary: string;
  constructor(private readonly root: string) {
    this.dir = join(root, "ollama-" + version);
    this.binary = join(this.dir, windows ? "ollama.exe" : "bin/ollama");
  }
  private async install(
    signal: AbortSignal,
    model: AgentFamily["ollama"],
    confirm: (downloads: AgentDownload[]) => Promise<void>,
  ) {
    if (
      process.arch !== "x64" ||
      !["linux", "win32"].includes(process.platform)
    )
      throw Error("Unsupported platform");
    if (regular(this.binary)) return false;
    // A fresh private store needs both downloads. Check existing stores via
    // /api/tags after startup before asking for a missing model.
    const newStore = !existsSync(join(this.root, "ollama-models"));
    await confirm([
      {
        action: "Install and start a private Ollama " + version + " service",
        bytes: archive.bytes,
      },
      ...(newStore ? [ollamaModelDownload(model)] : []),
    ]);
    signal.throwIfAborted();
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const stage = await mkdtemp(join(this.root, ".ollama-"));
    try {
      const path = join(stage, archive.name);
      await download(
        {
          ...archive,
          url:
            "https://github.com/ollama/ollama/releases/download/v" +
            version +
            "/" +
            archive.name,
        },
        path,
        { received: 0, stage: "downloading" },
        signal,
      );
      const dest = join(stage, "runtime");
      await mkdir(dest);
      const tar = join(stage, "runtime.tar");
      if (!windows)
        await pipeline(
          createReadStream(path),
          createZstdDecompress(),
          createWriteStream(tar, { flags: "wx" }),
          { signal },
        );
      await promisify(execFile)(
        windows
          ? join(process.env.SystemRoot!, "System32", "tar.exe")
          : "/bin/tar",
        ["-xf", windows ? path : tar, "-C", dest],
        { signal, windowsHide: true, timeout: 180000 },
      );
      if (!regular(join(dest, windows ? "ollama.exe" : "bin/ollama")))
        throw Error("Missing Ollama");
      signal.throwIfAborted();
      await rename(dest, this.dir);
      return newStore;
    } finally {
      await rm(stage, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  private async models(signal: AbortSignal) {
    try {
      const result = await fetch(SERVER_OLLAMA_ORIGIN + "/api/tags", {
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
      });
      if (!result.ok) return null;
      const body = (await result.json()) as {
        models?: Array<{ name: string }>;
      };
      return Array.isArray(body.models) ? body.models.map((m) => m.name) : null;
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }
  private start() {
    if (this.child) return;
    const child = spawn(this.binary, ["serve"], {
      cwd: this.dir,
      stdio: "ignore",
      windowsHide: true,
      env: {
        ...Object.fromEntries(
          [
            "PATH",
            "SystemRoot",
            "HOME",
            "USERPROFILE",
            "LOCALAPPDATA",
            "TEMP",
            "TMP",
            "LD_LIBRARY_PATH",
            "CUDA_VISIBLE_DEVICES",
          ].map((name) => [name, process.env[name]]),
        ),
        OLLAMA_HOST: "127.0.0.1:11434",
        OLLAMA_NO_CLOUD: "1",
        OLLAMA_MODELS: join(this.root, "ollama-models"),
      },
    });
    this.child = child;
    const clear = () => {
      if (this.child === child) this.child = undefined;
    };
    child.once("error", clear);
    child.once("exit", clear);
  }
  async restore(signal: AbortSignal) {
    if (regular(this.binary) && !(await this.models(signal)) && !signal.aborted)
      this.start();
  }
  async prepare(
    model: AgentFamily["ollama"],
    signal: AbortSignal,
    notify: (message: string) => void,
    confirm: (downloads: AgentDownload[]) => Promise<void>,
  ) {
    let models = await this.models(signal);
    let modelApproved = false;
    if (!models) {
      notify("Preparing the private Ollama runtime on this server…");
      modelApproved = await this.install(signal, model, confirm);
      signal.throwIfAborted();
      this.start();
      for (let i = 0; i < 60 && !models && this.child; i++) {
        await delay(500, undefined, { signal });
        models = await this.models(signal);
      }
    }
    if (!models) throw Error("Ollama unavailable");
    if (!models.includes(model)) {
      if (!modelApproved) await confirm([ollamaModelDownload(model)]);
      signal.throwIfAborted();
      notify("Downloading " + model + " in Ollama…");
      const response = await fetch(SERVER_OLLAMA_ORIGIN + "/api/pull", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, stream: false }),
        redirect: "error",
        signal,
      });
      if (
        !response.ok ||
        ((await response.json()) as { status?: string }).status !== "success"
      )
        throw Error("Pull failed");
    }
  }
  close() {
    this.child?.kill();
  }
}
