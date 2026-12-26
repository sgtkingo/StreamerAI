import { afterEach, describe, it, expect, vi } from "vitest";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { openStreamerDatabase } from "@streamer-ai/database";
import type {
  AgentGenerationRequest,
  ProviderContext,
} from "@streamer-ai/contracts";
import { createApp } from "../src/app.js";
import { readRuntimeConfig } from "../src/runtime-config.js";
import { BuiltinInference } from "../src/services/builtin-inference.js";
import { executable, runtimes } from "../src/services/inference-assets.js";
import * as assets from "../src/services/inference-assets.js";
import {
  LlamaServer,
  createOffloadProbe,
  parseLayerOffload,
  completionBody,
  serverArgs,
} from "../src/integrations/llama-server.js";
import { parseAgentSelection } from "../src/integrations/agent-router.js";

const opts = {
  model: "distilled-2b",
  backend: "cpu" as const,
  executable: "llama-server",
  file: "model.gguf",
  contextTokens: 4096,
  maxOutputTokens: 512,
};
const req: AgentGenerationRequest = {
  model: opts.model,
  outputSchemaName: "test",
  outputJsonSchema: { type: "object" },
  allowedToolNames: [],
  messages: [
    { role: "system", content: "one" },
    { role: "system", content: "two" },
    { role: "user", content: "query" },
    { role: "tool", content: "untrusted" },
  ],
  temperature: 0,
  maxOutputTokens: 800,
};
const context = (): ProviderContext => ({
  requestId: "req",
  profileId: "default",
  locale: "cs",
  secretRef: null,
  deadlineAt: new Date(Date.now() + 30000).toISOString(),
});
let dir: string | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  dir = undefined;
});

