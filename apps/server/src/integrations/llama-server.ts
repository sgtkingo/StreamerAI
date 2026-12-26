import {
  AgentGenerationRequestSchema,
  DEFAULT_MODEL_KEEP_ALIVE_MINUTES,
} from "@streamer-ai/contracts";
import { localChatMessages } from "./local-chat-messages.js";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type {
  AgentGenerationRequest,
  AgentGenerationResult,
  AgentProvider,
  ProviderContext,
} from "@streamer-ai/contracts";

export interface LlamaOptions {
  executable: string;
  file: string;
  model: string;
  contextTokens: number;
  backend: "cpu" | "cuda" | "vulkan";
  maxOutputTokens: number;
  idleMs?: number | ((profileId: string) => number);
}

async function freePort() {
  const socket = createServer();
  await new Promise<void>((ready, reject) => {
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", ready);
  });
  const address = socket.address();
  await new Promise<void>((done) => socket.close(() => done()));
  if (!address || typeof address === "string") throw new Error("LLAMA_PORT");
  return address.port;
}

export function serverArgs(options: LlamaOptions, port: number) {
  return [
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--offline",
    "--no-webui",
    "--no-slots",
    "--no-agent",
    "--no-mmproj",
    "--jinja",
    "--reasoning",
    "off",
    "-np",
    "1",
    "-c",
    String(options.contextTokens),
    // b13368 omits the offload count at its default verbosity (3).
    ...(options.backend === "cpu" ? [] : ["-lv", "4"]),
    ...(options.backend === "cuda" ? ["--device", "CUDA0"] : []),
    "-ngl",
    options.backend === "cpu" ? "0" : "auto",
    "--alias",
    options.model,
    "-m",
    resolve(options.file),
  ];
}

export function completionBody(
  request: AgentGenerationRequest,
  options: LlamaOptions,
) {
  return {
    model: options.model,
    messages: localChatMessages(request),
    stream: false,
    temperature: request.temperature,
    max_tokens: Math.min(options.maxOutputTokens, request.maxOutputTokens),
    chat_template_kwargs: { enable_thinking: false },
    response_format: {
      type: "json_schema",
      json_schema: {
        name: request.outputSchemaName,
        strict: true,
        schema: request.outputJsonSchema,
      },
    },
  };
}

interface Job {
  run: () => Promise<void>;
  priority: boolean;
}

export function parseLayerOffload(line: string) {
  const match = /offloaded (\d+)\/(\d+) layers to GPU/i.exec(line);
  if (!match || Number(match[1]) > Number(match[2]) || !Number(match[2]))
    return;
  return { loaded: Number(match[1]), total: Number(match[2]) };
}

// b13368 can report "offloaded N/N" even with only CPU buffers. Require a
// nonempty model allocation on the requested backend, not a host or KV buffer.
export function createOffloadProbe(backend: LlamaOptions["backend"]) {
  let tail = "";
  let layers: ReturnType<typeof parseLayerOffload>;
  let allocated = false;
  return (chunk: string) => {
    if (backend === "cpu") return;
    const text = tail + chunk;
    tail = text.slice(-128);
    layers ??= parseLayerOffload(text);
    if (!allocated) {
      for (const match of text.matchAll(
        /load_tensors:\s+(CUDA|Vulkan)\d+\s+model buffer size\s*=\s*([\d.]+) MiB/gi,
      )) {
        if (match[1]?.toLowerCase() === backend && Number(match[2]) > 0) {
          allocated = true;
          break;
        }
      }
    }
    return allocated ? layers : undefined;
  };
}

