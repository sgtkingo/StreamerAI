import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, mkdtemp, open, rename, rm, writeFile } from "node:fs/promises";
import { join, basename, resolve } from "node:path";
import { promisify } from "node:util";
import lock from "./faster-whisper-lock.json" with { type: "json" };

const run = promisify(execFile);
type Asset = (typeof lock.shared)[number];
const platform = process.platform;
const supported =
  process.arch === "x64" && (platform === "win32" || platform === "linux");
const [python, ...native] = platform === "win32" ? lock.win32 : lock.linux;
const wheels = [...lock.shared, ...native];
const assets = [python!, ...wheels, ...lock.model];
const version = createHash("sha256")
  .update(JSON.stringify(assets))
  .digest("hex")
  .slice(0, 16);
const totalBytes = assets.reduce((sum, item) => sum + item.bytes, 0);
const modelBytes = lock.model.reduce((sum, item) => sum + item.bytes, 0);
const executable =
  platform === "win32" ? "python/python.exe" : "python/bin/python3";
const filename = (asset: Asset) => basename(new URL(asset.url).pathname);

// Isolated CPython only sees this verified wheel set. No system Python, package
// index, build scripts, user plugins or network access during inference.
export const workerPrelude = `
import sys, os
sys.path.insert(0, os.path.abspath("packages"))
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
from faster_whisper import WhisperModel
model = WhisperModel("model", device="cpu", compute_type="int8",
                      cpu_threads=4, local_files_only=True)
`;

export class FasterWhisperRuntime {
  private readonly root: string;
  readonly directory: string;
  readonly python: string;
  private task?: Promise<void>;
  private lifetime = new AbortController();
  private receivedBytes = 0;
  private phase: "idle" | "downloading" | "installing" | "verifying" | "error" =
    "idle";
  private verified?: string;
  private updateFailed = false;
  private updating = false;
  constructor(
    directory: string,
    private readonly download: typeof fetch = fetch,
  ) {
    this.root = resolve(directory);
    this.directory = join(this.root, version);
    this.python = join(this.directory, executable);
  }

  private stamp() {
    try {
      const files = [
        this.python,
        join(this.directory, "ready"),
        join(this.directory, "packages/faster_whisper/__init__.py"),
      ];
      const stats = files.map((path) => statSync(path));
      if (!stats.every((f) => f.isFile())) return;
      for (const asset of lock.model) {
        const stat = statSync(join(this.directory, "model", filename(asset)));
        if (!stat.isFile() || stat.size !== asset.bytes) return;
        stats.push(stat);
      }
      return stats
        .map((s) => s.size + ":" + s.ctimeMs + ":" + s.mtimeMs)
        .join("|");
    } catch {
      return;
    }
  }

  status() {
    const ready =
      supported &&
      !this.task &&
      !this.lifetime.signal.aborted &&
      this.phase !== "error" &&
      !!this.stamp();
    return {
      supported,
      ready,
      installed: ready || existsSync(this.directory),
      busy: !!this.task,
      updateFailed: this.updateFailed,
      state: ready ? ("ready" as const) : this.phase,
      receivedBytes: ready ? totalBytes : this.receivedBytes,
      totalBytes: this.updating ? modelBytes : totalBytes,
      modelBytes,
    };
  }

  prepare(update = false) {
    if (this.task) return this.task;
    if (!supported || this.lifetime.signal.aborted)
      return Promise.reject(new Error("Unsupported platform"));
    const ready = this.status().ready;
    if (ready && !update) return Promise.resolve();
    this.updating = ready;
    this.updateFailed = false;
    this.phase = "downloading";
    this.receivedBytes = 0;
    this.task = (ready ? this.refreshModel() : this.install())
      .then(() => {
        this.phase = "idle";
      })
      .catch(() => {
        this.updateFailed = ready && !!this.stamp();
        this.phase = this.updateFailed ? "idle" : "error";
        throw new Error("Transcription setup failed");
      })
      .finally(() => {
        this.updating = false;
        this.task = undefined;
      });
    return this.task;
  }