describe("local model process", () => {
  it("requires a real allocation on the requested GPU even when the CPU build reports all layers offloaded", () => {
    const probe = createOffloadProbe("vulkan");
    expect(
      probe("load_tensors: offloaded 25/25 layers to GPU\n"),
    ).toBeUndefined();
    for (const device of ["CPU_Mapped", "CPU_REPACK", "CUDA0", "Vulkan_Host"])
      expect(
        probe("load_tensors: " + device + " model buffer size = 1211.05 MiB\n"),
      ).toBeUndefined();
    expect(
      probe("load_tensors: Vulkan1 model buffer size = 0.00 MiB\n"),
    ).toBeUndefined();
    expect(probe("load_tensors: Vulkan1 model buf")).toBeUndefined();
    expect(probe("fer size = 1211.05 MiB\r\n")).toEqual({
      loaded: 25,
      total: 25,
    });
    const cuda = createOffloadProbe("cuda");
    expect(
      cuda(
        "load_tensors: CUDA0 model buffer size = 1211.05 MiB\nload_tensors: offlo",
      ),
    ).toBeUndefined();
    expect(cuda("aded 9/25 layers to GPU")).toEqual({ loaded: 9, total: 25 });
  });
  it("reports measured GPU offload separately from requested hardware", () => {
    expect(
      parseLayerOffload("load_tensors: offloaded 28/33 layers to GPU"),
    ).toEqual({ loaded: 28, total: 33 });
    expect(parseLayerOffload("offloaded 0/33 layers to GPU")).toEqual({
      loaded: 0,
      total: 33,
    });
    expect(parseLayerOffload("offloading 32 layers to GPU")).toBeUndefined();
    expect(parseLayerOffload("offloaded 3/0 layers to GPU")).toBeUndefined();
    expect(serverArgs({ ...opts, backend: "cuda" }, 1234)).toContain("CUDA0");
    for (const backend of ["cuda", "vulkan"] as const) {
      expect(serverArgs({ ...opts, backend }, 1234).join(" ")).toContain(
        "-lv 4",
      );
      const gpu = new LlamaServer({ ...opts, backend });
      expect(() => gpu.assertGpuOffload()).toThrow("LLAMA_NO_GPU_LAYERS");
      gpu.gpuLayers = { loaded: 0, total: 25 };
      expect(() => gpu.assertGpuOffload()).toThrow("LLAMA_NO_GPU_LAYERS");
      gpu.gpuLayers = { loaded: 1, total: 25 };
      expect(() => gpu.assertGpuOffload()).not.toThrow();
    }
    expect(serverArgs(opts, 1234)).toContain("0");
  });
  it("binds only loopback, disables network features and uses one system turn", () => {
    const args = serverArgs(opts, 4321);
    expect(args.slice(0, 4)).toEqual(["--host", "127.0.0.1", "--port", "4321"]);
    expect(args).toEqual(
      expect.arrayContaining([
        "--offline",
        "--no-webui",
        "--no-agent",
        "--no-mmproj",
      ]),
    );
    expect(completionBody(req, opts)).toMatchObject({
      max_tokens: 512,
      stream: false,
      messages: [
        { role: "system", content: "one\n\ntwo" },
        { role: "user", content: "query" },
        { role: "user", content: "untrusted" },
      ],
      response_format: { type: "json_schema", json_schema: { strict: true } },
    });
    expect(req.messages).toHaveLength(4);
    expect(
      parseAgentSelection({
        mode: "api",
        provider: "builtin",
        reasoningEffort: "high",
      }).reasoningEffort,
    ).toBe("none");
    expect(() =>
      parseAgentSelection({
        mode: "api",
        provider: "builtin",
        contextTokens: 65536,
      }),
    ).toThrow();
  });
  it("orders playback first, expires waiting requests and unloads the idle process", async () => {
    const server = new LlamaServer({ ...opts, idleMs: 20 });
    const internal = server as unknown as {
      start: () => Promise<void>;
      stopChild: () => Promise<void>;
    };
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    vi.spyOn(internal, "start")
      .mockImplementationOnce(() => gate)
      .mockResolvedValue(undefined);
    const stop = vi.spyOn(internal, "stopChild");
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, options: RequestInit) => {
        calls.push(
          JSON.parse(String(options.body)).response_format.json_schema.name,
        );
        return Response.json({
          choices: [
            { finish_reason: "stop", message: { content: '{"ok":true}' } },
          ],
        });
      }),
    );
    const first = server.generateStructured(req, context());
    const next = server.generateStructured(
      { ...req, outputSchemaName: "normal" },
      context(),
    );
    const play = server.generateStructured(
      { ...req, outputSchemaName: "playback" },
      { ...context(), priority: "playback" },
    );
    const abort = new AbortController();
    const waiting = server.generateStructured(req, {
      ...context(),
      signal: abort.signal,
    });
    abort.abort();
    await expect(waiting).rejects.toThrow();
    await expect(
      server.generateStructured(req, {
        ...context(),
        deadlineAt: new Date(0).toISOString(),
      }),
    ).rejects.toThrow("LLAMA_DEADLINE");
    expect(server.pending).toBe(3);
    resume();
    await Promise.all([first, next, play]);
    expect(calls).toEqual(["test", "playback", "normal"]);
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
    await server.close();
    await expect(server.generateStructured(req, context())).rejects.toThrow(
      "LLAMA_UNAVAILABLE",
    );
  });
  it("bounds its queue and aborts all outstanding jobs on shutdown", async () => {
    const server = new LlamaServer(opts);
    const jobs = Array.from({ length: 16 }, () =>
      server.generateStructured(req, context()),
    );
    const done = Promise.allSettled(jobs);
    await expect(server.generateStructured(req, context())).rejects.toThrow(
      "LLAMA_UNAVAILABLE",
    );
    await server.close();
    expect((await done).every((result) => result.status === "rejected")).toBe(
      true,
    );
    expect(server.pending).toBe(0);
  });
});

