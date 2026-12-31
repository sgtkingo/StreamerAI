import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { StreamerApi } from "../api/client";
import { AgentBackendSettings } from "./AgentBackendSettings";
import { mcpConnectorLauncher } from "./McpHostSetup";
import { ToastProvider } from "./ToastProvider";
import { DEFAULT_HARNESS_SETTINGS } from "@streamer-ai/contracts";

function createApi(mode: "api" | "mcp" | "disabled" = "api") {
  const selection = {
    mode,
    provider: "ollama",
    reasoningEffort: "low",
    available: mode === "api",
    code: mode === "mcp" ? "MCP_HOST_REQUIRED" : "CONFIGURED",
    message: mode === "mcp" ? "Connect an external host." : "Ollama selected.",
  };
  return {
    getAgentSelection: vi.fn().mockResolvedValue(selection),
    getLocalAgent: vi.fn().mockResolvedValue({
      model: "qwen3.5:4b",
      baseUrl: "http://127.0.0.1:11434",
    }),
    getOllamaConfig: vi.fn().mockResolvedValue({
      model: "qwen3.5:4b",
      baseUrl: "http://127.0.0.1:11434",
    }),
    getCustomLocalAgent: vi.fn().mockResolvedValue({
      configured: false,
      baseUrl: "",
      model: "",
    }),
    saveCustomLocalAgent: vi.fn().mockResolvedValue({
      configured: true,
      baseUrl: "http://127.0.0.1:1234/v1",
      model: "local-model",
    }),
    verifyCustomLocalAgent: vi.fn().mockResolvedValue({ ok: true }),
    verifyCustomLocalCandidate: vi.fn().mockResolvedValue({ ok: true }),
    getLocalAgentCapabilities: vi.fn().mockResolvedValue({
      providers: [
        {
          provider: "ollama",
          detected: true,
          ready: true,
          code: "READY",
          message: "Ready",
          recommendedModel: "qwen3.5:4b",
        },
        {
          provider: "codex",
          detected: false,
          ready: false,
          code: "NOT_INSTALLED",
          message: "Not installed",
          recommendedModel: null,
        },
        {
          provider: "claude",
          detected: false,
          ready: false,
          code: "NOT_INSTALLED",
          message: "Not installed",
          recommendedModel: null,
        },
      ],
    }),
    getAgentModels: vi.fn().mockImplementation(async (provider: string) => ({
      provider,
      models: [
        {
          id: "fast-model",
          label: "Fast model",
          reasoningEfforts: ["none", "low", "medium", "high"],
        },
        { id: "fixed-model", label: "Fixed model", reasoningEfforts: ["low"] },
      ],
      recommendedModel: "fast-model",
      source: "provider",
      status: "available",
      message: "Models available.",
    })),
    getAgentApiKeyStatus: vi.fn().mockResolvedValue({ configured: false }),
    saveAgentApiKey: vi.fn().mockResolvedValue({ configured: true }),
    deleteAgentApiKey: vi.fn().mockResolvedValue({ configured: false }),
    getMcpHosts: vi.fn().mockResolvedValue({
      canManage: true,
      bridge: { available: true },
      serviceAccount: false,
      hosts: [],
    }),
    connectMcpHosts: vi.fn().mockResolvedValue({
      canManage: true,
      bridge: { available: true },
      serviceAccount: false,
      hosts: [],
      failures: [],
    }),
    removeMcpHost: vi.fn(),
    createMcpManualSetup: vi.fn(),
    startMcpConnector: vi.fn(),
    getMcpConnector: vi.fn(),
    setAgentSelection: vi.fn().mockImplementation(async (input) => ({
      ...input,
      available: input.mode !== "mcp",
      message: "Saved.",
    })),
    connectLocalAgent: vi.fn().mockResolvedValue({ ok: true }),
    verifyOllamaModel: vi.fn().mockResolvedValue({
      ok: true,
      model: "qwen3.5:4b",
      message: "Ready",
    }),
    pullLocalAgentModel: vi.fn().mockResolvedValue({
      ok: true,
      model: "qwen3.5:4b",
    }),
    discoverLocalAgents: vi.fn().mockResolvedValue({
      availableIds: ["ollama"],
      runtimeAvailable: true,
    }),
  } as unknown as StreamerApi;
}

function useBinaryLocalModels(api: StreamerApi) {
  vi.mocked(api.getAgentModels).mockImplementation(async (provider) => ({
    provider,
    models: [
      {
        id: "qwen3.5:4b",
        label: "Qwen",
        reasoningEfforts: ["none", "high"],
      },
      { id: "fixed-model", label: "Fixed model", reasoningEfforts: ["none"] },
    ],
    recommendedModel: "qwen3.5:4b",
    source: "local",
    status: "available",
    message: "Available",
  }));
}