  remove() {
    if (this.task || this.lifetime.signal.aborted)
      return Promise.reject(new Error("Transcription busy"));
    this.task = rm(this.directory, { recursive: true, force: true })
      .then(() => {
        this.verified = undefined;
        this.updateFailed = false;
        this.receivedBytes = 0;
        this.phase = "idle";
      })
      .finally(() => {
        this.task = undefined;
      });
    return this.task;
  }

  private async refreshModel() {
    const current = join(this.directory, "model");
    const staged = await mkdtemp(join(this.directory, "model-update-"));
    const backup = join(this.directory, "model-previous");
    try {
      // save checks the pinned byte count and SHA-256 for each asset.
      for (const asset of lock.model)
        await this.save(asset, join(staged, filename(asset)));
      this.lifetime.signal.throwIfAborted();
      await rm(backup, { recursive: true, force: true });
      await rename(current, backup);
      try {
        await rename(staged, current);
      } catch (error) {
        await rename(backup, current);
        throw error;
      }
      this.verified = this.stamp();
      await rm(backup, { recursive: true, force: true }).catch(() => undefined);
    } finally {
      await rm(staged, { recursive: true, force: true });
    }
  }

  async verify(signal: AbortSignal) {
    signal.throwIfAborted();
    const stamp = this.stamp();
    if (!stamp || !this.status().ready) throw new Error("Setup required");
    if (this.verified === stamp) return;
    for (const asset of lock.model) {
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(
        join(this.directory, "model", filename(asset)),
        { signal },
      ))
        hash.update(chunk);
      if (hash.digest("hex") !== asset.sha256) {
        this.phase = "error";
        throw new Error("Model verification failed");
      }
    }
    this.verified = stamp;
  }

  private async save(asset: Asset, path: string) {
    const signal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(900_000),
    ]);
    const response = await this.download(asset.url, { signal });
    if (!response.ok || !response.body) throw new Error("Download failed");
    const file = await open(path, "wx", 0o600);
    const hash = createHash("sha256");
    let bytes = 0;
    try {
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > asset.bytes) throw new Error("Unexpected size");
        hash.update(chunk);
        await file.writeFile(chunk);
        this.receivedBytes += chunk.length;
      }
    } finally {
      await file.close();
    }
    if (bytes !== asset.bytes || hash.digest("hex") !== asset.sha256)
      throw new Error("Asset verification failed");
  }

  private async install() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const cwd = await mkdtemp(join(this.root, "setup-"));
    const options = {
      cwd,
      windowsHide: true,
      signal: this.lifetime.signal,
      timeout: 300_000,
    };
    try {
      await mkdir(join(cwd, "model"));
      await mkdir(join(cwd, "wheels"));
      await this.save(python!, join(cwd, "python.tar.gz"));
      for (const wheel of wheels)
        await this.save(wheel, join(cwd, "wheels", filename(wheel)));
      for (const asset of lock.model)
        await this.save(asset, join(cwd, "model", filename(asset)));
      this.phase = "installing";
      const tar =
        platform === "win32"
          ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
          : "tar";
      await run(tar, ["-xzf", "python.tar.gz"], options);
      const exe = join(cwd, executable);
      const pip = wheels.find((w) => filename(w).startsWith("pip-"))!;
      await run(
        exe,
        [
          "-I",
          "-S",
          "-B",
          "-c",
          'import sys,runpy; sys.path.insert(0,sys.argv.pop(1)); runpy.run_module("pip",run_name="__main__")',
          join(cwd, "wheels", filename(pip)),
          "--isolated",
          "--disable-pip-version-check",
          "install",
          "--no-index",
          "--no-deps",
          "--no-compile",
          "--no-cache-dir",
          "--target",
          "packages",
          ...wheels
            .filter((w) => w !== pip)
            .map((w) => join("wheels", filename(w))),
        ],
        options,
      );
      await rm(join(cwd, "wheels"), { recursive: true });
      await rm(join(cwd, "python.tar.gz"));
      this.phase = "verifying";
      await run(exe, ["-I", "-B", "-c", workerPrelude], options);
      options.signal.throwIfAborted();
      await writeFile(join(cwd, "ready"), version);
      // The target belongs only to this platform and exact locked release.
      await rm(this.directory, { recursive: true, force: true });
      await rename(cwd, this.directory);
      this.verified = this.stamp();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }

  async close() {
    this.lifetime.abort();
    await this.task?.catch(() => undefined);
  }
}
