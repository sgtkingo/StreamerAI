import { describe, expect, it, vi } from "vitest";
import {
  AGENT_FAMILIES,
  DEFAULT_HARNESS_SETTINGS,
  agentFamily,
  type BuiltinInferenceStatus,
} from "@streamer-ai/contracts";
import {
  AutoAgentSetup,
  type AutoSetupDependencies,
} from "../src/services/auto-agent.js";
import { recommendedFamily } from "../src/services/builtin-inference.js";
import { ManagedOllama } from "../src/services/managed-ollama.js";
import {
  recommendCliModel,
  codexSchema,
} from "../src/integrations/cli-recommendation.js";
import type { AgentSession } from "../src/integrations/local-agent-host.js";
import type { AgentModelCatalog } from "../src/integrations/agent-model-catalog.js";
import {
  LiveContentCoordinator,
  AGENT_SCHEMA,
  type LiveContentCoordinatorOptions,
} from "../src/services/live-content-coordinator.js";

function fixture() {
  const status: BuiltinInferenceStatus = {
    build: "test",
    backends: ["cpu", "cuda"],
    runtimeBytes: { cuda: 0 },
    hardware: { gpu: "GPU", vramMiB: 8000, ramMiB: 16000 },
    recommendedModel: "qwen3-8b",
    models: AGENT_FAMILIES.map((f) => ({
      id: f.builtin,
      label: f.name,
      bytes: 4000000000,
      local: true,
      backend: null,
      recommendedBackend: "cuda",
    })),
    pending: 0,
    job: null,
    running: null,
  };
  const deps = {
    builtin: {
      status: vi.fn(async () => status),
      verify: vi.fn(async () => true),
      busy: false,
    },
    ollama: {
      prepare: vi.fn<AutoSetupDependencies["ollama"]["prepare"]>(
        async () => {},
      ),
      close: vi.fn(),
    },
    activate: vi.fn(async () => {}),
    checkOllama: vi.fn(async () => true),
    checkCustom: vi.fn(async (): Promise<string | null> => "user-model"),
  } satisfies AutoSetupDependencies;
  const setup = new AutoAgentSetup(deps);
  const finish = async () => {
    await vi.waitFor(() => expect(setup.busy).toBe(false), { interval: 2 });
    await setup.close();
    return setup.status;
  };
  return { deps, setup, finish, status };
}
describe("Automatic local setup", () => {
  it.each([2400, 2559, 2560, 2600])(
    "keeps a forced GPU on Mini at %i MiB free",
    async (freeVramMiB) => {
      const { setup, deps, finish, status } = fixture();
      status.hardware.accelerator = "cuda";
      status.hardware.freeVramMiB = freeVramMiB;
      status.recommendedModel = recommendedFamily(status.hardware).builtin;
      setup.start("viewer", undefined, "cuda");
      expect(await finish()).toMatchObject({
        stage: "ready",
        model: AGENT_FAMILIES[2].builtin,
      });
      expect(deps.builtin.verify).toHaveBeenCalledWith(
        expect.objectContaining({ backend: "cuda" }),
        expect.any(AbortSignal),
      );
    },
  );
  it("keeps the active GPU family when its own allocations leave little VRAM", async () => {
    const { setup, finish, status } = fixture();
    status.hardware.accelerator = "cuda";
    status.hardware.freeVramMiB = 500;
    status.running = AGENT_FAMILIES[0].builtin;
    status.runningBackend = "cuda";
    status.gpuLayers = { loaded: 29, total: 33 };
    setup.start("viewer", undefined, "cuda");
    expect(await finish()).toMatchObject({
      stage: "ready",
      model: status.running,
    });
  });
  it("chooses a CPU-sized family when the owner forces CPU on a GPU host", async () => {
    const { deps, setup, finish } = fixture();
    setup.start("viewer", undefined, "cpu");
    expect(await finish()).toMatchObject({
      stage: "ready",
      model: "qwen3.5-4b",
    });
    expect(deps.builtin.verify).toHaveBeenCalledWith(
      expect.objectContaining({ backend: "cpu" }),
      expect.any(AbortSignal),
    );
  });
  it("honours forced GPU even when Auto recommends CPU and never falls back silently", async () => {
    const { deps, setup, finish, status } = fixture();
    status.hardware.accelerator = "cuda";
    status.models[2]!.recommendedBackend = "cpu";
    deps.builtin.verify.mockResolvedValue(false);
    setup.start(
      "viewer",
      { provider: "builtin", family: AGENT_FAMILIES[2] },
      "cuda",
    );
    expect(await finish()).toMatchObject({ stage: "failed" });
    expect(deps.builtin.verify).toHaveBeenCalledWith(
      expect.objectContaining({ backend: "cuda" }),
      expect.any(AbortSignal),
    );
    expect(deps.ollama.prepare).not.toHaveBeenCalled();
    expect(deps.activate).not.toHaveBeenCalled();
  });
  it("rejects unavailable CUDA before downloading", async () => {
    const { setup, deps, finish } = fixture();
    setup.start("viewer", undefined, "cuda");
    expect(await finish()).toMatchObject({
      stage: "failed",
      message: expect.stringMatching(/unavailable/),
    });
    expect(deps.builtin.verify).not.toHaveBeenCalled();
    expect(deps.ollama.prepare).not.toHaveBeenCalled();
  });
  it.each([
    [16384, 7200, "Large"],
    [16000, 6000, "Optimal"],
    [16000, 3000, "Mini"],
    [8000, 0, "Optimal"],
    [6000, 0, "Mini"],
  ])(
    "chooses for %i MiB RAM and %i free VRAM",
    (ramMiB, freeVramMiB, wanted) => {
      const family = recommendedFamily({
        ramMiB,
        gpu: freeVramMiB ? "GPU" : null,
        vramMiB: freeVramMiB ? 24000 : null,
        freeVramMiB,
      });
      expect(family.name).toBe(wanted);
      expect(agentFamily(family.ollama)).toBe(agentFamily(family.builtin));
    },
  );
  it("activates llama.cpp only after verification and rejects concurrent downloads", async () => {
    const { deps, setup, finish } = fixture();
    setup.start("viewer");
    expect(() => setup.start("viewer")).toThrow("Busy");
    expect(deps.activate).not.toHaveBeenCalled();
    expect(await finish()).toMatchObject({
      stage: "ready",
      provider: "builtin",
      model: "qwen3-8b",
    });
    expect(deps.builtin.status).toHaveBeenCalledWith(true);
    expect(deps.activate).toHaveBeenCalledWith(
      "viewer",
      "builtin",
      "qwen3-8b",
      true,
    );
    expect(deps.ollama.prepare).not.toHaveBeenCalled();
  });
  it("uses a separate, single-use approval for fallback and stops on refusal", async () => {
    const { deps, setup, finish, status } = fixture();
    status.models[0]!.local = false;
    deps.builtin.verify.mockResolvedValue(false);
    deps.ollama.prepare.mockImplementation(
      async (_model, _signal, _notify, confirm) => {
        await confirm([{ action: "Download in Ollama", bytes: 5000000000 }]);
      },
    );
    const job = setup.start("viewer");
    await vi.waitFor(() => expect(job.stage).toBe("confirmation"));
    expect(job.confirmation?.downloads).toEqual([
      { action: "Download Large", bytes: 4000000000 },
    ]);
    expect(deps.builtin.verify).not.toHaveBeenCalled();
    const id = job.confirmation!.id;
    expect(setup.respond(id, true)).toBe(true);
    expect(setup.respond(id, true)).toBe(false);
    await vi.waitFor(() =>
      expect(job.confirmation?.downloads[0]?.action).toBe("Download in Ollama"),
    );
    expect(setup.respond(id, true)).toBe(false);
    expect(setup.respond(job.confirmation!.id, false)).toBe(true);
    expect((await finish())?.stage).toBe("cancelled");
    expect(deps.checkOllama).not.toHaveBeenCalled();
    expect(deps.checkCustom).not.toHaveBeenCalled();
    expect(deps.activate).not.toHaveBeenCalled();
  });
  it("cancels unanswered prompts after five minutes", async () => {
    const { deps, setup, status } = fixture();
    status.runtimeBytes.cuda = 1000000000;
    vi.useFakeTimers();
    try {
      const job = setup.start("viewer");
      await vi.advanceTimersByTimeAsync(0);
      expect(job.stage).toBe("confirmation");
      await vi.advanceTimersByTimeAsync(300000);
      expect(job.stage).toBe("cancelled");
      expect(job.confirmation).toBeUndefined();
      expect(deps.builtin.verify).not.toHaveBeenCalled();
      expect(deps.ollama.prepare).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      await setup.close();
    }
  });
  it.runIf(
    process.arch === "x64" && ["win32", "linux"].includes(process.platform),
  )(
    "lists the private service and model together before a fresh Ollama installation",
    async () => {
      const fetcher = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(Error("offline"));
      try {
        const ollama = new ManagedOllama("missing-ollama-store");
        const confirm = vi.fn().mockRejectedValue(Error("declined"));
        await expect(
          ollama.prepare(
            "qwen3.5:4b",
            new AbortController().signal,
            vi.fn(),
            confirm,
          ),
        ).rejects.toThrow("declined");
        expect(confirm).toHaveBeenCalledWith([
          {
            action: expect.stringMatching(/Install.*Ollama/),
            bytes: expect.any(Number),
          },
          {
            action: "Download qwen3.5:4b with Ollama",
            bytes: 3324173934,
            estimated: true,
          },
        ]);
        expect(fetcher).toHaveBeenCalledTimes(1);
      } finally {
        fetcher.mockRestore();
      }
    },
  );
  it.each([true, false])(
    "asks only for a missing model on a running Ollama server (present: %s)",
    async (present) => {
      const model = "qwen3.5:2b";
      const fetcher = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          Response.json({ models: present ? [{ name: model }] : [] }),
        )
        .mockResolvedValueOnce(Response.json({ status: "success" }));
      try {
        const ollama = new ManagedOllama("missing-ollama-store");
        const confirm = vi.fn(async () => {
          expect(fetcher).toHaveBeenCalledTimes(1);
        });
        await ollama.prepare(
          model,
          new AbortController().signal,
          vi.fn(),
          confirm,
        );
        expect(confirm).toHaveBeenCalledTimes(present ? 0 : 1);
        expect(fetcher).toHaveBeenCalledTimes(present ? 1 : 2);
        if (!present)
          expect(fetcher).toHaveBeenLastCalledWith(
            expect.stringMatching(/api\/pull$/),
            expect.objectContaining({ method: "POST" }),
          );
      } finally {
        fetcher.mockRestore();
      }
    },
  );
  it("prepares and tests Ollama when the runtime fails", async () => {
    const { deps, setup, finish } = fixture();
    deps.builtin.verify.mockRejectedValue(Error("unsupported"));
    setup.start("viewer");
    expect(await finish()).toMatchObject({
      stage: "ready",
      provider: "ollama",
    });
    expect(deps.ollama.prepare).toHaveBeenCalledWith(
      "qwen3:8b",
      expect.any(AbortSignal),
      expect.any(Function),
      expect.any(Function),
    );
    expect(deps.checkOllama).toHaveBeenCalledWith(
      "viewer",
      "qwen3:8b",
      expect.any(AbortSignal),
    );
    expect(deps.activate).toHaveBeenCalledWith(
      "viewer",
      "ollama",
      "qwen3:8b",
      true,
    );
    expect(deps.checkCustom).not.toHaveBeenCalled();
  });
  it.each([true, false])(
    "uses a configured Custom endpoint only when verified (%s)",
    async (ok) => {
      const { deps, setup, finish } = fixture();
      deps.builtin.verify.mockResolvedValue(false);
      deps.checkOllama.mockResolvedValue(false);
      if (!ok) deps.checkCustom.mockResolvedValue(null);
      setup.start("viewer");
      expect((await finish())?.stage).toBe(ok ? "ready" : "failed");
      if (ok)
        expect(deps.activate).toHaveBeenCalledWith(
          "viewer",
          "custom",
          "user-model",
          true,
        );
      else expect(deps.activate).not.toHaveBeenCalled();
    },
  );
  it("keeps explicitly selected model families in manual mode", async () => {
    const { setup, deps, finish } = fixture();
    setup.start("viewer", { provider: "builtin", family: AGENT_FAMILIES[2] });
    await finish();
    expect(deps.activate).toHaveBeenCalledWith(
      "viewer",
      "builtin",
      "qwen3.5-2b",
      false,
    );
  });
  it("keeps an explicit family and provider on failure", async () => {
    const { deps, setup, finish } = fixture();
    deps.builtin.verify.mockResolvedValue(false);
    setup.start("a", { provider: "builtin", family: AGENT_FAMILIES[2] });
    expect(await finish()).toMatchObject({
      stage: "failed",
      model: "qwen3.5-2b",
    });
    expect(deps.ollama.prepare).not.toHaveBeenCalled();
    expect(deps.activate).not.toHaveBeenCalled();
  });
  it("does not fall back or activate after cancellation", async () => {
    const { deps, setup, finish } = fixture();
    deps.builtin.verify.mockImplementation(async () => {
      setup.cancel();
      return false;
    });
    setup.start("a");
    expect((await finish())?.stage).toBe("cancelled");
    expect(deps.ollama.prepare).not.toHaveBeenCalled();
    expect(deps.activate).not.toHaveBeenCalled();
  });
});
describe("CLI model advice", () => {
  const catalog: AgentModelCatalog = {
    provider: "codex",
    models: [{ id: "fast", label: "Fast", reasoningEfforts: ["low"] }],
    recommendedModel: "fast",
    source: "local",
    status: "available",
    message: "ready",
  };
  const valid = { model: "fast", reasoningEffort: "low" };
  const ask = (sendMessage: AgentSession["sendMessage"]) =>
    recommendCliModel(
      catalog,
      { sendMessage } as AgentSession,
      AbortSignal.timeout(2000),
    );
  it("asks the default then probes the exact recommended ID and effort", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(JSON.stringify(valid))
      .mockResolvedValueOnce('{"ready":true}');
    expect(await ask(send)).toEqual(valid);
    expect(send.mock.calls[0]?.[3]).toBeUndefined();
    expect(send.mock.calls[1]?.[3]).toEqual(valid);
  });
  it.each([
    { ...valid, model: "unlisted" },
    { ...valid, reasoningEffort: "high" },
    { ...valid, endpoint: "untrusted" },
  ])(
    "rejects advice outside the discovered catalog or schema",
    async (choice) => {
      const send = vi.fn().mockResolvedValue(JSON.stringify(choice));
      await expect(ask(send)).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(1);
    },
  );
  it("requires a successful probe", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(JSON.stringify(valid))
      .mockResolvedValueOnce('{"ready":false}');
    await expect(ask(send)).rejects.toThrow(/respond/);
  });
  it("closes nested Codex schemas without mutating shared prompts", () => {
    const original = JSON.stringify(AGENT_SCHEMA);
    expect(codexSchema(AGENT_SCHEMA)).toMatchObject({
      additionalProperties: false,
      properties: {
        candidates: {
          items: {
            additionalProperties: false,
            required: expect.arrayContaining(["title", "kind"]),
          },
        },
      },
    });
    expect(JSON.stringify(AGENT_SCHEMA)).toBe(original);
  });
});
it("with the harness off passes the latest question and history without search instructions or a Wikipedia call", async () => {
  const stop = Error("captured");
  const generateStructured = vi.fn().mockRejectedValue(stop);
  const search = vi.fn();
  const coordinator = new LiveContentCoordinator({
    agent: { generateStructured },
    metadata: {},
    media: {},
    wikipedia: { search },
    harnessForProfile: () => ({ ...DEFAULT_HARNESS_SETTINGS, enabled: false }),
    inference: { model: "qwen3-8b", contextTokens: 4096, maxOutputTokens: 512 },
    localeForProfile: () => "en",
    integrationStateStore: { get: async () => ({ configured: true }) },
  } as unknown as LiveContentCoordinatorOptions);
  const message = "Show me only the second one.";
  await expect(
    coordinator.discover(
      {
        profileId: "default",
        sessionId: "session",
        idempotencyKey: "request-1",
        message,
      },
      new Date().toISOString(),
      {
        sessionId: "session",
        messages: [
          { role: "user", content: { message: "Recommend a film" } },
          {
            role: "assistant",
            content: { reply: "Try these.", titles: ["Arrival", "Dune"] },
          },
          { role: "user", content: { message } },
        ],
      },
    ),
  ).rejects.toBe(stop);
  expect(search).not.toHaveBeenCalled();
  expect(generateStructured).toHaveBeenCalledTimes(1);
  const request = generateStructured.mock.calls[0]![0];
  expect(request.messages.at(-1)).toEqual({ role: "user", content: message });
  expect(request.messages.map((m: { role: string }) => m.role)).toEqual([
    "user",
    "assistant",
    "user",
  ]);
  expect(request.outputJsonSchema).toEqual(AGENT_SCHEMA);
});