describe("AgentBackendSettings", () => {
  it("saves household harness switches and restores only their defaults", async () => {
    const user = userEvent.setup();
    const api = createApi();
    const defaults = {
      wikipedia: true,
      parseFilters: true,
      retrySuggestions: true,
      playbackFallback: true,
    };
    api.getHarnessSettings = vi
      .fn()
      .mockResolvedValue({ ...defaults, parseFilters: false });
    api.saveHarnessSettings = vi.fn(async (value) => value);
    render(<AgentBackendSettings admin api={api} profileId="default" />);
    const panel = within(
      await screen.findByRole("region", { name: "Harness" }),
    );
    const wiki = await panel.findByRole("checkbox", {
      name: /Search Wikipedia/,
    });
    expect(wiki).toBeChecked();
    expect(
      panel.getByRole("checkbox", { name: /Find filters in my search/ }),
    ).not.toBeChecked();
    await user.click(wiki);
    expect(api.saveHarnessSettings).toHaveBeenCalledWith({
      ...defaults,
      parseFilters: false,
      wikipedia: false,
    });
    expect(wiki).not.toBeChecked();
    const reset = panel.getByRole("button", { name: "Restore defaults" });
    vi.mocked(api.saveHarnessSettings).mockRejectedValueOnce(
      new Error("offline"),
    );
    await user.click(reset);
    expect(await panel.findByRole("alert")).toBeVisible();
    expect(wiki).not.toBeChecked();
    await user.click(reset);
    expect(api.saveHarnessSettings).toHaveBeenLastCalledWith(defaults);
    expect(await panel.findByText("Harness defaults restored.")).toBeVisible();
    expect(panel.getAllByRole("checkbox", { checked: true })).toHaveLength(5);
    const master = panel.getByRole("checkbox", { name: /Using our harness/ });
    await user.click(wiki);
    await user.click(master);
    expect(master).toBeEnabled();
    for (const item of panel.getAllByRole("checkbox").slice(1)) {
      expect(item).not.toBeChecked();
      expect(item).toBeDisabled();
    }
    await user.click(master);
    expect(wiki).toBeEnabled();
    expect(wiki).not.toBeChecked();
    expect(panel.getAllByRole("checkbox", { checked: true })).toHaveLength(4);
  });
  it("offers a single automatic setup in the guide and adopts the verified local family", async () => {
    const api = createApi();
    const user = userEvent.setup();
    const selected = {
      provider: "builtin" as const,
      automatic: true,
      mode: "api" as const,
      model: "qwen3.5-2b",
      effectiveModel: "qwen3.5-2b",
      code: "CONFIGURED",
      available: true,
      message: "Ready",
    };
    const initial = {
      provider: "ollama" as const,
      mode: "api" as const,
      available: false,
      code: "SETUP_REQUIRED",
      message: "Setup",
    };
    let finished = false;
    let started = false;
    vi.mocked(api.getAgentSelection).mockImplementation(async () =>
      finished ? selected : initial,
    );
    const ready = {
      stage: "ready" as const,
      provider: "builtin" as const,
      model: "qwen3.5-2b",
      message: "Ready",
    };
    const waiting = {
      ...ready,
      stage: "confirmation" as const,
      confirmation: {
        id: "request-1",
        downloads: [
          { action: "Install llama.cpp (CUDA)", bytes: 500000000 },
          { action: "Download Mini", bytes: 1500000000 },
        ],
      },
    };
    api.getBuiltinInference = vi.fn().mockImplementation(async () => ({
      build: "test",
      hardware: {
        gpu: "NVIDIA",
        ramMiB: 8000,
        vramMiB: 3000,
        freeVramMiB: 1500,
        accelerator: "cuda",
      },
      backends: ["cpu", "cuda"],
      recommendedModel: ready.model,
      models: [
        {
          id: ready.model,
          label: "GGUF",
          bytes: 1000,
          local: finished,
          backend: finished ? "cuda" : null,
          recommendedBackend: "cuda",
        },
      ],
      runtimeBytes: { cuda: 0 },
      job: null,
      auto: finished ? ready : started ? waiting : null,
      running: null,
      pending: 0,
    }));
    api.startAutoAgent = vi.fn().mockImplementation(async () => {
      started = true;
      return waiting;
    });
    api.confirmAutoAgent = vi.fn().mockImplementation(async () => {
      finished = true;
      return { ok: true };
    });
    const onChanged = vi.fn();
    render(
      <AgentBackendSettings
        admin
        api={api}
        profileId="default"
        onChanged={onChanged}
        guideAtTop
      />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Local provider")).toHaveValue("builtin"),
    );
    const local = within(
      screen.getByRole("heading", { name: "Local Agent" }).closest("article")!,
    );
    expect(local.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Download & activate",
      "Discover",
      "Auto",
      "Settings",
    ]);
    const devices = local.getByRole("group", { name: "Compute backend" });
    expect(within(devices).getByRole("radio", { name: /Auto/ })).toBeChecked();
    for (const [value, icon] of [
      ["auto", "gauge"],
      ["cpu", "cpu"],
      ["cuda", "gpu"],
    ]) {
      expect(
        devices.querySelector(
          `input[value="${value}"] + span [data-icon="${icon}"]`,
        ),
      ).toBeVisible();
    }
    expect(local.getByText(/1,500 \/ 3,000 MiB VRAM/)).toBeVisible();
    expect(
      within(local.getByLabelText("Model family"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(
      expect.arrayContaining(["Large · 8B", "Optimal · 4B", "Mini · 2B"]),
    );
    await user.click(local.getByRole("button", { name: "Discover" }));
    const results = within(
      await local.findByRole("region", { name: "Discovery results" }),
    );
    expect(results.getByText("Mini · 2B")).toBeVisible();
    expect(results.getByText("NVIDIA")).toBeVisible();
    expect(api.startAutoAgent).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: /A Guide to Choosing an Agent/ }),
    );
    const guide = within(
      await screen.findByRole("dialog", { name: "Agent choice guide" }),
    );
    expect(guide.queryByText(/Set up StreamerAI Inference/)).toBeNull();
    await user.click(guide.getByRole("radio", { name: /NVIDIA CUDA/ }));
    const auto = guide.getByRole("button", { name: "Auto" });
    await user.click(auto);
    expect(auto).toHaveAttribute("aria-busy", "true");
    expect(guide.queryByRole("button", { name: /Next/ })).toBeNull();
    expect(api.startAutoAgent).toHaveBeenCalledWith({
      profileId: "default",
      backend: "cuda",
    });
    const dialog = await screen.findByRole("dialog", {
      name: "Allow this download?",
    });
    expect(dialog).toHaveTextContent("Install llama.cpp (CUDA)");
    expect(dialog).toHaveTextContent("Download Mini");
    expect(dialog).toHaveTextContent("2.00 GB");
    expect(onChanged).not.toHaveBeenCalledWith(true);
    await user.click(
      within(dialog).getByRole("button", { name: "Allow download" }),
    );
    expect(api.confirmAutoAgent).toHaveBeenCalledWith({
      id: "request-1",
      accepted: true,
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(true));
    const locked = local.getByRole("radio", { name: /NVIDIA CUDA/ });
    expect(locked).toBeChecked();
    expect(locked).toBeDisabled();
    expect(local.getByText(/Last verified on CUDA/)).toBeVisible();
    expect(local.getByText(/loads the model on demand/)).toBeVisible();
    expect(local.getByRole("button", { name: "Auto" })).toBeDisabled();
    expect(api.startAutoAgent).toHaveBeenCalledTimes(1);
    expect(local.getByLabelText("Model family")).toHaveValue("qwen3.5-2b");
    expect(local.getByLabelText("Local provider")).toHaveDisplayValue(
      "Auto (llama.cpp)",
    );
    expect(local.getByLabelText("Model family")).toHaveDisplayValue(
      "Auto (Mini · 2B)",
    );
    await user.click(local.getByRole("button", { name: "Settings" }));
    expect(
      await local.findByRole("radio", { name: /NVIDIA CUDA/ }),
    ).toBeChecked();
    expect(local.getByLabelText("Local provider")).toBeEnabled();
    expect(local.getByLabelText("Model family")).toHaveDisplayValue(
      "Mini · 2B",
    );
    expect(api.setAgentSelection).not.toHaveBeenCalled();
  });
  it("keeps a verified idle Vulkan model locked across a new CUDA recommendation", async () => {
    const api = createApi();
    const user = userEvent.setup();
    const model = "qwen3-8b";
    vi.mocked(api.getAgentSelection).mockResolvedValue({
      mode: "api",
      provider: "builtin",
      available: true,
      automatic: true,
      model,
      effectiveModel: model,
      code: "CONFIGURED",
      message: "Ready",
    });
    api.startAutoAgent = vi.fn();
    api.getBuiltinInference = vi.fn().mockResolvedValue({
      hardware: {
        gpu: "NVIDIA RTX 4070",
        accelerator: "cuda",
        ramMiB: 32000,
        freeVramMiB: 7900,
        vramMiB: 8192,
      },
      backends: ["cpu", "cuda", "vulkan"],
      runtimeBytes: { cuda: 400000000, vulkan: 0 },
      recommendedModel: model,
      models: [
        {
          id: model,
          label: "Large",
          bytes: 1000,
          local: true,
          backend: "vulkan",
          recommendedBackend: "cuda",
        },
      ],
      running: null,
      job: null,
      pending: 0,
      build: "test",
    });
    render(<AgentBackendSettings api={api} profileId="default" />);
    const local = within(screen.getByText("Local Agent").closest("article")!);
    const vulkan = await local.findByRole("radio", { name: /Vulkan/ });
    await waitFor(() => expect(vulkan).toBeChecked());
    expect(vulkan).toBeDisabled();
    expect(local.getAllByRole("radio")).toHaveLength(1);
    expect(local.queryByText(/CUDA/)).toBeNull();
    expect(local.getByLabelText("Local provider")).toBeDisabled();
    expect(local.getByLabelText("Model family")).toBeDisabled();
    await user.click(local.getByRole("button", { name: "Discover" }));
    await local.findByRole("region", { name: "Discovery results" });
    expect(vulkan).toBeChecked();
    expect(local.queryByText("Download & activate")).toBeNull();
    await user.click(local.getByRole("button", { name: "Settings" }));
    const cuda = await local.findByRole("radio", { name: /NVIDIA CUDA/ });
    expect(cuda).toBeEnabled();
    expect(local.getByRole("radio", { name: /Vulkan/ })).toBeChecked();
    expect(local.queryByText("Download & activate")).toBeNull();
    await user.click(cuda);
    expect(await local.findByText("Download & activate")).toBeVisible();
    expect(api.startAutoAgent).not.toHaveBeenCalled();
  });

  it("activates a custom installed Ollama tag directly without a managed download", async () => {
    const api = createApi();
    const user = userEvent.setup();
    api.startAutoAgent = vi.fn();
    const model = "cinema:my-q4";
    vi.mocked(api.getAgentModels).mockResolvedValue({
      provider: "ollama",
      models: [{ id: model, label: model, reasoningEfforts: ["none"] }],
      recommendedModel: model,
      status: "available",
      source: "local",
      message: "Ready",
      ollamaConnected: true,
    });
    render(<AgentBackendSettings api={api} profileId="default" />);
    const local = within(screen.getByText("Local Agent").closest("article")!);
    await user.selectOptions(
      local.getByLabelText("Model family"),
      await local.findByRole("option", { name: model }),
    );
    await user.click(local.getByRole("button", { name: "Activate" }));
    expect(api.setAgentSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "ollama",
        model,
        reasoningEffort: "none",
      }),
    );
    expect(api.startAutoAgent).not.toHaveBeenCalled();
  });

  it("shows the running device and honours CPU when saving a different model during household setup", async () => {
    const api = createApi();
    const user = userEvent.setup();
    vi.mocked(api.getAgentSelection).mockResolvedValue({
      mode: "api",
      provider: "builtin",
      model: "qwen3.5-2b",
      effectiveModel: "qwen3.5-2b",
      available: true,
      code: "CONFIGURED",
      message: "Ready",
    });
    const status = {
      build: "test",
      hardware: {
        gpu: "NVIDIA",
        accelerator: "cuda",
        vramMiB: 8000,
        freeVramMiB: 4000,
        ramMiB: 16000,
      },
      backends: ["cpu", "cuda"],
      runtimeBytes: { cpu: 0, cuda: 0 },
      job: null,
      pending: 0,
      running: "qwen3.5-2b",
      runningBackend: "cuda",
      gpuLayers: { loaded: 28, total: 30 },
      recommendedModel: "qwen3.5-4b",
      models: ["qwen3.5-2b", "qwen3.5-4b"].map((id) => ({
        id,
        label: id,
        local: true,
        bytes: 1024,
        backend: "cuda",
        recommendedBackend: "cuda",
      })),
    };
    api.getBuiltinInference = vi.fn().mockResolvedValue(status);
    api.startAutoAgent = vi.fn().mockRejectedValue(Error("Test stop"));
    render(
      <AgentBackendSettings admin guideAtTop api={api} profileId="default" />,
    );
    expect(
      await screen.findByText(
        /Loaded · qwen3.5-2b · CUDA · 28\/30 layers on GPU/,
      ),
    ).toBeVisible();
    const devices = within(
      screen.getByRole("group", { name: "Compute backend" }),
    );
    const cpu = devices.getByRole("radio", { name: /^CPU/ });
    await user.click(cpu);
    await user.selectOptions(
      screen.getByLabelText("Model family"),
      "qwen3.5-4b",
    );
    expect(cpu).toBeChecked();
    const download = screen.getByRole("button", {
      name: "Download & activate",
    });
    expect(download.closest("article")).toContainElement(
      screen.getByLabelText("Model family"),
    );
    await user.click(download);
    expect(api.startAutoAgent).toHaveBeenCalledWith({
      profileId: "default",
      provider: "builtin",
      model: "qwen3.5-4b",
      backend: "cpu",
    });
    api.getBuiltinInference = vi.fn().mockResolvedValue({
      ...status,
      docker: true,
      hardware: { gpu: null, ramMiB: 16000, vramMiB: null },
    });
    await user.click(screen.getByRole("button", { name: "Discover" }));
    expect(
      await screen.findByText(/Docker cannot see an NVIDIA GPU/),
    ).toBeVisible();
    expect(devices.getByRole("radio", { name: /NVIDIA CUDA/ })).toBeDisabled();
  });
  it("shows download progress for the active Auto job and can cancel it", async () => {
    const api = createApi();
    const model = "qwen3.5-4b";
    api.getBuiltinInference = vi.fn().mockResolvedValue({
      recommendedModel: model,
      models: [],
      auto: {
        provider: "builtin",
        stage: "preparing",
        model,
        message: "Preparing…",
      },
      job: { stage: "downloading", model, total: 500, received: 125 },
    });
    api.startAutoAgent = vi.fn();
    api.cancelInference = vi.fn();
    render(<AgentBackendSettings api={api} profileId="default" />);
    expect(
      await screen.findByText(/Downloading files for qwen3\.5-4b · 25%/),
    ).toBeVisible();
    expect(
      screen.getByRole("progressbar", { name: "Model download" }),
    ).toHaveAttribute("value", "125");
    await userEvent.click(screen.getByRole("button", { name: "Cancel setup" }));
    expect(api.cancelInference).toHaveBeenCalledOnce();
    expect(api.startAutoAgent).not.toHaveBeenCalled();
  });
  it("uses Save agent preference for the sleep timer and its reset, retrying failed writes", async () => {
    const user = userEvent.setup();
    const api = createApi();
    api.getModelKeepAlive = vi.fn().mockResolvedValue({ minutes: 15 });
    api.saveModelKeepAlive = vi.fn(async (value) => value);
    render(<AgentBackendSettings api={api} profileId="default" admin />);
    const timer = await screen.findByLabelText("Sleep timer");
    const save = screen.getByRole("button", { name: "Save agent preference" });
    await waitFor(() => expect(timer).toBeEnabled());
    expect(screen.queryByText("Save idle time")).toBeNull();
    fireEvent.change(timer, { target: { value: "4" } });
    expect(api.saveModelKeepAlive).not.toHaveBeenCalled();
    await user.click(save);
    expect(api.saveModelKeepAlive).toHaveBeenCalledWith({ minutes: 30 });
    expect(api.setAgentSelection).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Restore default" }));
    expect(api.saveModelKeepAlive).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Context window (tokens)"), {
      target: { value: "8192" },
    });
    vi.mocked(api.saveModelKeepAlive).mockRejectedValueOnce(Error("offline"));
    await user.click(save);
    expect(api.setAgentSelection).toHaveBeenCalledWith(
      expect.objectContaining({ contextTokens: 8192 }),
    );
    expect(await screen.findByRole("alert")).toBeVisible();
    await user.click(save);
    expect(api.saveModelKeepAlive).toHaveBeenLastCalledWith({ minutes: 15 });
    expect(screen.queryByText("Unsaved sleep timer")).toBeNull();
  });
  it("saves the harness switch, discovers the signed-in CLI and applies its verified recommendation", async () => {
    const api = createApi();
    const user = userEvent.setup();
    useBinaryLocalModels(api);
    api.getHarnessSettings = vi
      .fn()
      .mockResolvedValue(DEFAULT_HARNESS_SETTINGS);
    api.saveHarnessSettings = vi.fn(async (value) => value);
    api.getModelKeepAlive = vi.fn().mockResolvedValue({ minutes: 15 });
    api.saveModelKeepAlive = vi.fn();
    vi.mocked(api.getLocalAgentCapabilities).mockResolvedValue({
      providers: [
        {
          provider: "claude",
          detected: true,
          ready: true,
          code: "READY",
          message: "Ready",
          recommendedModel: null,
        },
      ],
    });
    api.recommendCli = vi
      .fn()
      .mockResolvedValue({ model: "fixed-model", reasoningEffort: "none" });
    render(<AgentBackendSettings admin api={api} profileId="default" />);
    const local = within(
      screen.getByRole("heading", { name: "Local Agent" }).closest("article")!,
    );
    expect(
      local.queryByRole("checkbox", { name: /Using our harness/ }),
    ).toBeNull();
    await user.click(
      await screen.findByRole("checkbox", { name: /Using our harness/ }),
    );
    expect(api.saveHarnessSettings).toHaveBeenCalledWith({
      ...DEFAULT_HARNESS_SETTINGS,
      enabled: false,
    });
    expect(screen.getByLabelText("Sleep timer")).toBeEnabled();
    const external = within(
      screen
        .getByRole("heading", { name: "External Agent" })
        .closest("article")!,
    );
    await user.click(external.getByRole("radio", { name: "CLI" }));
    await waitFor(() =>
      expect(external.getByLabelText("CLI provider")).toHaveValue("claude"),
    );
    expect(screen.getByLabelText("Sleep timer")).toBeDisabled();
    await user.click(external.getByRole("button", { name: "Auto" }));
    expect(api.recommendCli).toHaveBeenCalledWith("claude");
    expect(api.setAgentSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "local",
        provider: "claude",
        model: "fixed-model",
        reasoningEffort: "none",
      }),
    );
    expect(api.saveAgentApiKey).not.toHaveBeenCalled();
  });
  it("prepares a private model on fresh setups and activates only after verification", async () => {
    const api = createApi();
    vi.mocked(api.getAgentSelection).mockResolvedValue({
      provider: "ollama",
      mode: "api",
      available: false,
      code: "SETUP_REQUIRED",
      message: "Setup required",
    });
    const model = {
      id: "test-4b",
      label: "Test",
      local: true,
      bytes: 1024,
      backend: null,
      recommendedBackend: "cuda" as const,
    };
    const status = {
      build: "b1",
      hardware: { ramMiB: 16000, gpu: "NVIDIA", vramMiB: 8000 },
      backends: ["cpu" as const, "cuda" as const],
      recommendedModel: model.id,
      models: [model],
      runtimeBytes: { cpu: 0, cuda: 400000000 },
      job: null,
      running: null,
      pending: 0,
    };
    api.getBuiltinInference = vi.fn().mockResolvedValue(status);
    api.prepareInference = vi
      .fn()
      .mockResolvedValue({ ...status, models: [{ ...model, backend: "cpu" }] });
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="default" />);
    expect(await screen.findByLabelText("GGUF model")).toHaveValue(model.id);
    const save = screen.getByRole("button", { name: "Save agent preference" });
    expect(save).toBeDisabled();
    await user.click(
      screen.getByRole("button", { name: "Download and verify" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("400.0 MB");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Download Test");
    await user.click(screen.getByRole("button", { name: "Decline" }));
    expect(api.prepareInference).not.toHaveBeenCalled();
    await user.click(screen.getByRole("radio", { name: /^CPU/ }));
    await user.click(screen.getByRole("button", { name: "Verify model" }));
    expect(api.prepareInference).toHaveBeenCalledWith({
      model: model.id,
      backend: "cpu",
      approvedBytes: 0,
    });
    expect(api.setAgentSelection).not.toHaveBeenCalled();
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    expect(api.setAgentSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "builtin",
        mode: "api",
        model: model.id,
        reasoningEffort: "none",
      }),
    );
    expect(api.connectLocalAgent).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText("Local provider"), "ollama");
    expect(screen.queryByLabelText("GGUF model")).toBeNull();
  });
  it("leaves the current backend selected if initial Ollama preflight fails", async () => {
    const api = createApi("mcp");
    const models = vi.mocked(api.getAgentModels).getMockImplementation()!;
    vi.mocked(api.getAgentModels).mockImplementation(async (...args) => ({
      ...(await models(...args)),
      ollamaConnected: false,
    }));
    vi.mocked(api.connectLocalAgent).mockResolvedValueOnce({
      ok: false,
      message: "The local model failed preflight.",
    } as Awaited<ReturnType<StreamerApi["connectLocalAgent"]>>);
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    const local = (
      await screen.findByRole("heading", { name: "Local Agent" })
    ).closest("article")!;
    await user.click(within(local).getByRole("button", { name: "Activate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The local model failed preflight.",
    );
    expect(api.setAgentSelection).not.toHaveBeenCalled();
  });
  it("switches shared settings to the local provider when its selector receives focus", async () => {
    const api = createApi("mcp");
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    const selector = await screen.findByRole("combobox", {
      name: "Local provider",
    });
    await user.click(selector);
    await waitFor(() =>
      expect(
        screen.queryByText("Set in your MCP host"),
      ).not.toBeInTheDocument(),
    );
    await user.click(
      screen.getByRole("button", { name: "Save agent preference" }),
    );
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "api", provider: "ollama" }),
      ),
    );
    expect(api.getAgentApiKeyStatus).not.toHaveBeenCalled();
  });

  it("connects Ollama when activation reports that setup is required", async () => {
    const api = createApi("disabled");
    vi.mocked(api.setAgentSelection).mockResolvedValueOnce({
      mode: "api",
      provider: "ollama",
      available: false,
      code: "SETUP_REQUIRED",
      message: "Connect Ollama.",
    } as never);
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    const local = (
      await screen.findByRole("heading", { name: "Local Agent" })
    ).closest("article")!;
    await user.click(within(local).getByRole("button", { name: "Activate" }));
    await waitFor(() =>
      expect(api.connectLocalAgent).toHaveBeenCalledWith({
        profileId: "viewer-2",
        baseUrl: "http://127.0.0.1:11434",
        model: "fast-model",
      }),
    );
  });
  it("shows a preflight error while reflecting the saved local selection", async () => {
    const api = createApi("mcp");
    vi.mocked(api.setAgentSelection).mockResolvedValueOnce({
      mode: "api",
      provider: "ollama",
      available: false,
      code: "SETUP_REQUIRED",
      message: "Connect Ollama.",
    } as never);
    vi.mocked(api.connectLocalAgent).mockResolvedValueOnce({
      ok: false,
      message: "Model could not start.",
    } as never);
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    const local = (
      await screen.findByRole("heading", { name: "Local Agent" })
    ).closest("article")!;
    await user.click(within(local).getByRole("button", { name: "Activate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Model could not start.",
    );
    expect(
      within(local).getByRole("button", { name: "Activate" }),
    ).toBeInTheDocument();
  });
  it("loads, saves and resets the context limit in Settings", async () => {
    const api = createApi();
    vi.mocked(api.getAgentSelection).mockResolvedValue({
      mode: "api",
      provider: "ollama",
      reasoningEffort: "low",
      available: true,
      code: "CONFIGURED",
      message: "Ready",
      contextTokens: 8192,
      effectiveContextTokens: 8192,
    });
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    const context = await screen.findByRole("spinbutton", {
      name: "Context window (tokens)",
    });
    await waitFor(() => expect(context).toHaveValue(8192));
    await user.clear(context);
    await user.type(context, "16384");
    const local = screen
      .getByRole("heading", { name: "Local Agent" })
      .closest("article")!;
    await user.click(within(local).getByRole("button", { name: "Active" }));
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenLastCalledWith(
        expect.objectContaining({ contextTokens: 16384 }),
      ),
    );
    await user.clear(context);
    await user.click(within(local).getByRole("button", { name: "Active" }));
    await waitFor(() => expect(api.setAgentSelection).toHaveBeenCalledTimes(2));
    expect(
      vi.mocked(api.setAgentSelection).mock.lastCall?.[0],
    ).not.toHaveProperty("contextTokens");
  });

  it("shows two cards, persists a single API agent and its key", async () => {
    const api = createApi();
    const changed = vi.fn();
    const user = userEvent.setup();
    render(
      <AgentBackendSettings
        api={api}
        profileId="viewer-2"
        onChanged={changed}
      />,
    );
    await screen.findByRole("heading", { name: "External Agent" });
    const external = screen
      .getByRole("heading", { name: "External Agent" })
      .closest("article")!;
    await user.selectOptions(
      within(external).getByLabelText("API provider"),
      "gemini",
    );
    await user.type(
      within(external).getByLabelText("API key"),
      "private-key-123",
    );
    await user.click(
      within(external).getByRole("button", { name: "Activate" }),
    );
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith({
        profileId: "viewer-2",
        mode: "api",
        provider: "gemini",
        reasoningEffort: "low",
      }),
    );
    expect(api.saveAgentApiKey).toHaveBeenCalledWith({
      profileId: "viewer-2",
      provider: "gemini",
      apiKey: "private-key-123",
    });
    expect(
      within(external).getByRole("button", { name: "Active" }),
    ).toHaveClass("is-active");
    expect(
      screen.getByRole("heading", { name: "Local Agent" }).closest("article"),
    ).not.toHaveClass("is-active");
    expect(changed).toHaveBeenCalledWith(true);
    expect(within(external).getByLabelText("API key")).toHaveValue("");
  });

  it("does not carry a local model into an external provider", async () => {
    const api = createApi();
    vi.mocked(api.getAgentSelection).mockResolvedValue({
      mode: "api",
      provider: "ollama",
      model: "fast-model",
      reasoningEffort: "low",
      available: true,
      code: "CONFIGURED",
      message: "Ollama selected.",
    });
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    const external = (
      await screen.findByRole("heading", { name: "External Agent" })
    ).closest("article")!;
    await user.type(
      within(external).getByLabelText("API key"),
      "private-key-123",
    );
    await user.click(
      within(external).getByRole("button", { name: "Activate" }),
    );
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith({
        profileId: "viewer-2",
        mode: "api",
        provider: "openai",
        reasoningEffort: "low",
      }),
    );
  });

  it("changes the thinking slider to match a model selected in Local Settings", async () => {
    const api = createApi();
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="default" />);
    const local = screen
      .getByRole("heading", { name: "Local Agent" })
      .closest("article")!;
    await user.click(within(local).getByRole("button", { name: "Settings" }));
    await within(local).findByText(/Automatic model: fast-model/);
    await user.selectOptions(
      within(local).getByLabelText("Local model"),
      "fixed-model",
    );
    const slider = screen.getByRole("slider", { name: "Thinking level" });
    expect(slider).toHaveAttribute("max", "0");
    expect(screen.getByText("Supported thinking: low.")).toBeInTheDocument();
    await user.selectOptions(
      within(local).getByLabelText("Local model"),
      "fast-model",
    );
    fireEvent.change(slider, { target: { value: "3" } });
    await user.click(
      screen.getByRole("button", { name: "Save agent preference" }),
    );
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith({
        profileId: "default",
        mode: "api",
        provider: "ollama",
        model: "fast-model",
        reasoningEffort: "high",
      }),
    );
  });

  it.each([false, true])(
    "uses the automatic model's actual thinking levels (onboarding: %s)",
    async (guideAtTop) => {
      const api = createApi();
      useBinaryLocalModels(api);
      const user = userEvent.setup();
      render(
        <AgentBackendSettings
          api={api}
          profileId="default"
          guideAtTop={guideAtTop}
        />,
      );
      const slider = screen.getByRole("slider", { name: "Thinking level" });
      await waitFor(() => expect(slider).toHaveAttribute("max", "1"));
      expect(slider).toHaveValue("0");
      const local = screen
        .getByRole("heading", { name: "Local Agent" })
        .closest("article")!;
      await user.click(within(local).getByRole("button", { name: "Settings" }));
      expect(
        within(local).getByText("Supported thinking: none, high."),
      ).toBeInTheDocument();
      await user.selectOptions(
        within(local).getByLabelText("Local model"),
        "fixed-model",
      );
      expect(slider).toHaveAttribute("max", "0");
      expect(slider).toBeDisabled();
      await user.selectOptions(within(local).getByLabelText("Local model"), "");
      expect(slider).toHaveAttribute("max", "1");
      fireEvent.change(slider, { target: { value: "1" } });
      expect(screen.getByText("High reasoning")).toBeInTheDocument();
      await user.click(
        screen.getByRole("button", { name: "Save agent preference" }),
      );
      await waitFor(() =>
        expect(api.setAgentSelection).toHaveBeenCalledWith({
          profileId: "default",
          mode: "api",
          provider: "ollama",
          reasoningEffort: "high",
        }),
      );
      expect(slider).toHaveAttribute("max", "1");
      expect(slider).toHaveValue("1");
    },
  );

  it("displays and saves effective high reasoning for a legacy low setting", async () => {
    const api = createApi();
    useBinaryLocalModels(api);
    vi.mocked(api.getAgentSelection).mockResolvedValue({
      mode: "api",
      provider: "ollama",
      reasoningEffort: "low",
      effectiveReasoningEffort: "high",
      available: true,
      code: "CONFIGURED",
      message: "Ready",
    });
    vi.mocked(api.setAgentSelection).mockImplementation(async (input) => ({
      ...input,
      reasoningEffort: "low",
      effectiveReasoningEffort: "high",
      available: true,
      code: "CONFIGURED",
      message: "Saved",
    }));
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <AgentBackendSettings api={api} profileId="default" />
      </ToastProvider>,
    );
    const slider = screen.getByRole("slider", { name: "Thinking level" });
    await waitFor(() => expect(slider).toHaveAttribute("max", "1"));
    expect(slider).toHaveValue("1");
    expect(screen.getByText("High reasoning")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Save agent preference" }),
    );
    expect(
      await screen.findByText("Agent preference saved."),
    ).toBeInTheDocument();
    expect(api.setAgentSelection).toHaveBeenCalledWith({
      profileId: "default",
      mode: "api",
      provider: "ollama",
      reasoningEffort: "high",
    });
    expect(slider).toHaveValue("1");
    expect(screen.getByText("High reasoning")).toBeInTheDocument();
  });

  it.each(["none", "high"] as const)(
    "preserves the displayed %s thinking level during automatic local activation",
    async (reasoningEffort) => {
      const api = createApi();
      useBinaryLocalModels(api);
      vi.mocked(api.getAgentSelection).mockResolvedValue({
        mode: "api",
        provider: "ollama",
        reasoningEffort,
        effectiveReasoningEffort: reasoningEffort,
        available: true,
        code: "CONFIGURED",
        message: "Ready",
      });
      const user = userEvent.setup();
      render(<AgentBackendSettings api={api} profileId="default" />);
      await waitFor(() =>
        expect(
          screen.getByRole("slider", { name: "Thinking level" }),
        ).toHaveAttribute("max", "1"),
      );
      await user.click(screen.getByRole("button", { name: "Auto" }));
      await waitFor(() =>
        expect(api.setAgentSelection).toHaveBeenCalledWith({
          profileId: "default",
          mode: "api",
          provider: "ollama",
          reasoningEffort,
        }),
      );
    },
  );

  it("does not advertise unsupported thinking levels when model discovery fails", async () => {
    const api = createApi();
    vi.mocked(api.getAgentModels).mockRejectedValue(
      new Error("Ollama unavailable"),
    );
    render(<AgentBackendSettings api={api} profileId="default" />);
    expect(
      await screen.findByText("Model capabilities unavailable"),
    ).toBeInTheDocument();
    const slider = screen.getByRole("slider", { name: "Thinking level" });
    expect(slider).toBeDisabled();
    expect(slider).toHaveAttribute("max", "0");
  });

  it("keeps separate model choices in Local and External Settings", async () => {
    const api = createApi();
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="default" />);
    const local = screen
      .getByRole("heading", { name: "Local Agent" })
      .closest("article")!;
    const external = screen
      .getByRole("heading", { name: "External Agent" })
      .closest("article")!;
    await user.click(within(local).getByRole("button", { name: "Settings" }));
    await within(local).findByRole("option", { name: "Fixed model" });
    await user.selectOptions(
      within(local).getByLabelText("Local model"),
      "fixed-model",
    );
    await user.click(
      within(external).getByRole("button", { name: "Settings" }),
    );
    await within(external).findByRole("option", { name: "Fast model" });
    await user.selectOptions(
      within(external).getByLabelText("External model"),
      "fast-model",
    );
    await user.click(within(local).getByRole("button", { name: "Settings" }));
    expect(within(local).getByLabelText("Local model")).toHaveValue(
      "fixed-model",
    );
    expect(
      screen.queryByText("Expert model and mode selection"),
    ).not.toBeInTheDocument();
  });

  it("supports MCP selection with host-owned thinking", async () => {
    const api = createApi();
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    const mcpOption = await screen.findByRole("radio", { name: "MCP" });
    await user.click(mcpOption);
    expect(
      screen.getByRole("slider", { name: "Thinking level" }),
    ).toBeDisabled();
    const external = screen
      .getByRole("heading", { name: "External Agent" })
      .closest("article")!;
    await user.click(
      within(external).getByRole("button", { name: "Activate" }),
    );
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith({
        profileId: "viewer-2",
        mode: "mcp",
        provider: "ollama",
        reasoningEffort: "low",
      }),
    );
    expect(
      screen.getByText(/The external MCP host chooses/),
    ).toBeInTheDocument();
  });

  it("finds agent hosts, installs StreamerAI MCP and activates MCP in one click", async () => {
    const api = createApi();
    const host = (id: string, name: string, state: string) => ({
      id,
      name,
      state,
      configPath: `/home/${id}`,
      restartHint: `Restart ${name}.`,
    });
    vi.mocked(api.getMcpHosts).mockResolvedValue({
      canManage: true,
      bridge: { available: true },
      serviceAccount: false,
      hosts: [
        host("claude-code", "Claude Code", "available"),
        host("codex", "Codex (ChatGPT)", "outdated"),
        host("claude-desktop", "Claude Desktop", "other-profile"),
        host("cursor", "Cursor", "not-detected"),
      ],
    } as never);
    vi.mocked(api.connectMcpHosts).mockResolvedValue({
      canManage: true,
      bridge: { available: true },
      serviceAccount: false,
      failures: [],
      hosts: [
        host("claude-code", "Claude Code", "installed"),
        host("codex", "Codex (ChatGPT)", "installed"),
        host("claude-desktop", "Claude Desktop", "other-profile"),
        host("cursor", "Cursor", "not-detected"),
      ],
    } as never);
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(await screen.findByRole("radio", { name: "MCP" }));
    const list = await screen.findByRole("list", {
      name: "Agents on this server",
    });
    expect(within(list).getByText("Claude Code")).toBeInTheDocument();
    expect(
      within(list).getByRole("button", { name: "Update Codex (ChatGPT)" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Also supported: Cursor/)).toBeInTheDocument();
    const external = screen
      .getByRole("heading", { name: "External Agent" })
      .closest("article")!;
    await user.click(
      within(external).getByRole("button", { name: "Activate" }),
    );
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith(
        expect.objectContaining({ profileId: "viewer-2", mode: "mcp" }),
      ),
    );
    expect(api.connectMcpHosts).toHaveBeenCalledWith("viewer-2", [
      "claude-code",
      "codex",
    ]);
    expect(
      await within(list).findAllByRole("button", { name: /^Remove from/ }),
    ).toHaveLength(2);
  });

  it("starts the user-side connector when the server runs as a service and asks for an agent restart", async () => {
    const api = createApi();
    const host = (
      id: string,
      name: string,
      state: string,
      connection?: { issuedAt: string; seenAt?: string },
    ) => ({
      id,
      name,
      state,
      configPath: `~/${id}`,
      restartHint: `Restart ${name}.`,
      ...(connection ? { connection } : {}),
    });
    const service = (hosts: ReturnType<typeof host>[]) => ({
      canManage: true,
      bridge: { available: true },
      serviceAccount: true,
      connector: { available: true },
      hosts,
    });
    vi.mocked(api.getMcpHosts).mockResolvedValue(
      service([
        host("claude-code", "Claude Code", "not-detected"),
        host("codex", "Codex (ChatGPT)", "not-detected"),
      ]) as never,
    );
    const url = "streamerai-agent://connect?server=x&ticket=t";
    vi.mocked(api.startMcpConnector).mockResolvedValue({
      ticket: "t",
      url,
      command: `& "node.exe" "connect.js" "${url}"`,
      expiresAt: "2026-11-15T12:00:00.000Z",
    });
    vi.mocked(api.getMcpConnector)
      .mockResolvedValueOnce({
        state: "waiting",
        expiresAt: "",
        detected: [],
        results: [],
      })
      .mockResolvedValue({
        state: "done",
        expiresAt: "",
        detected: ["claude-code", "codex"],
        results: [
          { id: "claude-code", ok: true },
          { id: "codex", ok: false, message: "config.toml is read-only" },
        ],
      });
    // The browser blocked the link: the command is offered immediately.
    const open = vi
      .spyOn(mcpConnectorLauncher, "open")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(await screen.findByRole("radio", { name: "MCP" }));
    expect(
      await screen.findByRole("button", {
        name: "Connect agents on this computer",
      }),
    ).toBeInTheDocument();
    vi.mocked(api.getMcpHosts).mockResolvedValue(
      service([
        host("claude-code", "Claude Code", "installed", {
          issuedAt: "2026-11-15T11:50:00.000Z",
        }),
        host("codex", "Codex (ChatGPT)", "not-detected"),
      ]) as never,
    );
    const external = screen
      .getByRole("heading", { name: "External Agent" })
      .closest("article")!;
    await user.click(
      within(external).getByRole("button", { name: "Activate" }),
    );
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith(
        expect.objectContaining({ profileId: "viewer-2", mode: "mcp" }),
      ),
    );
    expect(api.connectMcpHosts).not.toHaveBeenCalled();
    expect(api.startMcpConnector).toHaveBeenCalledWith("viewer-2");
    expect(open).toHaveBeenCalledWith(url);
    expect(
      screen.getByText(/StreamerAI Agent Connector/, { selector: "strong" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Nothing opened\?/)).toBeInTheDocument();
    expect(
      screen.getByText(`& "node.exe" "connect.js" "${url}"`),
    ).toBeInTheDocument();

    expect(
      await screen.findByText(/Claude Code connected/, undefined, {
        timeout: 5000,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Codex \(ChatGPT\): config\.toml is read-only/),
    ).toBeInTheDocument();
    const list = await screen.findByRole("list", {
      name: "Agents on this server",
    });
    expect(within(list).getByText("Restart needed")).toBeInTheDocument();
    expect(
      within(list).getByRole("button", { name: "Remove from Claude Code" }),
    ).toHaveTextContent("Disconnect");
    open.mockRestore();
  }, 15_000);

  it("checks a local agent automatically in the dialog and applies it", async () => {
    const api = createApi("disabled");
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(
      screen.getByRole("button", { name: /A Guide to Choosing an Agent/ }),
    );
    expect(
      screen.getByRole("dialog", { name: "Agent choice guide" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(await screen.findByText("Agent confirmed")).toBeInTheDocument();
    expect(api.getLocalAgentCapabilities).toHaveBeenCalledWith("viewer-2");
    expect(api.discoverLocalAgents).toHaveBeenCalledWith("viewer-2");
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(
      screen.getByText(
        /Choose from the thinking levels supported by this local model/,
      ),
    ).toBeInTheDocument();
    fireEvent.change(
      screen.getByRole("slider", { name: "Local model thinking level" }),
      {
        target: { value: "3" },
      },
    );
    const guide = screen.getByRole("dialog", { name: "Agent choice guide" });
    await user.type(
      within(guide).getByRole("spinbutton", {
        name: "Context window (tokens)",
      }),
      "8192",
    );
    await user.click(
      screen.getByRole("button", { name: "Apply recommendation" }),
    );
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith(
        expect.objectContaining({
          profileId: "viewer-2",
          mode: "api",
          provider: "ollama",
          reasoningEffort: "high",
          contextTokens: 8192,
        }),
      ),
    );
    expect(
      screen.queryByLabelText("Agent choice guide"),
    ).not.toBeInTheDocument();
  });

  it("opens the shared local configuration beside a static Check again icon", async () => {
    const api = createApi("disabled");
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(
      screen.getByRole("button", { name: /A Guide to Choosing an Agent/ }),
    );
    await user.click(screen.getByRole("button", { name: /Next/ }));
    const dialog = screen.getByRole("dialog", { name: "Agent choice guide" });
    const retry = await within(dialog).findByRole("button", {
      name: "Check again",
    });
    expect(retry.querySelector(".agent-backend__guide-target")).not.toHaveClass(
      "is-scanning",
    );
    const configuration = within(dialog).getByRole("button", {
      name: "Configuration",
    });
    expect(configuration).toHaveAttribute("aria-expanded", "false");
    await user.click(configuration);
    expect(configuration).toHaveAttribute("aria-expanded", "true");
    expect(within(dialog).getByLabelText("Ollama URL")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Connect Ollama" }),
    ).toBeInTheDocument();
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Local provider" }),
      "custom",
    );
    expect(within(dialog).getByLabelText("API URL")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Save Custom connection" }),
    ).toBeInTheDocument();
    expect(retry).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: /Next/ })).toBeDisabled();
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Local provider" }),
      "ollama",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Connect Ollama" }),
    );
    expect(
      await within(dialog).findByText("Agent confirmed"),
    ).toBeInTheDocument();
    expect(api.connectLocalAgent).toHaveBeenCalledWith({
      profileId: "viewer-2",
      model: "qwen3.5:4b",
      baseUrl: "http://127.0.0.1:11434",
    });
    expect(retry).toBeEnabled();
    await user.click(configuration);
    expect(configuration).toHaveAttribute("aria-expanded", "false");
  });
  it("shows every discovered local model and configures Custom", async () => {
    const api = createApi("disabled");
    vi.mocked(api.getLocalAgentCapabilities).mockResolvedValue({
      providers: [
        {
          provider: "ollama",
          detected: true,
          ready: true,
          code: "READY",
          message: "Ready",
          recommendedModel: "ollama-one",
        },
        {
          provider: "custom",
          detected: true,
          ready: true,
          code: "READY",
          message: "Ready",
          recommendedModel: "local-fast",
        },
      ],
    });
    vi.mocked(api.getAgentModels).mockImplementation(async (provider) => ({
      provider,
      models: (provider === "ollama"
        ? ["ollama-one", "ollama-two"]
        : ["local-fast", "local-quality"]
      ).map((id) => ({
        id,
        label: id,
        reasoningEfforts: ["none"],
      })),
      recommendedModel: provider === "ollama" ? "ollama-one" : "local-fast",
      source: "local",
      status: "available",
      message: "Models available.",
    }));
    vi.mocked(api.saveCustomLocalAgent).mockResolvedValue({
      configured: true,
      baseUrl: "http://127.0.0.1:1234/v1",
      model: "local-fast",
    });
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    const local = screen
      .getByRole("heading", { name: "Local Agent" })
      .closest("article")!;
    await user.click(within(local).getByRole("button", { name: "Discover" }));
    expect(
      await within(local).findByRole("list", { name: "Ollama models" }),
    ).toBeInTheDocument();
    expect(
      within(local).getByRole("list", { name: "Custom models" }),
    ).toBeInTheDocument();
    expect(
      within(local).getByRole("list", { name: "Ollama models" }),
    ).toHaveTextContent("ollama-two");
    expect(
      within(local).getByRole("option", { name: "ollama-two" }),
    ).toHaveValue("ollama-two");
    expect(within(local).getByText("local-quality")).toBeInTheDocument();
    await user.selectOptions(
      within(local).getByRole("combobox", { name: "Local provider" }),
      "custom",
    );
    await user.click(within(local).getByRole("button", { name: "Settings" }));
    expect(
      within(local).queryByRole("region", { name: "Discovery results" }),
    ).toBeNull();
    await user.type(
      within(local).getByLabelText("API URL"),
      "http://127.0.0.1:1234/v1",
    );
    await user.type(
      within(local).getByLabelText("Model", { exact: true }),
      "local-fast",
    );
    await user.click(
      within(local).getByRole("button", { name: "Save Custom connection" }),
    );
    await waitFor(() =>
      expect(api.saveCustomLocalAgent).toHaveBeenCalledWith({
        profileId: "viewer-2",
        baseUrl: "http://127.0.0.1:1234/v1",
        model: "local-fast",
      }),
    );
    await user.click(within(local).getByRole("button", { name: "Activate" }));
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: "custom",
          mode: "api",
          reasoningEffort: "none",
        }),
      ),
    );
  });
  it("requests the external provider and key inside the guide", async () => {
    const api = createApi("disabled");
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(
      await screen.findByRole("button", {
        name: /A Guide to Choosing an Agent/,
      }),
    );
    await user.click(
      screen.getByRole("button", { name: /Outside StreamerAI/ }),
    );
    await user.click(screen.getByRole("button", { name: /Next/ }));
    const dialog = screen.getByRole("dialog", { name: "Agent choice guide" });
    await user.selectOptions(
      within(dialog).getByLabelText("API provider"),
      "deepseek",
    );
    await waitFor(() =>
      expect(api.getAgentApiKeyStatus).toHaveBeenCalledWith(
        "deepseek",
        "viewer-2",
      ),
    );
    await user.click(within(dialog).getByRole("button", { name: /Next/ }));
    const keyField = within(dialog).getByLabelText("API key");
    await waitFor(() =>
      expect(keyField.closest("label")).toHaveClass("is-invalid"),
    );
    expect(keyField).toHaveFocus();
    expect(api.setAgentSelection).not.toHaveBeenCalled();
    await user.type(keyField, "private-key-123");
    await user.click(within(dialog).getByRole("button", { name: /Next/ }));
    await user.click(within(dialog).getByRole("button", { name: /Quality/ }));
    await user.click(
      within(dialog).getByRole("button", { name: "Apply recommendation" }),
    );
    await waitFor(() =>
      expect(api.saveAgentApiKey).toHaveBeenCalledWith({
        profileId: "viewer-2",
        provider: "deepseek",
        apiKey: "private-key-123",
      }),
    );
    expect(api.setAgentSelection).toHaveBeenCalledWith({
      profileId: "viewer-2",
      mode: "api",
      provider: "deepseek",
      reasoningEffort: "high",
    });
  });
  it("uses a saved key for the provider chosen in the guide", async () => {
    const api = createApi("disabled");
    vi.mocked(api.getAgentApiKeyStatus).mockImplementation(
      async (provider) => ({
        provider,
        configured: provider === "gemini",
      }),
    );
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(
      await screen.findByRole("button", {
        name: /A Guide to Choosing an Agent/,
      }),
    );
    await user.click(
      screen.getByRole("button", { name: /Outside StreamerAI/ }),
    );
    await user.click(screen.getByRole("button", { name: /Next/ }));
    const dialog = screen.getByRole("dialog", { name: "Agent choice guide" });
    await user.selectOptions(
      within(dialog).getByLabelText("API provider"),
      "gemini",
    );
    expect(
      await within(dialog).findByText(/A key is already saved/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Next/ }));
    await user.click(
      screen.getByRole("button", { name: "Apply recommendation" }),
    );
    await waitFor(() =>
      expect(api.setAgentSelection).toHaveBeenCalledWith({
        profileId: "viewer-2",
        mode: "api",
        provider: "gemini",
        reasoningEffort: "none",
      }),
    );
  });

  it("offers the Ollama installer when the local runtime is missing", async () => {
    const api = createApi("disabled");
    vi.mocked(api.getLocalAgentCapabilities).mockResolvedValue({
      providers: [
        {
          provider: "ollama",
          detected: false,
          ready: false,
          code: "NOT_FOUND",
          message: "Ollama not found",
          recommendedModel: null,
        },
      ],
    });
    vi.mocked(api.getAgentModels).mockImplementation(async (provider) => ({
      provider,
      models: [],
      recommendedModel: null,
      source: "local",
      status: "unavailable",
      message: "No models",
    }));
    vi.mocked(api.discoverLocalAgents).mockResolvedValue({
      availableIds: [],
      runtimeAvailable: false,
    });
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(
      screen.getByRole("button", { name: /A Guide to Choosing an Agent/ }),
    );
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(await screen.findByText("Ollama needed")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Download Ollama/ }),
    ).toHaveAttribute("href", "https://ollama.com/download");
    expect(screen.getByRole("button", { name: /Next/ })).toBeDisabled();
  });

  it("downloads a missing Ollama model and verifies it before proceeding", async () => {
    const api = createApi("disabled");
    let installed = false;
    vi.mocked(api.getLocalAgentCapabilities).mockImplementation(async () => ({
      providers: [
        {
          provider: "ollama",
          detected: installed,
          ready: false,
          code: "SETUP_REQUIRED",
          message: "Model required",
          recommendedModel: installed ? "qwen3.5:4b" : null,
        },
      ],
    }));
    vi.mocked(api.getAgentModels).mockImplementation(async (provider) => ({
      provider,
      models:
        installed && provider === "ollama"
          ? [
              {
                id: "qwen3.5:4b",
                label: "qwen3.5:4b",
                reasoningEfforts: ["none"],
              },
            ]
          : [],
      recommendedModel:
        installed && provider === "ollama" ? "qwen3.5:4b" : null,
      source: "local",
      status: installed && provider === "ollama" ? "available" : "unavailable",
      message: installed ? "Available" : "No models",
    }));
    vi.mocked(api.pullLocalAgentModel).mockImplementation(async () => {
      installed = true;
      return { ok: true, model: "qwen3.5:4b" };
    });
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(
      screen.getByRole("button", { name: /A Guide to Choosing an Agent/ }),
    );
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(await screen.findByText("Model needed")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /Download model with Ollama/ }),
    );
    const dialog = screen.getByRole("dialog", { name: "Allow this download?" });
    expect(dialog).toHaveTextContent("Estimated download");
    expect(dialog).toHaveTextContent("3.32 GB");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(api.pullLocalAgentModel).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: /Download model with Ollama/ }),
    );
    await user.click(screen.getByRole("button", { name: "Allow download" }));
    expect(await screen.findByText("Agent confirmed")).toBeInTheDocument();
    expect(api.pullLocalAgentModel).toHaveBeenCalledWith(
      "viewer-2",
      "qwen3.5:4b",
    );
    expect(api.verifyOllamaModel).toHaveBeenCalledWith({
      profileId: "viewer-2",
      model: "qwen3.5:4b",
    });
    expect(api.connectLocalAgent).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Next/ })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    await user.click(
      screen.getByRole("button", { name: /Apply recommendation/ }),
    );
    expect(api.connectLocalAgent).toHaveBeenCalledWith({
      profileId: "viewer-2",
      model: "qwen3.5:4b",
      baseUrl: "http://127.0.0.1:11434",
    });
  });

  it("waits for a working Custom response before recommending it", async () => {
    const api = createApi("disabled");
    vi.mocked(api.getLocalAgentCapabilities).mockResolvedValue({
      providers: [
        {
          provider: "custom",
          detected: true,
          ready: true,
          code: "READY",
          message: "Model listed",
          recommendedModel: "local-model",
        },
      ],
    });
    vi.mocked(api.getAgentModels).mockImplementation(async (provider) => ({
      provider,
      models:
        provider === "custom"
          ? [
              {
                id: "local-model",
                label: "local-model",
                reasoningEfforts: ["none"],
              },
            ]
          : [],
      recommendedModel: provider === "custom" ? "local-model" : null,
      source: "local",
      status: provider === "custom" ? "available" : "unavailable",
      message: "Checked",
    }));
    vi.mocked(api.discoverLocalAgents).mockResolvedValue({
      availableIds: [],
      runtimeAvailable: false,
    });
    vi.mocked(api.verifyCustomLocalAgent)
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(
      screen.getByRole("button", { name: /A Guide to Choosing an Agent/ }),
    );
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(
      await screen.findByText(/didn’t answer our test/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Next/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /Check again/ }));
    expect(await screen.findByText("Agent confirmed")).toBeInTheDocument();
    expect(api.verifyCustomLocalAgent).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: /Next/ })).toBeEnabled();
  });

  it("verifies a new Custom address without saving it until Apply", async () => {
    const api = createApi("disabled");
    vi.mocked(api.getLocalAgentCapabilities).mockResolvedValue({
      providers: [],
    });
    vi.mocked(api.getAgentModels).mockImplementation(async (provider) => ({
      provider,
      models: [],
      recommendedModel: null,
      source: "local",
      status: "unavailable",
      message: "No models",
    }));
    vi.mocked(api.discoverLocalAgents).mockResolvedValue({
      availableIds: [],
      runtimeAvailable: false,
    });
    const user = userEvent.setup();
    render(<AgentBackendSettings api={api} profileId="viewer-2" />);
    await user.click(
      screen.getByRole("button", { name: /A Guide to Choosing an Agent/ }),
    );
    await user.click(screen.getByRole("button", { name: /Next/ }));
    await screen.findByText("Ollama needed");
    await user.click(
      screen.getByRole("button", { name: /Use a Custom local API/ }),
    );
    await user.type(
      screen.getByLabelText("Local API URL"),
      "http://127.0.0.1:1234/v1",
    );
    await user.type(screen.getByLabelText("Model name"), "local-fast");
    await user.click(
      screen.getByRole("button", { name: "Verify Custom agent" }),
    );
    expect(await screen.findByText("Agent confirmed")).toBeInTheDocument();
    expect(api.verifyCustomLocalCandidate).toHaveBeenCalledWith({
      profileId: "viewer-2",
      baseUrl: "http://127.0.0.1:1234/v1",
      model: "local-fast",
    });
    expect(api.saveCustomLocalAgent).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    await user.click(
      screen.getByRole("button", { name: "Apply recommendation" }),
    );
    expect(api.saveCustomLocalAgent).toHaveBeenCalledWith({
      profileId: "viewer-2",
      baseUrl: "http://127.0.0.1:1234/v1",
      model: "local-fast",
    });
  });
});

it("offers the native Client picker for the selected CLI and refreshes the available models", async () => {
  const api = createApi();
  const user = userEvent.setup();
  const cli = vi.fn(async (_provider: string, action: string) =>
    action === "inspect" ? "missing" : "connected",
  );
  vi.stubGlobal("streamerDesktop", { cli });
  try {
    render(<AgentBackendSettings admin api={api} profileId="default" />);
    await user.click(await screen.findByRole("radio", { name: "CLI" }));
    await screen.findByText(/Client could not find Codex/);
    const calls = vi.mocked(api.getLocalAgentCapabilities).mock.calls.length;
    await user.click(
      screen.getByRole("button", { name: "Choose executable…" }),
    );
    expect(cli).toHaveBeenCalledWith("codex", "pick");
    expect(
      await screen.findByRole("button", { name: "Disconnect CLI" }),
    ).toBeEnabled();
    await waitFor(() =>
      expect(
        vi.mocked(api.getLocalAgentCapabilities).mock.calls.length,
      ).toBeGreaterThan(calls),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