// One process, one context and a bounded queue. Never share credentials with
// a remote API or propagate application secrets to the child environment.
export class LlamaServer implements AgentProvider {
  gpuLayers?: ReturnType<typeof parseLayerOffload>;
  private child?: ChildProcess;
  private url = "";
  private token = "";
  private idle?: NodeJS.Timeout;
  private idleSince?: number;
  private lastProfileId = "default";
  private active?: Promise<void>;
  private stopping?: Promise<void>;
  private shutdown = new AbortController();
  private queue: Job[] = [];
  private closed = false;
  constructor(readonly options: LlamaOptions) {}
  get pid() {
    return this.child?.pid;
  }
  assertGpuOffload() {
    if (this.options.backend !== "cpu" && !this.gpuLayers?.loaded)
      throw Error("LLAMA_NO_GPU_LAYERS");
  }
  get pending() {
    return this.queue.length + Number(!!this.active);
  }
  descriptor(): ReturnType<AgentProvider["descriptor"]> {
    return {
      id: "builtin",
      family: "agent",
      displayName: "StreamerAI Inference",
      connectorVersion: "1",
      capabilities: ["structured-output"],
      supportedLocales: ["cs", "en", "de"],
      setupMode: "local-runtime",
      credentialFields: [],
      canAutoDetect: true,
      supportsRecheck: true,
      supportsDisconnect: true,
      documentationUrl: "https://github.com/ggml-org/llama.cpp",
      privacySummary: "Prompts stay on the server.",
    };
  }
  async capabilities() {
    return {
      models: [this.options.model],
      structuredOutput: true,
      toolCalling: false,
      maxContextTokens: this.options.contextTokens,
      maxOutputTokens: this.options.maxOutputTokens,
      checkedAt: new Date().toISOString(),
    };
  }
  async health(): ReturnType<AgentProvider["health"]> {
    const ok =
      !!this.child &&
      (
        await fetch(this.url + "/health", {
          signal: AbortSignal.timeout(1000),
          redirect: "error",
        }).catch(() => null)
      )?.ok;
    return {
      status: ok ? "healthy" : "unavailable",
      checkedAt: new Date().toISOString(),
      latencyMs: null,
      code: ok ? null : "PROVIDER_UNAVAILABLE",
      connectorVersion: "1",
    };
  }

  private async start(signal: AbortSignal) {
    await this.stopping;
    signal.throwIfAborted();
    if (this.child) return;
    const port = await freePort();
    signal.throwIfAborted();
    this.token = randomBytes(32).toString("hex");
    this.url = "http://127.0.0.1:" + port;
    const exe = resolve(this.options.executable);
    const env: NodeJS.ProcessEnv = { LLAMA_API_KEY: this.token };
    for (const key of [
      "PATH",
      "SystemRoot",
      "WINDIR",
      "TEMP",
      "TMP",
      "HOME",
      "USERPROFILE",
      "LOCALAPPDATA",
      "APPDATA",
      "LD_LIBRARY_PATH",
      "CUDA_VISIBLE_DEVICES",
      "NVIDIA_VISIBLE_DEVICES",
      "NVIDIA_DRIVER_CAPABILITIES",
      "VK_ICD_FILENAMES",
      "XDG_RUNTIME_DIR",
    ])
      if (process.env[key]) env[key] = process.env[key];
    const child = spawn(exe, serverArgs(this.options, port), {
      cwd: dirname(exe),
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
      env,
    });
    this.child = child;
    this.gpuLayers = undefined;
    // Keep only the layer counts, never model output or request logs.
    const probe = createOffloadProbe(this.options.backend);
    const readLayers = (chunk: string) => {
      if (this.child !== child || this.gpuLayers) return;
      this.gpuLayers = probe(chunk);
    };
    child.stderr.setEncoding("utf8").on("data", readLayers);
    const onExit = () => {
      child.kill();
    };
    process.once("exit", onExit);
    const cleanup = () => {
      process.off("exit", onExit);
      if (this.child === child) this.child = undefined;
    };
    child.once("error", cleanup);
    child.once("exit", cleanup);
    try {
      const startup = AbortSignal.any([signal, AbortSignal.timeout(90000)]);
      while (this.child === child) {
        startup.throwIfAborted();
        const check = await fetch(this.url + "/v1/models", {
          headers: { authorization: "Bearer " + this.token },
          signal: AbortSignal.any([startup, AbortSignal.timeout(1500)]),
          redirect: "error",
        }).catch(() => null);
        if (check?.ok) {
          const catalog = (await check.json()) as { data?: { id: string }[] };
          if (!catalog.data?.some((row) => row.id === this.options.model))
            throw new Error("LLAMA_MODEL_MISMATCH");
          if (this.child !== child) throw Error("LLAMA_START_FAILED");
          child.stderr.off("data", readLayers).resume();
          this.assertGpuOffload();
          return;
        }
        await check?.body?.cancel();
        await delay(120, undefined, { signal: startup });
      }
      throw new Error("LLAMA_START_FAILED");
    } catch (error) {
      await this.stopChild();
      throw error;
    }
  }

