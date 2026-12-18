import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { StreamerApi } from "../../api/client";
import { LocalAiStep } from "./LocalAiStep";

vi.mock("../AgentBackendSettings", () => ({
  AgentBackendSettings: () => null,
}));

afterEach(() => vi.unstubAllGlobals());

it("activates an installed model using a supported thinking level", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        runtime: "ready",
        runtimeVersion: "0.40.19",
        model: { name: "qwen3.5:4b", present: true },
        installedModels: ["qwen3.5:4b"],
        download: { state: "idle", error: null },
        resources: {
          memoryBytes: 16 * 1024 ** 3,
          freeDiskBytes: null,
          recommendedMemoryBytes: 8 * 1024 ** 3,
          estimatedModelBytes: 1,
          recommendedFreeDiskBytes: 1,
        },
      }),
    ),
  );
  const api = {
    getOllamaConfig: vi.fn().mockResolvedValue({ model: "qwen3.5:4b" }),
    getAgentSelection: vi
      .fn()
      .mockResolvedValue({ mode: "disabled", available: false }),
    connectLocalAgent: vi.fn().mockResolvedValue({ ok: true }),
    getAgentModels: vi.fn().mockResolvedValue({
      status: "available",
      models: [{ id: "qwen3.5:4b", reasoningEfforts: ["none", "high"] }],
    }),
    setAgentSelection: vi.fn().mockResolvedValue({ available: true }),
  } as unknown as StreamerApi;
  const onEnabledChange = vi.fn();
  render(
    <LocalAiStep
      api={api}
      profileId="default"
      enabled={false}
      onEnabledChange={onEnabledChange}
    />,
  );
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Optional Ollama setup"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Use this local model" }),
  );
  await waitFor(() =>
    expect(api.setAgentSelection).toHaveBeenCalledWith(
      expect.objectContaining({ model: "qwen3.5:4b", reasoningEffort: "none" }),
    ),
  );
  expect(onEnabledChange).toHaveBeenLastCalledWith(true);
});
