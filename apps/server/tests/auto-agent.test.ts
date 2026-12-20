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
    runtimeBytes: {},
    hardware: { gpu: "GPU", vramMiB: 8000, ramMiB: 16000 },
    recommendedModel: "qwen3-8b",
    models: [],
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
    ollama: { prepare: vi.fn(async () => {}), close: vi.fn() },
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
  return { deps, setup, finish };
}
describe("Automatic local setup", () => {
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
    expect(deps.activate).toHaveBeenCalledWith("viewer", "builtin", "qwen3-8b");
    expect(deps.ollama.prepare).not.toHaveBeenCalled();
  });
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
    );
    expect(deps.checkOllama).toHaveBeenCalledWith(
      "viewer",
      "qwen3:8b",
      expect.any(AbortSignal),
    );
    expect(deps.activate).toHaveBeenCalledWith("viewer", "ollama", "qwen3:8b");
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
        );
      else expect(deps.activate).not.toHaveBeenCalled();
    },
  );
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
