import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import {
  PrepareInferenceSchema,
  AGENT_FAMILIES,
  agentFamily,
  type AgentGenerationRequest,
  type BuiltinInferenceStatus,
  type InferenceBackend,
  type PrepareInference,
  type ProviderContext,
} from "@streamer-ai/contracts";
import type { StreamerDatabase } from "@streamer-ai/database";
import {
  type AgentModelCatalog,
  modelOption,
} from "../integrations/agent-model-catalog.js";
import { LlamaServer } from "../integrations/llama-server.js";
import { readinessRequest } from "../integrations/local-chat-messages.js";
import {
  BUILD,
  executable,
  installAssets,
  pinned,
  regular,
  runtimes,
} from "./inference-assets.js";

type Hardware = BuiltinInferenceStatus["hardware"];
type Ready = {
  backend: InferenceBackend;
  size: number;
  mtime: number;
  runtimeMtime: number;
};
const backends = Object.keys(runtimes) as InferenceBackend[];
const key = (model: string) =>
  ["inference.verified", BUILD, process.platform, process.arch, model].join(
    ".",
  );

async function hardware(): Promise<Hardware> {
  const ramMiB = Math.floor(
    Math.min(totalmem(), process.constrainedMemory() || Infinity) / 1048576,
  );
  try {
    const { stdout } = await promisify(execFile)(
      "nvidia-smi",
      [
        "--query-gpu=name,memory.total,memory.free",
        "--format=csv,noheader,nounits",
        "-i",
        "0",
      ],
      { timeout: 2500, windowsHide: true },
    );
    const [gpu, vram, free] = stdout.trim().split(",");
    if (gpu && Number(vram) > 0)
      return {
        ramMiB,
        gpu,
        accelerator: "cuda",
        vramMiB: Number(vram),
        ...(Number.isFinite(Number(free)) ? { freeVramMiB: Number(free) } : {}),
      };
  } catch {
    /* CPU-only installations do not need nvidia-smi. */
  }
  if (
    process.platform === "win32" &&
    runtimes.vulkan &&
    process.env.SystemRoot
  ) {
    try {
      // The 32-bit AdapterRAM value in Win32_VideoController truncates large cards.
      // Use the display driver's 64-bit size as an estimate and probe Vulkan before activation.
      const { stdout } = await promisify(execFile)(
        join(
          process.env.SystemRoot,
          "System32",
          "WindowsPowerShell",
          "v1.0",
          "powershell.exe",
        ),
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          String.raw`Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' -ErrorAction SilentlyContinue | Where-Object { $_.'HardwareInformation.qwMemorySize' -gt 0 } | Sort-Object 'HardwareInformation.qwMemorySize' -Descending | Select-Object -First 1 DriverDesc,'HardwareInformation.qwMemorySize' | ConvertTo-Json -Compress`,
        ],
        { timeout: 3000, windowsHide: true },
      );
      const data = JSON.parse(stdout);
      const vramMiB = Math.floor(
        Number(data["HardwareInformation.qwMemorySize"]) / 1048576,
      );
      if (typeof data.DriverDesc === "string" && vramMiB > 0)
        return { ramMiB, gpu: data.DriverDesc, vramMiB, accelerator: "vulkan" };
    } catch {
      /* No driver memory information. Use CPU sizing. */
    }
  }
  return { ramMiB, gpu: null, vramMiB: null };
}

// Reserve VRAM for the context, runtime and desktop. Avoid CPU-only 8B
// even on high-memory servers, where prompt latency dominates discovery.
export function recommendedFamily(hw: Hardware, requested?: InferenceBackend) {
  const [large, optimal, mini] = AGENT_FAMILIES;
  const gpu = requested === "cpu" ? 0 : (hw.freeVramMiB ?? hw.vramMiB ?? 0);
  if (gpu >= 7168 && hw.ramMiB >= 8192) return large;
  if (gpu >= 4096) return optimal;
  if (gpu >= 2560 || requested === "cuda" || requested === "vulkan")
    return mini;
  return hw.ramMiB >= 8000 ? optimal : mini;
}