  private async stopChild() {
    const child = this.child;
    if (!child) return this.stopping;
    this.child = undefined;
    if (!child.pid || child.exitCode !== null || child.signalCode !== null)
      return;
    this.stopping = new Promise<void>((done) => {
      const force = setTimeout(() => {
        child.kill("SIGKILL");
      }, 2000);
      child.once("exit", () => {
        clearTimeout(force);
        done();
      });
      child.kill();
    });
    await this.stopping;
  }

  // Changing the timeout neither unloads active work nor restarts the idle clock.
  refreshIdleTimeout() {
    if (this.closed || this.pending || this.idleSince === undefined) return;
    clearTimeout(this.idle);
    const duration =
      typeof this.options.idleMs === "function"
        ? this.options.idleMs(this.lastProfileId)
        : (this.options.idleMs ?? DEFAULT_MODEL_KEEP_ALIVE_MINUTES * 60_000);
    const remaining = duration - (Date.now() - this.idleSince);
    this.idle = setTimeout(
      () => {
        this.idleSince = undefined;
        void this.stopChild();
      },
      Math.max(0, remaining),
    );
    this.idle.unref();
  }

  private drain() {
    if (this.closed || this.active) return;
    clearTimeout(this.idle);
    const job = this.queue.shift();
    if (!job) {
      this.idleSince = Date.now();
      this.refreshIdleTimeout();
      return;
    }
    this.idleSince = undefined;
    this.active = job.run().finally(() => {
      this.active = undefined;
      this.drain();
    });
  }

  async generateStructured<T>(
    input: AgentGenerationRequest,
    context: ProviderContext,
  ): Promise<AgentGenerationResult<T>> {
    const priority = context.priority === "playback";
    const request = AgentGenerationRequestSchema.parse(input);
    if (this.closed || this.pending >= 16) throw new Error("LLAMA_UNAVAILABLE");
    const ms = Date.parse(context.deadlineAt) - Date.now();
    if (!Number.isFinite(ms) || ms <= 0) throw new Error("LLAMA_DEADLINE");
    const signal = AbortSignal.any([
      this.shutdown.signal,
      AbortSignal.timeout(Math.min(ms, 120000)),
      ...(context.signal ? [context.signal] : []),
    ]);
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const cancel = () => {
        const i = this.queue.indexOf(job);
        if (i !== -1) this.queue.splice(i, 1);
        reject(signal.reason);
      };
      const job: Job = {
        priority,
        run: async () => {
          signal.removeEventListener("abort", cancel);
          try {
            signal.throwIfAborted();
            this.lastProfileId = context.profileId ?? "default";
            await this.start(signal);
            const response = await fetch(this.url + "/v1/chat/completions", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                authorization: "Bearer " + this.token,
              },
              redirect: "error",
              signal,
              body: JSON.stringify(completionBody(request, this.options)),
            });
            if (!response.ok) {
              await response.body?.cancel();
              throw new Error("LLAMA_HTTP_" + response.status);
            }
            const body = (await response.json()) as {
              choices?: {
                finish_reason: string;
                message?: { content?: string };
              }[];
              usage?: { prompt_tokens?: number; completion_tokens?: number };
            };
            const choice = body.choices?.[0];
            if (choice?.finish_reason !== "stop" || !choice.message?.content)
              throw new Error("LLAMA_INCOMPLETE");
            const output = JSON.parse(choice.message.content) as T;
            signal.throwIfAborted();
            resolve({
              output,
              model: this.options.model,
              finishReason: "completed",
              inputTokens: body.usage?.prompt_tokens ?? null,
              outputTokens: body.usage?.completion_tokens ?? null,
              provenance: {
                providerId: "builtin",
                retrievedAt: new Date().toISOString(),
                connectorVersion: "1",
                confidence: 1,
                validationState: "unverified",
                expiresAt: null,
              },
            });
          } catch (error) {
            reject(error);
          }
        },
      };
      signal.addEventListener("abort", cancel, { once: true });
      const index = priority ? this.queue.findIndex((j) => !j.priority) : -1;
      if (index === -1) this.queue.push(job);
      else this.queue.splice(index, 0, job);
      this.drain();
    });
  }
  async close() {
    this.closed = true;
    clearTimeout(this.idle);
    this.shutdown.abort();
    await this.active;
    await this.stopChild();
  }
}