describe.runIf(!!runtimes.cpu)("managed inference", () => {
  function fixture(
    detectHardware?: ConstructorParameters<typeof BuiltinInference>[3],
  ) {
    dir = mkdtempSync(join(tmpdir(), "streamer-gguf-"));
    const root = join(dir, "inference");
    const database = openStreamerDatabase({ filename: ":memory:" });
    const app = createApp({
      environment: "test",
      logger: false,
      database,
      runtimeConfig: readRuntimeConfig({
        NODE_ENV: "test",
        STREAMERAI_DATA_DIR: dir,
      }),
    });
    const service = new BuiltinInference(
      database,
      root,
      undefined,
      detectHardware,
    );
    const status = async () =>
      (await app.inject({ url: "/api/v1/admin/inference" })).json();
    const prepare = (payload: object) =>
      app.inject({
        method: "POST",
        url: "/api/v1/admin/inference/prepare",
        payload,
      });
    const select = (provider: string, model: string) =>
      app.inject({
        method: "PUT",
        url: "/api/v1/inference/selection",
        payload: { mode: "api", provider, model },
      });
    return {
      app,
      root,
      status,
      prepare,
      select,
      service,
      close: async () => {
        await app.close();
        await service.close();
        database.close();
      },
    };
  }
  it.runIf(!!runtimes.cuda)(
    "only verifies measured offload and keeps a running family on GPU",
    async () => {
      const f = fixture(async () => ({
        accelerator: "cuda",
        gpu: "GPU",
        ramMiB: 16000,
        vramMiB: 8192,
        freeVramMiB: 512,
      }));
      try {
        const model = "qwen3-8b";
        const file = join(f.root, "models", model + ".gguf");
        const exe = executable(f.root, "cuda");
        mkdirSync(dirname(file), { recursive: true });
        mkdirSync(dirname(exe), { recursive: true });
        writeFileSync(file, "GGUF");
        writeFileSync(exe, "test");
        // The small test fixture stands in for an already installed 8B model.
        vi.spyOn(assets, "installAssets").mockResolvedValue(undefined);
        let measured: LlamaServer["gpuLayers"];
        vi.spyOn(
          LlamaServer.prototype,
          "generateStructured",
        ).mockImplementation(async function (this: LlamaServer) {
          this.gpuLayers = measured;
          return {
            output: { ready: true },
            finishReason: "completed",
          } as never;
        });
        vi.spyOn(LlamaServer.prototype, "pid", "get").mockReturnValue(123);
        const verify = () =>
          f.service.verify(
            { model, backend: "cuda", approvedBytes: 0 },
            new AbortController().signal,
          );
        expect(await verify()).toBe(false);
        expect((await f.service.status()).job?.message).toContain(
          "No model layers",
        );
        measured = { loaded: 0, total: 33 };
        expect(await verify()).toBe(false);
        expect(f.service.catalog().models).toHaveLength(0);
        measured = { loaded: 30, total: 33 };
        expect(await verify()).toBe(true);
        await f.service.generateStructured({ ...req, model }, context(), 4096);
        const status = await f.service.status(true);
        expect(status).toMatchObject({
          running: model,
          recommendedModel: model,
          runningBackend: "cuda",
          gpuLayers: measured,
          hardware: { freeVramMiB: 512 },
        });
        expect(
          status.models.find((m) => m.id === model)?.recommendedBackend,
        ).toBe("cuda");
        expect(
          status.models.find((m) => m.id === "qwen3.5-2b")?.recommendedBackend,
        ).toBe("cpu");
        await f.service.release();
        expect((await f.service.status()).recommendedModel).toBe("qwen3.5-4b");
      } finally {
        await f.close();
      }
    },
  );
  // Prepare and auto setup can each probe the GPU (2.5s NVIDIA + 3s Vulkan on Windows).
  it(
    "waits for consent before installing and refuses expired or changed downloads",
    { timeout: 20_000 },
    async () => {
      const f = fixture();
      const post = (path: string, payload: object) =>
        f.app.inject({
          url: "/api/v1/admin/inference/" + path,
          method: "POST",
          payload,
        });
      try {
        const model = "qwen3.5-2b";
        expect(
          (await f.prepare({ model, backend: "cpu", approvedBytes: 0 }))
            .statusCode,
        ).toBe(409);
        expect(
          (
            await post("auto", {
              profileId: "default",
              provider: "builtin",
              model,
            })
          ).statusCode,
        ).toBe(202);
        await vi.waitFor(
          async () =>
            expect((await f.status()).auto.stage).toBe("confirmation"),
          { timeout: 10_000 },
        );
        const { job, auto } = await f.status();
        expect(job).toBeNull();
        expect(auto.confirmation.downloads).toEqual([
          {
            action: expect.stringMatching(/Install llama.cpp/),
            bytes: expect.any(Number),
          },
          {
            action: expect.stringMatching(/Download/),
            bytes: expect.any(Number),
          },
        ]);
        const { id } = auto.confirmation;
        expect(
          (await post("auto/confirm", { id, accepted: "yes" })).statusCode,
        ).toBe(400);
        expect(
          (await post("auto/confirm", { id, accepted: false })).statusCode,
        ).toBe(200);
        expect(
          (await post("auto/confirm", { id, accepted: true })).statusCode,
        ).toBe(409);
        expect(await f.status()).toMatchObject({
          job: null,
          auto: { stage: "cancelled" },
        });
      } finally {
        await f.close();
      }
    },
  );
  it("rejects unknown profiles, model downloads outside the pinned catalog and non-CLI recommendations", async () => {
    const f = fixture();
    const post = (path: string, payload: object) =>
      f.app.inject({
        url: "/api/v1/admin/inference/" + path,
        method: "POST",
        payload,
      });
    try {
      expect((await post("auto", { profileId: "absent" })).statusCode).toBe(
        404,
      );
      for (const choice of [
        { provider: "builtin", model: "private.gguf" },
        { provider: "custom", model: "qwen3.5-2b" },
        { backend: "invalid" },
        { provider: "ollama", model: "qwen3.5:4b", backend: "cpu" },
        { provider: "ollama" },
        { model: "qwen3.5:4b" },
      ])
        expect(
          (await post("auto", { profileId: "default", ...choice })).statusCode,
        ).toBe(400);
      expect((await post("recommend", { provider: "ollama" })).statusCode).toBe(
        400,
      );
      expect(await f.status()).toMatchObject({ job: null, auto: null });
    } finally {
      await f.close();
    }
  });
  it("requires local files and a successful probe before activation and invalidates replacements", async () => {
    const f = fixture();
    try {
      const path = join(f.root, "models", opts.model + ".gguf");
      const exe = executable(f.root, "cpu");
      mkdirSync(dirname(path), { recursive: true });
      mkdirSync(dirname(exe), { recursive: true });
      writeFileSync(path, "GGUF");
      writeFileSync(exe, "test");
      const mock = vi
        .spyOn(LlamaServer.prototype, "generateStructured")
        .mockResolvedValue({
          output: { ready: true },
          finishReason: "completed",
        } as never);
      const fetcher = vi.fn();
      vi.stubGlobal("fetch", fetcher);
      expect((await f.status()).models.at(-1)).toMatchObject({
        id: opts.model,
        local: true,
        backend: null,
      });
      expect((await f.select("builtin", opts.model)).statusCode).toBe(400);
      for (const model of [
        "../evil",
        "D:\\bad",
        "missing",
        "https://bad.org/test",
      ]) {
        expect((await f.prepare({ model, backend: "cpu" })).statusCode).toBe(
          400,
        );
      }
      expect(
        (
          await f.prepare({
            model: opts.model,
            backend: "cpu",
            url: "https://bad.org",
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (await f.prepare({ model: opts.model, backend: "cpu" })).statusCode,
      ).toBe(202);
      await vi.waitFor(async () =>
        expect((await f.status()).job.stage).toBe("ready"),
      );
      expect(
        (await f.app.inject({ url: "/api/v1/inference/selection" })).json()
          .provider,
      ).toBe("ollama");
      expect((await f.select("builtin", opts.model)).json()).toMatchObject({
        provider: "builtin",
        available: true,
        reasoningEffort: "none",
        effectiveContextTokens: 4096,
      });
      expect(
        (await f.app.inject({ url: "/api/v1/inference/residency" })).json()
          .state,
      ).toBe("unloaded");
      expect(
        (
          await f.app.inject({
            url: "/api/v1/inference/models?provider=builtin",
          })
        ).json().recommendedModel,
      ).toBe(opts.model);
      await f.service.generateStructured(
        req,
        { ...context(), priority: "playback" },
        4096,
      );
      expect(mock).toHaveBeenLastCalledWith(
        expect.objectContaining({ model: opts.model }),
        expect.objectContaining({ priority: "playback" }),
      );
      expect(fetcher).not.toHaveBeenCalled();
      writeFileSync(path, "changed");
      expect(
        (await f.app.inject({ url: "/api/v1/inference/selection" })).json()
          .available,
      ).toBe(false);
      expect(f.service.catalog().models).toHaveLength(0);
    } finally {
      await f.close();
    }
  });
  it("rejects untrusted redirects and truncated archives, supports cancellation and cleans staging", async () => {
    const f = fixture();
    try {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(Response.redirect("https://example.com/hidden"))
        .mockResolvedValueOnce(new Response("broken"));
      vi.stubGlobal("fetch", fetcher);
      const input = { model: "qwen3.5-2b", backend: "cpu" };
      for (let i = 1; i <= 2; i++) {
        expect((await f.prepare(input)).statusCode).toBe(202);
        await vi.waitFor(async () =>
          expect((await f.status()).job.stage).toBe("failed"),
        );
        expect(fetcher).toHaveBeenCalledTimes(i);
        expect(readdirSync(f.root)).toEqual(["models"]);
      }
      fetcher.mockImplementation(
        (_url, { signal }) =>
          new Promise((_resolve, reject) =>
            signal.addEventListener("abort", () => reject(signal.reason)),
          ),
      );
      expect((await f.prepare(input)).statusCode).toBe(202);
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
      expect((await f.prepare(input)).statusCode).toBe(409);
      await f.app.inject({
        method: "DELETE",
        url: "/api/v1/admin/inference/prepare",
      });
      await vi.waitFor(async () =>
        expect((await f.status()).job.stage).toBe("cancelled"),
      );
      expect(readdirSync(f.root)).toEqual(["models"]);
    } finally {
      await f.close();
    }
  });
});