export class BuiltinInference {
  private probe?: Promise<Hardware>;
  private job: BuiltinInferenceStatus["job"] = null;
  private controller?: AbortController;
  private installation?: Promise<void>;
  private server?: LlamaServer;
  private closed = false;
  constructor(
    private db: StreamerDatabase,
    private root: string,
    private readonly idleMs?: (profileId: string) => number,
    private readonly detectHardware = hardware,
  ) {}
  refreshIdleTimeout() {
    this.server?.refreshIdleTimeout();
  }
  private file(id: string) {
    return join(this.root, "models", id + ".gguf");
  }
  private ready(id: string) {
    const record = this.db.settings.get<Ready>(key(id));
    if (!record || !backends.includes(record.backend)) return null;
    const file = regular(this.file(id));
    const exe = regular(executable(this.root, record.backend));
    return file &&
      exe &&
      file.size === record.size &&
      file.mtimeMs === record.mtime &&
      exe.mtimeMs === record.runtimeMtime
      ? record.backend
      : null;
  }
  private list() {
    const dir = join(this.root, "models");
    const models = pinned.map(({ id, label, bytes }) => ({
      id,
      label,
      bytes,
      local: !!regular(this.file(id)),
      backend: this.ready(id),
    }));
    if (existsSync(dir)) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".gguf")) continue;
        const id = entry.name.slice(0, -5);
        if (
          !PrepareInferenceSchema.shape.model.safeParse(id).success ||
          models.some((m) => m.id.toLowerCase() === id.toLowerCase())
        )
          continue;
        const file = regular(this.file(id));
        if (file)
          models.push({
            id,
            label: id,
            bytes: file.size,
            local: true,
            backend: this.ready(id),
          });
      }
    }
    return models;
  }
  catalog(): AgentModelCatalog {
    const models = this.list()
      .filter((m) => m.backend)
      .map((m) => modelOption("builtin", m.id, m.label));
    return {
      provider: "builtin",
      source: "local",
      status: models.length ? "available" : "unavailable",
      models,
      recommendedModel: models[0]?.id ?? null,
      message: models.length
        ? "Verified local GGUF models."
        : "Prepare a model in StreamerAI Inference.",
    };
  }
  get running() {
    return this.server?.pid ? this.server.options.model : null;
  }
  async status(refresh = false): Promise<BuiltinInferenceStatus> {
    if (refresh) this.probe = undefined;
    const hw = await (this.probe ??= this.detectHardware());
    // Free VRAM excludes our own resident model. Its measured offload is
    // stronger evidence than a fresh estimate for that same model.
    const active = this.server?.pid ? this.server : undefined;
    const resident =
      active?.gpuLayers?.loaded && active.options.backend !== "cpu"
        ? active.options
        : undefined;
    const models: BuiltinInferenceStatus["models"] = this.list().map((m) => ({
      ...m,
      recommendedBackend:
        resident?.model === m.id
          ? resident.backend
          : hw.accelerator &&
              runtimes[hw.accelerator] &&
              (hw.freeVramMiB ?? hw.vramMiB ?? 0) > m.bytes / 1048576 + 1300
            ? hw.accelerator
            : "cpu",
    }));
    const runtimeBytes: BuiltinInferenceStatus["runtimeBytes"] = {};
    for (const backend of backends)
      runtimeBytes[backend] = regular(executable(this.root, backend))
        ? 0
        : runtimes[backend]!.reduce((sum, a) => sum + a.bytes, 0);
    return {
      build: BUILD,
      hardware: hw,
      backends,
      models,
      runtimeBytes,
      recommendedModel: (
        agentFamily(resident?.model ?? "") ?? recommendedFamily(hw)
      ).builtin,
      job: this.job,
      running: this.running,
      ...(active
        ? {
            runningBackend:
              active.options.backend === "cpu" ? "cpu" : resident?.backend,
            gpuLayers: active.gpuLayers,
          }
        : {}),
      docker: existsSync("/.dockerenv"),
      pending: this.server?.pending ?? 0,
    };
  }
  get busy() {
    return !!this.installation;
  }
  async verify(input: PrepareInference, signal: AbortSignal) {
    signal.throwIfAborted();
    await this.prepare(input);
    const cancel = () => this.cancel();
    if (signal.aborted) cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await this.installation;
      signal.throwIfAborted();
      return this.job?.stage === "ready";
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  async prepare(input: PrepareInference) {
    const status = await this.status();
    const model = status.models.find((m) => m.id === input.model);
    if (!model) throw Error("Unknown model");
    const backend =
      input.backend === "auto" ? model.recommendedBackend : input.backend;
    if (!backends.includes(backend)) throw Error("Unsupported platform");
    if (backend === "cuda" && status.hardware.accelerator !== "cuda")
      throw Error("CUDA unavailable");
    if (this.closed || this.installation) throw Error("Busy");
    const total =
      (model.local ? 0 : model.bytes) + status.runtimeBytes[backend]!;
    if (input.approvedBytes !== undefined && total > input.approvedBytes)
      throw Error("Download changed");
    const job = (this.job = {
      model: model.id,
      backend,
      stage: "downloading",
      message: "",
      received: 0,
      total,
    });
    const controller = (this.controller = new AbortController());
    this.installation = this.install(job, controller.signal).finally(() => {
      this.installation = undefined;
      this.controller = undefined;
    });
    return { ...status, job };
  }
  cancel() {
    this.controller?.abort();
  }
  private create(id: string, backend: InferenceBackend, contextTokens: number) {
    return new LlamaServer({
      model: id,
      file: this.file(id),
      backend,
      executable: executable(this.root, backend),
      contextTokens,
      maxOutputTokens: 512,
      idleMs: this.idleMs,
    });
  }
  private async install(
    job: NonNullable<BuiltinInferenceStatus["job"]>,
    cancel: AbortSignal,
  ) {
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(3600000)]);
    try {
      await installAssets(this.root, job, signal);
      // Continue serving the active model during downloads. Drain previously
      // admitted work before temporarily reserving the device for the probe.
      job.stage = "checking";
      while (this.server?.pending) await delay(100, undefined, { signal });
      await this.release();
      const server = this.create(job.model, job.backend, 4096);
      const file = regular(server.options.file)!;
      const exe = regular(server.options.executable)!;
      const result = await server
        .generateStructured<{ ready: boolean }>(readinessRequest(job.model), {
          requestId: "verify",
          profileId: "default",
          locale: "en",
          secretRef: null,
          deadlineAt: new Date(Date.now() + 90000).toISOString(),
          signal,
        })
        .finally(() => server.close());
      if (result.output.ready !== true) throw Error("Not ready");
      server.assertGpuOffload();
      signal.throwIfAborted();
      this.db.settings.set(key(job.model), {
        backend: job.backend,
        size: file.size,
        mtime: file.mtimeMs,
        runtimeMtime: exe.mtimeMs,
      } satisfies Ready);
      job.stage = "ready";
    } catch (error) {
      job.message = cancel.aborted
        ? "Preparation cancelled."
        : error instanceof Error && error.message === "Invalid checksum"
          ? "Checksum mismatch. Check the local model file and retry."
          : error instanceof Error && error.message === "LLAMA_NO_GPU_LAYERS"
            ? "No model layers were confirmed on the GPU. Check GPU access and free VRAM, or choose CPU."
            : job.stage === "checking"
              ? "Model check failed. Check GGUF compatibility and memory, or try CPU."
              : "Installation failed. Check connectivity, available disk space and tar.";
      job.stage = cancel.aborted ? "cancelled" : "failed";
    }
  }
  async generateStructured<T>(
    request: AgentGenerationRequest,
    context: ProviderContext,
    contextTokens: number,
  ) {
    if (this.closed || this.job?.stage === "checking")
      throw Error("LLAMA_UNAVAILABLE");
    const backend = this.list().find((m) => m.id === request.model)?.backend;
    if (!backend) throw Error("LLAMA_NOT_PREPARED");
    if (
      this.server &&
      (this.server.options.model !== request.model ||
        this.server.options.contextTokens !== contextTokens)
    )
      throw Error("LLAMA_SELECTION_CHANGED");
    this.server ??= this.create(request.model, backend, contextTokens);
    return this.server.generateStructured<T>(request, context);
  }
  async release() {
    const server = this.server;
    this.server = undefined;
    await server?.close();
  }
  async close() {
    this.closed = true;
    this.cancel();
    await Promise.all([this.installation, this.release()]);
  }
}
