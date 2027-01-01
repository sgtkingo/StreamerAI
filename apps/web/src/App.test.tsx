import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { AdminApp } from "./components/AdminApp";
import { ToastProvider } from "./components/ToastProvider";
import type { IntegrationCatalogItem, StreamerApi } from "./api/client";
import { DEFAULT_PLAYBACK_PREFERENCES } from "./playback-preferences";
import * as speechCapture from "./speech-capture";

it("fills the search field with the local transcript and searches without another Enter", async () => {
  const api = createApi();
  const spoken = "Najdi český film na večer";
  api.transcribeSpeech = vi.fn().mockResolvedValue({ text: spoken });
  vi.mocked(api.discover).mockImplementation(
    () => new Promise(() => undefined),
  );
  const capture = vi.spyOn(speechCapture, "captureSpeech").mockResolvedValue({
    finished: Promise.resolve(
      new Blob(["recorded audio"], { type: "audio/wav" }),
    ),
    stop: vi.fn(),
    cancel: vi.fn(),
  });
  window.history.replaceState({}, "", "/");
  const view = render(<App api={api} />);
  try {
    fireEvent.click(await screen.findByRole("button", { name: /alex/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Search by voice" }),
    );
    await waitFor(() =>
      expect(api.discover).toHaveBeenCalledWith(
        expect.objectContaining({ profileId: "default", message: spoken }),
        expect.any(AbortSignal),
      ),
    );
    expect(screen.getByLabelText(/ask streamerai/i)).toHaveValue(spoken);
    expect(api.transcribeSpeech).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
    capture.mockRestore();
  }
});

describe("quick questions before discovery", () => {
  async function start(
    plan:
      | Awaited<ReturnType<NonNullable<StreamerApi["planDiscovery"]>>>
      | Error
      | "pending",
  ) {
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    api.discoverFast = vi.fn().mockImplementation(() => new Promise(() => {}));
    api.planDiscovery =
      plan instanceof Error
        ? vi.fn().mockRejectedValue(plan)
        : plan === "pending"
          ? vi.fn().mockImplementation(() => new Promise(() => {}))
          : vi.fn().mockResolvedValue(plan);
    window.history.replaceState({}, "", "/");
    const view = render(
      <StrictMode>
        <App api={api} />
      </StrictMode>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /alex/i }));
    const input = await screen.findByLabelText(/ask streamerai/i);
    await waitFor(() =>
      expect(
        screen.queryByText("Loading your Home sections…"),
      ).not.toBeInTheDocument(),
    );
    const message = "A warm 90s comedy";
    fireEvent.change(input, { target: { value: message } });
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Find something" }));
    });
    return { api, input, message, view };
  }
  afterEach(() => {
    vi.useRealTimers();
  });
  it.each([
    [
      { question: "depth", recommended: "top" },
      /Deep search/i,
      { searchDepth: "deep" },
    ],
    [
      { question: "depth", recommended: "deep" },
      /Balanced/i,
      { searchDepth: "balanced" },
    ],
    [
      { question: "depth", recommended: "balanced" },
      /Quick search/i,
      { searchDepth: "top" },
    ],
    [
      { question: "format", recommended: "any" },
      /Series/i,
      { searchKind: "series" },
    ],
    [
      { question: "format", recommended: "any" },
      /Movies/i,
      { searchKind: "movie" },
    ],
  ] as const)(
    "waits for a click before sending the selected option (%j, %s)",
    async (plan, label, option) => {
      const { api, message } = await start(plan);
      expect(api.planDiscovery).toHaveBeenCalledWith(
        { profileId: "default", message, idempotencyKey: expect.any(String) },
        expect.any(AbortSignal),
      );
      expect(api.discoverFast).not.toHaveBeenCalled();
      expect(api.discover).not.toHaveBeenCalled();
      expect(api.getInferenceResidency).not.toHaveBeenCalled();
      vi.mocked(api.getInferenceResidency).mockImplementationOnce(
        () => new Promise(() => {}),
      );
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: label }));
      });
      await act(() => vi.advanceTimersByTimeAsync(12000));
      expect(api.discover).toHaveBeenCalledTimes(1);
      expect(api.discover).toHaveBeenCalledWith(
        expect.objectContaining({
          ...option,
          message,
          idempotencyKey: vi.mocked(api.planDiscovery!).mock.calls[0]![0]
            .idempotencyKey,
        }),
        expect.any(AbortSignal),
      );
      expect(api.discoverFast).not.toHaveBeenCalled();
    },
  );
  it("shows just the search reply when the selected depth yields no titles", async () => {
    const { api } = await start({ question: "depth", recommended: "balanced" });
    vi.mocked(api.discover).mockResolvedValueOnce({
      sessionId: "empty",
      mode: "live",
      stage: "completed",
      reply: "No matching titles.",
      bestMatch: null,
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Balanced/i }));
    });
    const results = within(
      screen.getByRole("region", { name: /a considered shortlist/i }),
    );
    expect(results.getByText("No matching titles.")).toBeInTheDocument();
    expect(results.queryByText(/no more suggestions/i)).not.toBeInTheDocument();
  });

  it("pauses and resumes the timer and applies only the recommended answer", async () => {
    const { api } = await start({ question: "depth", recommended: "deep" });
    expect(
      screen.getByRole("button", { name: /Deep search.*Recommended/i }),
    ).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    fireEvent.click(screen.getByRole("button", { name: "Pause countdown" }));
    await act(() => vi.advanceTimersByTimeAsync(12000));
    expect(api.discover).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Resume countdown" }));
    await act(() => vi.advanceTimersByTimeAsync(4900));
    expect(api.discover).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(api.discover).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.discover).mock.calls[0]![0].searchDepth).toBe("deep");
  });
  it("lets a viewer edit without starting or cancelling a server search", async () => {
    const { api, input, message } = await start({
      question: "depth",
      recommended: "top",
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit request" }));
    expect(input).toHaveValue(message);
    expect(input).toHaveFocus();
    expect(input).not.toHaveAttribute("readonly");
    await act(() => vi.advanceTimersByTimeAsync(12000));
    expect(api.discover).not.toHaveBeenCalled();
    expect(api.cancelDiscovery).not.toHaveBeenCalled();
  });
  it("does not choose on a hidden tab and defaults to both formats when visible again", async () => {
    const { api } = await start({ question: "format", recommended: "any" });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    try {
      fireEvent(document, new Event("visibilitychange"));
      await act(() => vi.advanceTimersByTimeAsync(15000));
      expect(api.discover).not.toHaveBeenCalled();
      hidden.mockReturnValue(false);
      fireEvent(document, new Event("visibilitychange"));
      await act(() => vi.advanceTimersByTimeAsync(8000));
      expect(api.discover).toHaveBeenCalledTimes(1);
      expect(vi.mocked(api.discover).mock.calls[0]![0]).not.toHaveProperty(
        "searchKind",
      );
    } finally {
      hidden.mockRestore();
    }
  });
  it("returns to the original request on Escape", async () => {
    const { api, input } = await start({
      question: "depth",
      recommended: "top",
    });
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(input).toHaveFocus();
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(api.discover).not.toHaveBeenCalled();
  });
  it("pauses while navigating answers with the keyboard", async () => {
    const { api } = await start({ question: "format", recommended: "any" });
    expect(
      screen.getByRole("group", { name: "How thoroughly should I search?" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    await act(() => vi.advanceTimersByTimeAsync(12000));
    expect(
      screen.getByRole("button", { name: "Resume countdown" }),
    ).toBeInTheDocument();
    expect(api.discover).not.toHaveBeenCalled();
  });
  it("uses the chosen depth and format in the same request", async () => {
    const { api } = await start({
      question: "format",
      recommended: "any",
      recommendedDepth: "top",
    });
    expect(
      screen.getByRole("button", { name: "Quick search", pressed: true }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Deep search" }));
    expect(api.discover).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Series/i }));
    });
    expect(api.discover).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.discover).mock.calls[0]![0]).toMatchObject({
      searchDepth: "deep",
      searchKind: "series",
    });
  });
  it("uses the new depth on timeout without asking a second question", async () => {
    const { api } = await start({
      question: "format",
      recommended: "any",
      recommendedDepth: "balanced",
    });
    await act(() => vi.advanceTimersByTimeAsync(7000));
    fireEvent.click(screen.getByRole("button", { name: "Quick search" }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(api.discover).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(api.discover).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.discover).mock.calls[0]![0].searchDepth).toBe("top");
  });
  it("cancels the timer on navigation", async () => {
    const { api, view } = await start({
      question: "depth",
      recommended: "top",
    });
    view.unmount();
    await act(() => vi.advanceTimersByTimeAsync(12000));
    expect(api.discover).not.toHaveBeenCalled();
  });
  it("uses explicit depth immediately without prompting", async () => {
    const { api } = await start({ question: null, searchDepth: "top" });
    expect(vi.mocked(api.discover).mock.calls[0]![0].searchDepth).toBe("top");
    expect(api.discoverFast).not.toHaveBeenCalled();
  });
  it("can stop analysis without starting a search", async () => {
    const { api, input } = await start("pending");
    const signal = vi.mocked(api.planDiscovery!).mock.calls[0]![1];
    expect(
      screen.getByText(/Checking what you’re looking for/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop search" }));
    expect(signal.aborted).toBe(true);
    expect(input).not.toHaveAttribute("readonly");
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(api.discoverFast).not.toHaveBeenCalled();
    expect(api.discover).not.toHaveBeenCalled();
  });
  it.each([
    { question: null },
    new Error("older server"),
    new DOMException("timeout", "TimeoutError"),
  ])("keeps ordinary parallel searches available (%s)", async (plan) => {
    const { api } = await start(plan);
    expect(api.discoverFast).toHaveBeenCalledTimes(1);
    expect(api.discover).toHaveBeenCalledTimes(1);
  });
});

function createApi(): StreamerApi {
  const integrations: IntegrationCatalogItem[] = [
    {
      id: "tmdb",
      name: "TMDB",
      description: "Movie and series details.",
      category: "metadata",
      planned: false,
      selected: false,
      configured: false,
      setup: { documentationUrl: null, supportsDisconnect: true },
    },
    {
      id: "webshare",
      name: "Webshare",
      description: "Find playable video.",
      category: "media",
      planned: false,
      selected: false,
      configured: false,
      setup: { documentationUrl: null, supportsDisconnect: true },
    },
    {
      id: "opensubtitles",
      name: "OpenSubtitles",
      description: "Find matching subtitles.",
      category: "subtitle",
      planned: true,
      selected: false,
      configured: false,
      setup: { documentationUrl: null, supportsDisconnect: true },
    },
  ];
  return {
    getIntegrations: vi.fn().mockResolvedValue({ items: integrations }),
    getMediaSourcePreferences: vi.fn().mockResolvedValue({
      mode: "auto",
      providerOrder: ["local-files", "webshare", "hellspy"],
      requireSeeking: false,
      requireDirectPlay: false,
    }),
    saveMediaSourcePreferences: vi.fn(),
    setIntegrationSelected: vi
      .fn()
      .mockImplementation(async (id, selected) => ({
        ...integrations.find((item) => item.id === id),
        selected,
      })),
    disconnectIntegration: vi.fn().mockResolvedValue(undefined),
    connectNetworkStorage: vi.fn(),
    recheckNetworkStorage: vi.fn(),
    getDownloadDestinations: vi.fn().mockResolvedValue({ roots: [] }),
    getDownloadStorage: vi.fn(),
    configureDownloadStorage: vi.fn(),
    addDownloadDestination: vi.fn(),
    removeDownloadDestination: vi.fn(),
    setLocalScanInterval: vi.fn(),
    getLocalFolders: vi.fn().mockResolvedValue({
      roots: [],
      extensions: ["mkv", "avi", "mp4"],
      availableExtensions: ["mkv", "avi", "mp4"],
      scan: { state: "idle", fileCount: 0, error: null, completedAt: null },
    }),
    addLocalFolder: vi.fn(),
    selectLocalFolder: vi.fn(),
    removeLocalFolder: vi.fn(),
    setLocalFormats: vi.fn(),
    scanLocalFolders: vi.fn(),
    getOfflineDownloads: vi.fn().mockResolvedValue({ items: [] }),
    startOfflineDownload: vi.fn(),
    cancelOfflineDownload: vi.fn(),
    getSetupStatus: vi.fn().mockResolvedValue({
      complete: true,
      tmdb: "not-configured",
      webshare: "not-configured",
      localAi: "not-configured",
      playback: false,
    }),
    connectTmdb: vi.fn().mockResolvedValue({
      ok: true,
      integrationId: "tmdb",
      status: "connected",
      messageCode: "CONNECTED",
      persistence: "secure-local",
    }),
    connectHellspy: vi.fn(),
    connectOpenSubtitles: vi.fn(),
    connectWebshareSubtitles: vi.fn(),
    connectWebshare: vi.fn().mockResolvedValue({
      ok: true,
      integrationId: "webshare",
      status: "connected",
      messageCode: "CONNECTED",
      persistence: "secure-local",
    }),
    detectLocalAi: vi.fn().mockResolvedValue({
      ok: true,
      message: "Ready",
      runtime: "Ollama",
      model: "qwen3.5:4b",
    }),
    getLocalAgent: vi.fn().mockResolvedValue({
      runtime: "Ollama",
      model: "qwen3.5:4b",
      baseUrl: "http://127.0.0.1:11434",
      manual: false,
    }),
    getOllamaConfig: vi.fn().mockResolvedValue({
      model: "qwen3.5:4b",
      baseUrl: "http://127.0.0.1:11434",
    }),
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
    getCustomLocalAgent: vi.fn().mockResolvedValue({
      configured: false,
      baseUrl: "",
      model: "",
    }),
    saveCustomLocalAgent: vi.fn(),
    verifyCustomLocalAgent: vi.fn().mockResolvedValue({ ok: true }),
    verifyCustomLocalCandidate: vi.fn().mockResolvedValue({ ok: true }),
    getAgentSelection: vi.fn().mockResolvedValue({
      mode: "api",
      provider: "ollama",
      available: true,
      code: "CONFIGURED",
      message: "Ollama API is selected.",
    }),
    getAgentModels: vi.fn().mockResolvedValue({
      provider: "ollama",
      models: [
        {
          id: "qwen3.5:4b",
          label: "qwen3.5:4b",
          reasoningEfforts: ["none", "low", "medium", "high"],
        },
      ],
      recommendedModel: "qwen3.5:4b",
      source: "local",
      status: "available",
      message: "Installed locally.",
    }),
    setAgentSelection: vi.fn(),
    saveAgentApiKey: vi.fn(),
    getAgentApiKeyStatus: vi.fn().mockResolvedValue({ configured: false }),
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
    connectLocalAgent: vi.fn().mockResolvedValue({
      ok: true,
      message: "Ready",
      runtime: "Ollama",
      model: "qwen3.5:4b",
      baseUrl: "http://192.168.1.10:11434",
      manual: true,
    }),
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
    getInferenceResidency: vi.fn().mockResolvedValue({
      state: "loaded",
      checkedAt: "2026-09-27T12:00:00.000Z",
    }),
    completeSetup: vi.fn().mockResolvedValue(undefined),
    getProfiles: vi.fn().mockResolvedValue({
      items: [
        {
          id: "default",
          name: "Alex",
          onboardingComplete: true,
          locale: "en",
          genres: ["Sci-fi"],
          prompt: "",
          playback: DEFAULT_PLAYBACK_PREFERENCES,
        },
      ],
      limit: 5,
    }),
    createProfile: vi.fn().mockResolvedValue({
      id: "profile-2",
      name: "Guest",
      onboardingComplete: false,
      locale: "en",
      genres: [],
      prompt: "",
      playback: DEFAULT_PLAYBACK_PREFERENCES,
    }),
    deleteProfile: vi.fn().mockResolvedValue(undefined),
    updateProfile: vi.fn().mockImplementation(async (_profileId, patch) => ({
      id: "default",
      name: "Alex",
      onboardingComplete: true,
      locale: "en",
      genres: ["Sci-fi"],
      prompt: "",
      playback: DEFAULT_PLAYBACK_PREFERENCES,
      ...patch,
    })),
    getHome: vi.fn().mockResolvedValue({
      profileId: "default",
      mode: "preview",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    }),
    setTitleLanguages: vi.fn(),
    getTitleDetail: vi.fn().mockImplementation(async (_profileId, titleId) => ({
      title: { id: titleId },
      series: null,
      related: [],
    })),
    recordTitleOpen: vi.fn().mockResolvedValue({ priority: "low" }),
    toggleTitlePriority: vi.fn().mockResolvedValue({ priority: "high" }),
    forceTitleSearch: vi
      .fn()
      .mockResolvedValue({ detail: null, foundSources: 0 }),
    forceEpisodeSearch: vi
      .fn()
      .mockResolvedValue({ detail: null, sources: [] }),
    discover: vi.fn().mockResolvedValue({
      sessionId: "session-1",
      mode: "preview",
      stage: "completed",
      reply: "Ready",
      bestMatch: null,
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    }),
    cancelDiscovery: vi.fn().mockResolvedValue(undefined),
    getLibrary: vi.fn().mockResolvedValue({ profileId: "default", items: [] }),
    addToLibrary: vi
      .fn()
      .mockResolvedValue({ profileId: "default", items: [] }),
    removeFromLibrary: vi.fn().mockResolvedValue(undefined),
    getHistory: vi.fn().mockResolvedValue({ profileId: "default", items: [] }),
    removeHistoryEvent: vi.fn().mockResolvedValue(undefined),
    clearHistory: vi.fn().mockResolvedValue(undefined),
    startPlayback: vi.fn().mockResolvedValue({
      ok: true,
      eventId: "event-1",
      library: { profileId: "default", items: [] },
      playback: {
        grantId: "grant-1",
        titleId: "sai:title:lake-house",
        providerId: "test-media",
        variantId: "variant-1",
        url: "https://media.example/stream",
        supportsHttpRange: true,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        embeddedSubtitles: [],
      },
    }),
    preparePlayback: vi.fn().mockResolvedValue({
      ok: true,
      playback: {
        grantId: "grant-1",
        titleId: "sai:title:lake-house",
        providerId: "test-media",
        variantId: "variant-1",
        url: "/api/v1/playback/grants/grant-1",
        supportsHttpRange: true,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        embeddedSubtitles: [],
      },
    }),
    checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
    getPlaybackManifest: vi.fn().mockResolvedValue({
      durationSeconds: 120,
      videoCodec: "h264",
      videoPixelFormat: "yuv420p",
      audioTracks: [],
      subtitleTracks: [],
    }),
    closePlayback: vi.fn().mockResolvedValue(undefined),
    savePlaybackProgress: vi.fn().mockResolvedValue(undefined),
  };
}

describe("onboarding", () => {
  it("opens setup directly for the first viewer", async () => {
    const api = createApi();
    vi.mocked(api.getSetupStatus).mockResolvedValue({
      complete: false,
      tmdb: "not-configured",
      webshare: "not-configured",
      localAi: "not-configured",
      playback: false,
    });
    render(<App api={api} />);
    expect(
      await screen.findByRole("heading", { name: /your cinema/i }),
    ).toBeInTheDocument();
    expect(api.getProfiles).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("heading", { name: /who's watching/i }),
    ).not.toBeInTheDocument();
  });

  it("opens setup if a completed installation has no viewer profiles", async () => {
    const api = createApi();
    vi.mocked(api.getProfiles).mockResolvedValue({ items: [], limit: 5 });
    render(<App api={api} />);
    expect(
      await screen.findByRole("heading", { name: /your cinema/i }),
    ).toBeInTheDocument();
  });

  it("guides a viewer through all five steps and opens the library", async () => {
    const user = userEvent.setup();
    const api = createApi();
    render(<App api={api} forceOnboarding />);

    expect(
      screen.getByRole("heading", { name: /your cinema/i }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /start setup/i }));

    await user.type(screen.getByLabelText(/display name/i), "Alex");
    await user.click(screen.getByLabelText("Sci-fi"));
    expect(
      screen.getByRole("combobox", { name: /^Primary audio language\b/ }),
    ).toHaveValue("cs");
    expect(
      screen.getByRole("combobox", { name: /^Secondary audio language\b/ }),
    ).toHaveValue("en");
    expect(screen.getByLabelText("Subtitles with primary audio")).toHaveValue(
      "off",
    );
    expect(screen.getByLabelText("Subtitles with secondary audio")).toHaveValue(
      "cs",
    );
    const check = screen.getByLabelText(/Ask if I’m still watching/);
    expect(check).toHaveValue("5");
    await user.selectOptions(check, "3");
    await user.click(screen.getByRole("button", { name: /continue/i }));

    expect(
      screen.getByRole("heading", { name: /connect once/i }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^continue/i }));

    expect(
      screen.getByRole("heading", { name: /an assistant for your cinema/i }),
    ).toBeInTheDocument();
    await screen.findByRole("heading", { name: "Local Agent" });
    await user.click(screen.getByRole("button", { name: /^continue/i }));

    expect(
      screen.getByRole("heading", { name: /welcome home, alex/i }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /enter streamer/i }));

    await user.click(await screen.findByRole("button", { name: /alex/i }));

    expect(
      await screen.findByRole("heading", {
        name: /what are you in the mood for/i,
      }),
    ).toBeInTheDocument();
    expect(api.completeSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        profile: expect.objectContaining({
          name: "Alex",
          preferences: ["Sci-fi"],
          playback: expect.objectContaining({ presenceCheckEpisodes: 3 }),
        }),
        localAiEnabled: true,
      }),
    );
  });

  it("clears a TMDB token after connecting and never renders it in status UI", async () => {
    const user = userEvent.setup();
    const api = createApi();
    render(
      <ToastProvider>
        <App api={api} forceOnboarding />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("button", { name: /start setup/i }));
    await user.type(screen.getByLabelText(/display name/i), "Alex");
    await user.click(screen.getByRole("button", { name: /continue/i }));

    await user.click(
      screen.getByRole("button", { name: /choose a movie database/i }),
    );
    await user.click(screen.getByRole("button", { name: /TMDB/i }));
    const secret = "secret-read-access-token-123";
    const tokenInput = screen.getByLabelText(/tmdb read access token/i);
    await user.type(tokenInput, secret);
    await user.click(
      screen.getByRole("button", { name: /verify and connect/i }),
    );

    await waitFor(() =>
      expect(screen.getByText(/connection verified/i)).toBeInTheDocument(),
    );
    expect(api.connectTmdb).toHaveBeenCalledWith(secret, "default");
    expect(screen.queryByDisplayValue(secret)).not.toBeInTheDocument();
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("status")).queryByText(secret),
    ).not.toBeInTheDocument();
  });

  it("clears the Webshare password after local connection", async () => {
    const user = userEvent.setup();
    const api = createApi();
    render(
      <ToastProvider>
        <App api={api} forceOnboarding />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("button", { name: /start setup/i }));
    await user.type(screen.getByLabelText(/display name/i), "Alex");
    await user.click(screen.getByRole("button", { name: /continue/i }));

    await user.click(
      screen.getByRole("button", { name: /choose a stream source/i }),
    );
    await user.click(screen.getByRole("button", { name: /Webshare/i }));
    await user.type(screen.getByLabelText(/username or email/i), "viewer");
    const password = "webshare-password-sentinel";
    const passwordInput = screen.getByLabelText(/^password$/i);
    await user.type(passwordInput, password);
    expect(passwordInput).toHaveAttribute("type", "password");
    await user.click(
      screen.getByRole("button", { name: /show webshare password/i }),
    );
    expect(passwordInput).toHaveAttribute("type", "text");
    await user.click(
      screen.getByRole("button", { name: /hide webshare password/i }),
    );
    expect(passwordInput).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: /connect webshare/i }));

    expect(
      await screen.findByText(/session token is stored/i),
    ).toBeInTheDocument();
    expect(api.connectWebshare).toHaveBeenCalledWith(
      "viewer",
      password,
      "default",
    );
    expect(screen.queryByDisplayValue(password)).not.toBeInTheDocument();
    expect(screen.queryByText(password)).not.toBeInTheDocument();
  });

  it("clearly identifies development-only memory storage", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.connectTmdb).mockResolvedValue({
      ok: true,
      integrationId: "tmdb",
      status: "connected",
      messageCode: "CONNECTED",
      persistence: "memory",
    });
    render(<App api={api} forceOnboarding />);

    await user.click(screen.getByRole("button", { name: /start setup/i }));
    await user.type(screen.getByLabelText(/display name/i), "Alex");
    await user.click(screen.getByRole("button", { name: /continue/i }));
    await user.click(
      screen.getByRole("button", { name: /choose a movie database/i }),
    );
    await user.click(screen.getByRole("button", { name: /TMDB/i }));
    await user.type(
      screen.getByLabelText(/tmdb read access token/i),
      "development-token-long-enough",
    );
    await user.click(
      screen.getByRole("button", { name: /verify and connect/i }),
    );

    expect(await screen.findByText(/held in memory only/i)).toBeInTheDocument();
  });
});

function adminApi(api: StreamerApi) {
  api.getInstallationStatus = vi.fn().mockResolvedValue({
    enabled: true,
    claimed: true,
    paired: true,
    role: "owner",
    householdReady: true,
  });
  api.getAuthStatus = vi.fn().mockResolvedValue({
    enabled: true,
    authenticated: true,
    householdReady: true,
    cloudConfigured: false,
    account: { id: "local", name: "Home", email: null, cloudLinked: false },
  });
  api.getAccount = vi.fn().mockResolvedValue({
    account: { id: "local", name: "Home", email: null, cloudLinked: false },
    devices: [],
    manageUrl: null,
  });
  return api;
}

describe("profile navigation", () => {
  it("shows already connected TMDB and Webshare in administration", async () => {
    const user = userEvent.setup();
    const api = createApi();
    const catalog = await api.getIntegrations();
    vi.mocked(api.getIntegrations).mockResolvedValue({
      items: catalog.items.map((item) =>
        item.id === "tmdb" || item.id === "webshare"
          ? { ...item, configured: true }
          : item,
      ),
    });
    render(<AdminApp api={adminApi(api)} />);
    await user.click(await screen.findByRole("button", { name: /^Services$/ }));

    const databases = screen.getByRole("region", { name: "Movie databases" });
    const streams = screen.getByRole("region", { name: "Stream sources" });
    expect(
      await within(databases).findByRole("heading", { name: "TMDB" }),
    ).toBeInTheDocument();
    expect(
      within(streams).getByRole("heading", { name: "Webshare" }),
    ).toBeInTheDocument();
    expect(within(databases).getByText("Connected")).toBeInTheDocument();
    expect(within(streams).getByText("Connected")).toBeInTheDocument();
  });

  it("opens profile pages, saves playback languages, and returns to the profile chooser", async () => {
    const user = userEvent.setup();
    const api = createApi();
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.click(
      screen.getByRole("button", { name: /profile menu for alex/i }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Settings" }));
    expect(
      screen.getByRole("heading", { name: "Settings" }),
    ).toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole("combobox", { name: /^Secondary audio language\b/ }),
      "de",
    );
    expect(
      screen.queryByLabelText("Automatically find subtitles"),
    ).not.toBeInTheDocument();
    await user.selectOptions(
      screen.getByLabelText("Subtitles with secondary audio"),
      "off",
    );
    await user.selectOptions(screen.getByLabelText("Subtitle size"), "150");
    await user.selectOptions(screen.getByLabelText("Subtitle font"), "mono");
    fireEvent.change(screen.getByLabelText("Subtitle color"), {
      target: { value: "#ffcc00" },
    });
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() =>
      expect(api.updateProfile).toHaveBeenCalledWith(
        "default",
        expect.objectContaining({
          playback: expect.objectContaining({
            secondaryAudioLanguage: "de",
            secondaryAudioSubtitleLanguage: "off",
            subtitleSizePercent: 150,
            subtitleFont: "mono",
            subtitleColor: "#ffcc00",
          }),
        }),
      ),
    );
    expect(
      screen.queryByRole("heading", { name: "Settings" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /profile menu for alex/i }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Preferences" }));
    await user.type(
      screen.getByLabelText("What do you like to watch?"),
      "Quiet autumn mysteries.",
    );
    await user.click(screen.getByRole("button", { name: "Save preferences" }));
    await waitFor(() =>
      expect(api.updateProfile).toHaveBeenCalledWith(
        "default",
        expect.objectContaining({ prompt: "Quiet autumn mysteries." }),
      ),
    );
    await user.click(
      screen.getByRole("button", { name: /profile menu for alex/i }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: /^switch profile$/i }),
    );
    expect(
      await screen.findByRole("heading", { name: /who's watching/i }),
    ).toBeInTheDocument();
  });

  it("shows one active agent card and discovers local providers", async () => {
    const user = userEvent.setup();
    const api = createApi();
    window.history.replaceState({}, "", "/");
    render(<AdminApp api={adminApi(api)} />);
    await user.click(await screen.findByRole("button", { name: /^Services$/ }));
    expect(screen.queryByRole("region", { name: "AI agent" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Agent$/ }));
    const section = screen.getByRole("region", { name: "AI agent" });
    expect(
      within(section).getByRole("heading", { name: "Local Agent" }),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole("heading", { name: "External Agent" }),
    ).toBeInTheDocument();
    const local = within(section)
      .getByRole("heading", { name: "Local Agent" })
      .closest("article")!;
    await user.click(within(local).getByRole("button", { name: "Settings" }));
    expect(
      within(local).getByText(/Automatic model: qwen3.5:4b/),
    ).toBeInTheDocument();
    await user.click(within(section).getByRole("button", { name: "Discover" }));
    await waitFor(() =>
      expect(api.getLocalAgentCapabilities).toHaveBeenCalledWith("default"),
    );
    const discovery = await within(local).findByRole("region", {
      name: "Discovery results",
    });
    const ollama = within(discovery).getByText("Ollama");
    expect(ollama.parentElement).toHaveTextContent("Ready");
    expect(
      within(discovery).getByRole("list", { name: "Ollama models" }),
    ).toHaveTextContent("qwen3.5:4b");
    expect(within(local).queryByLabelText("Ollama URL")).toBeNull();
    await user.click(within(local).getByRole("button", { name: "Settings" }));
    expect(discovery).not.toBeInTheDocument();
    expect(within(local).getByLabelText("Ollama URL")).toHaveValue(
      "http://127.0.0.1:11434",
    );
  });

  it("creates a profile from an available slot and opens its setup", async () => {
    const user = userEvent.setup();
    const api = createApi();
    render(<App api={api} />);
    await user.click(
      await screen.findByRole("button", { name: "Add profile" }),
    );
    await user.type(screen.getByLabelText("Profile name"), "Guest");
    await user.click(screen.getByRole("button", { name: "Create profile" }));
    await waitFor(() =>
      expect(api.createProfile).toHaveBeenCalledWith({
        name: "Guest",
        locale: "en",
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: /start setup/i }),
    );
    expect(screen.getByLabelText("Display name")).toHaveValue("Guest");
  });

  it("keeps profile creation unavailable when all five slots are occupied", async () => {
    const api = createApi();
    const initial = (await api.getProfiles()).items[0]!;
    vi.mocked(api.getProfiles).mockResolvedValue({
      items: Array.from({ length: 5 }, (_, index) => ({
        ...initial,
        id: `profile-${index}`,
        name: `Viewer ${index}`,
      })),
      limit: 5,
    });
    render(<App api={api} />);
    expect(
      await screen.findByRole("heading", { name: /who's watching/i }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Add profile" }),
    ).not.toBeInTheDocument();
  });

  it("reopens onboarding for the selected profile", async () => {
    const user = userEvent.setup();
    const api = createApi();
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.click(
      screen.getByRole("button", { name: /profile menu for alex/i }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Settings" }));
    await user.click(
      screen.getByRole("button", { name: "Run the setup guide again" }),
    );
    await user.click(screen.getByRole("button", { name: /start setup/i }));
    expect(screen.getByLabelText("Display name")).toHaveValue("Alex");
    expect(
      screen.getByRole("combobox", { name: /^Primary audio language\b/ }),
    ).toHaveValue("cs");
    await user.click(screen.getByRole("button", { name: /^continue/i }));
    await user.click(screen.getByRole("button", { name: /enter streamer/i }));
    await waitFor(() =>
      expect(api.completeSetup).toHaveBeenCalledWith(
        expect.objectContaining({ profileId: "default" }),
      ),
    );
  });
});

describe("conversational Home", () => {
  const title = {
    id: "sai:title:lake-house",
    kind: "movie" as const,
    title: "The Lake House",
    originalTitle: null,
    year: 2006,
    synopsis: "A lakeside mailbox bridges two years.",
    posterUrl: null,
    backdropUrl: null,
    accentColor: "#6b4a3f",
    genres: ["Romance"],
    ratings: [{ source: "TMDB", value: 7.2, scale: 10, votes: 1200 }],
    matchPercent: 94,
    availability: "available" as const,
    availabilityProvider: "media-fixture",
    availabilityCheckedAt: "2026-09-27T12:00:00.000Z",
    formats: [
      {
        label: "1080p",
        container: "mkv",
        resolution: "1080p",
        videoCodec: "H.264",
        audioLanguages: ["en"],
        subtitleLanguages: ["cs"],
      },
    ],
    seriesCoverage: null,
    metadataProvider: "metadata-fixture",
    metadataValidatedAt: "2026-09-27T12:00:00.000Z",
    inLibrary: false,
    progressPercent: null,
  };

  it("opens the same detail view from a movie tile", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "preview",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [
        {
          id: "for-you",
          title: "Picks For You",
          subtitle: "Starting point",
          freshness: "fresh",
          items: [title],
        },
      ],
    });
    vi.mocked(api.getTitleDetail).mockResolvedValue({
      title,
      series: null,
      related: [],
    });
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.click(
      (
        await screen.findAllByRole("button", {
          name: "Details for The Lake House",
        })
      )[0]!,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Details for The Lake House",
    });
    expect(
      within(dialog).getByRole("heading", { name: "The Lake House" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("heading", { name: "More to watch" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("heading", { name: "Seasons & episodes" }),
    ).not.toBeInTheDocument();
  });

  it("announces an AI replacement after manually selecting a source", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getSetupStatus).mockResolvedValue({
      complete: true,
      tmdb: "connected",
      webshare: "connected",
      localAi: "connected",
      playback: true,
    });
    const selected = {
      id: "a".repeat(32),
      providerId: "webshare",
      candidateId: "manual",
      releaseName: "The.Lake.House.mkv",
      sizeBytes: 100,
      format: title.formats[0]!,
      seasonNumber: null,
      episodeNumber: null,
      checkedAt: title.metadataValidatedAt,
    };
    const movie = { ...title, sources: [selected] };
    const detail = { title: movie, series: null, related: [] };
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: title.metadataValidatedAt,
      sections: [
        {
          id: "for-you",
          title: "Picks For You",
          subtitle: "Starting point",
          freshness: "fresh",
          items: [movie],
        },
      ],
    });
    vi.mocked(api.getTitleDetail).mockResolvedValue(detail);
    vi.mocked(api.forceTitleSearch).mockResolvedValue({
      detail,
      foundSources: 1,
    });
    const prepared = await api.preparePlayback("default", title.id);
    vi.mocked(api.preparePlayback)
      .mockClear()
      .mockResolvedValue({
        ...prepared,
        playback: {
          ...prepared.playback,
          sourceId: "b".repeat(32),
          sourceFallback: "ai",
        },
      });
    render(
      <ToastProvider>
        <App api={api} />
      </ToastProvider>,
    );
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.click(
      (
        await screen.findAllByRole("button", {
          name: "Details for The Lake House",
        })
      )[0]!,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Details for The Lake House",
    });
    await user.click(
      within(dialog).getByRole("button", {
        name: "Search again for The Lake House",
      }),
    );
    await user.click(
      await within(dialog).findByRole("button", {
        name: /^Recommended.*Webshare/,
      }),
    );
    expect(api.preparePlayback).toHaveBeenCalledWith(
      "default",
      title.id,
      undefined,
      selected.id,
    );
    expect(
      await screen.findByText(
        "The selected source is unavailable. Playing the source chosen by AI.",
      ),
    ).toBeVisible();
    expect(
      await screen.findByRole("dialog", { name: "Playing The Lake House" }),
    ).toBeVisible();
  });

  function seriesFixture() {
    const api = createApi();
    const show = {
      ...title,
      id: "sai:title:sample-show",
      kind: "series" as const,
      title: "Sample Show",
      seriesCoverage: {
        seasonsAvailable: 2,
        seasonsTotal: 2,
        episodesAvailable: 2,
        episodesTotal: 2,
        complete: true,
        nextEpisodeLabel: "S01 E01",
      },
    };
    vi.mocked(api.getSetupStatus).mockResolvedValue({
      complete: true,
      tmdb: "connected",
      webshare: "connected",
      localAi: "connected",
      playback: true,
    });
    const home: Awaited<ReturnType<StreamerApi["getHome"]>> = {
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [
        {
          id: "for-you",
          title: "Picks For You",
          subtitle: "Starting point",
          freshness: "fresh",
          items: [show],
        },
      ],
    };
    vi.mocked(api.getHome).mockResolvedValue(home);
    const detail: Awaited<ReturnType<StreamerApi["getTitleDetail"]>> = {
      title: show,
      related: [],
      series: {
        status: "complete",
        seasons: [
          {
            seasonNumber: 1,
            title: "Season One",
            episodes: [
              {
                seasonNumber: 1,
                episodeNumber: 1,
                title: "Pilot",
                airDate: null,
                availability: "available",
              },
            ],
          },
          {
            seasonNumber: 2,
            title: "Season Two",
            episodes: [
              {
                seasonNumber: 2,
                episodeNumber: 3,
                title: "Third Episode",
                airDate: null,
                availability: "available",
              },
            ],
          },
        ],
      },
    };
    vi.mocked(api.getTitleDetail).mockResolvedValue(detail);
    return { api, show, home, detail };
  }

  it.each(["desktop", "browser"])(
    "carries the five-episode count across player remounts and ends idle playback in %s",
    async (platform) => {
      const { api, detail, show } = seriesFixture();
      const first = detail.series!.seasons[0]!;
      vi.mocked(api.getTitleDetail).mockResolvedValue({
        ...detail,
        series: {
          ...detail.series!,
          seasons: [
            {
              ...first,
              episodes: Array.from({ length: 6 }, (_, i) => ({
                ...first.episodes[0]!,
                episodeNumber: i + 1,
              })),
            },
          ],
        },
      });
      const prepared = await api.preparePlayback("default", show.id);
      vi.mocked(api.preparePlayback)
        .mockClear()
        .mockImplementation(async (_profile, _title, episode) => ({
          ...prepared,
          playback: {
            ...prepared.playback,
            grantId: "episode-" + episode?.episodeNumber,
          },
        }));
      const quit = vi.fn().mockResolvedValue(undefined);
      const closeTab = vi
        .spyOn(window, "close")
        .mockImplementation(() => undefined);
      if (platform === "desktop") vi.stubGlobal("streamerDesktop", { quit });
      const pause = vi
        .spyOn(HTMLMediaElement.prototype, "pause")
        .mockImplementation(() => undefined);
      window.history.replaceState({}, "", "/");
      const view = render(<App api={api} />);
      try {
        fireEvent.click(await screen.findByRole("button", { name: /alex/i }));
        fireEvent.click(
          (
            await screen.findAllByRole("button", {
              name: "Details for Sample Show",
            })
          )[0]!,
        );
        const details = await screen.findByRole("dialog", {
          name: "Details for Sample Show",
        });
        fireEvent.click(
          (
            await within(details).findAllByRole("button", { name: /^play/i })
          )[0]!,
        );
        await screen.findByRole("button", { name: "Subtitles" });
        vi.useFakeTimers();
        for (let i = 1; i <= 5; i++) {
          const video = document.querySelector("video")!;
          video.currentTime = 120;
          await act(async () => {
            fireEvent.ended(video);
          });
          if (i < 5) {
            for (let tick = 0; tick < 5; tick++)
              await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
              });
            expect(document.querySelector("video")).not.toBe(video);
          }
        }
        expect(screen.getByText("Are you still there?")).toBeVisible();
        expect(quit).not.toHaveBeenCalled();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(60000);
        });
        expect(api.preparePlayback).toHaveBeenCalledTimes(5);
        expect(api.closePlayback).toHaveBeenCalledWith("episode-5");
        if (platform === "desktop") {
          expect(quit).toHaveBeenCalledOnce();
          expect(closeTab).not.toHaveBeenCalled();
        } else {
          expect(document.querySelector(".web-shutdown svg")).toBeTruthy();
          expect(closeTab).not.toHaveBeenCalled();
          await act(async () => {
            await vi.advanceTimersByTimeAsync(600);
          });
          expect(closeTab).toHaveBeenCalledOnce();
          expect(document.querySelector("video")).toBeNull();
          expect(
            screen.getByRole("button", { name: "Restart StreamerAI" }),
          ).toBeVisible();
        }
      } finally {
        view.unmount();
        pause.mockRestore();
        closeTab.mockRestore();
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    },
  );

  it("returns to the same season and resumes the saved episode after a slow progress write", async () => {
    const user = userEvent.setup();
    const { api, show, home, detail } = seriesFixture();
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.click(
      (
        await screen.findAllByRole("button", {
          name: "Details for Sample Show",
        })
      )[0]!,
    );
    const details = await screen.findByRole("dialog", {
      name: "Details for Sample Show",
    });
    await within(details).findByText(/Pilot/);
    await user.click(within(details).getByRole("button", { name: "Season 2" }));
    details.scrollTop = 180;
    await user.click(within(details).getByRole("button", { name: /play/i }));

    const player = await screen.findByRole("dialog", {
      name: /playing sample show/i,
    });
    expect(
      within(player).getByRole("heading", {
        name: /Sample Show.*S02E03.*Third Episode/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Details for Sample Show" }),
    ).not.toBeInTheDocument();
    expect(api.preparePlayback).toHaveBeenCalledWith("default", show.id, {
      seasonNumber: 2,
      episodeNumber: 3,
    });

    const video = player.querySelector("video")!;
    fireEvent.play(video);
    fireEvent.timeUpdate(video, { target: { currentTime: 1 } });
    let finishSave!: () => void;
    vi.mocked(api.savePlaybackProgress).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
    );
    await user.click(
      within(player).getByRole("button", { name: "Close player" }),
    );
    const returned = await screen.findByRole("dialog", {
      name: "Details for Sample Show",
    });
    expect(
      within(returned).getByRole("button", { name: "Season 2" }),
    ).toHaveClass("is-active");
    expect(within(returned).getByText(/Third Episode/)).toBeInTheDocument();
    expect(returned).toHaveProperty("scrollTop", 180);
    await waitFor(() => expect(player).not.toBeInTheDocument());
    expect(api.getTitleDetail).toHaveBeenCalledTimes(2);
    const saved = {
      ...show,
      resumeEpisode: { seasonNumber: 2, episodeNumber: 3 },
      resumePositionSeconds: 1,
      progressPercent: 100 / 120,
    };
    vi.mocked(api.getTitleDetail).mockResolvedValue({
      ...detail,
      title: saved,
    });
    vi.mocked(api.getHome).mockResolvedValue({
      ...home,
      sections: [{ ...home.sections[0]!, items: [saved] }],
    });
    await act(async () => finishSave());
    await within(returned).findByRole("button", { name: "Continue" });
    // Detail loads once on open, once for the player's episode list,
    // and once more when returning from playback.
    await waitFor(() => expect(api.getTitleDetail).toHaveBeenCalledTimes(3));

    await user.click(
      within(returned).getByRole("button", { name: "Close details" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Continue S02E03" }),
    );
    const quickPlayer = await screen.findByRole("dialog", {
      name: /playing sample show/i,
    });
    expect(
      await within(quickPlayer).findByRole("heading", {
        name: /Sample Show.*S02E03.*Third Episode/,
      }),
    ).toBeInTheDocument();
    expect(
      await within(quickPlayer).findByText(/Pick up at 0:01/),
    ).toBeVisible();
  });

  it("opens and plays the exact episode returned by search", async () => {
    const user = userEvent.setup();
    const api = createApi();
    const show = {
      ...title,
      id: "sai:tmdb:series:42",
      kind: "series" as const,
      title: "Naruto",
      availability: "partial" as const,
      seriesCoverage: {
        seasonsAvailable: 1,
        seasonsTotal: 1,
        episodesAvailable: 1,
        episodesTotal: 1,
        complete: false,
        nextEpisodeLabel: "S01 E01",
      },
    };
    vi.mocked(api.getSetupStatus).mockResolvedValue({
      complete: true,
      tmdb: "connected",
      webshare: "connected",
      localAi: "connected",
      playback: true,
    });
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    vi.mocked(api.getTitleDetail).mockResolvedValue({
      title: show,
      related: [],
      series: {
        status: "complete",
        seasons: [
          {
            seasonNumber: 1,
            title: "Season One",
            episodes: [
              {
                seasonNumber: 1,
                episodeNumber: 1,
                title: "Enter: Naruto Uzumaki!",
                synopsis: "Naruto begins his journey.",
                airDate: null,
                availability: "available",
              },
            ],
          },
        ],
      },
    });
    const response = {
      sessionId: "naruto-episode",
      mode: "live" as const,
      stage: "completed" as const,
      reply: "Episode found.",
      bestMatch: {
        title: show,
        reason: "Exact episode match.",
        episode: { seasonNumber: 1, episodeNumber: 1 },
        episodeTitle: "Enter: Naruto Uzumaki!",
        episodeSynopsis: "Naruto begins his journey.",
      },
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    };
    api.discoverFast = vi.fn().mockResolvedValue(response);
    vi.mocked(api.discover).mockResolvedValue(response);
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(screen.getByLabelText(/ask streamerai/i), "Naruto S01E01");
    await user.click(screen.getByRole("button", { name: "Find something" }));
    const results = await screen.findByRole("region", {
      name: /a considered shortlist/i,
    });
    expect(
      await within(results).findByRole("heading", {
        name: "Enter: Naruto Uzumaki!",
      }),
    ).toBeInTheDocument();
    expect(within(results).getByText("Naruto · S01E01")).toBeInTheDocument();
    expect(
      within(results).getByText("Naruto begins his journey."),
    ).toBeInTheDocument();
    expect(
      within(results).queryByRole("heading", { name: "Naruto" }),
    ).not.toBeInTheDocument();
    await user.click(within(results).getByRole("button", { name: "Details" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Details for Naruto S01E01",
    });
    expect(
      await within(dialog).findByText("Naruto begins his journey."),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("button", { name: "Close details" }),
    );
    await user.click(within(results).getByRole("button", { name: "Play" }));
    await waitFor(() =>
      expect(api.preparePlayback).toHaveBeenCalledWith("default", show.id, {
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    );
  });

  it("submits a natural-language request and renders the validated best match actions", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "preview",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [
        {
          id: "for-you",
          title: "Picks for You",
          subtitle: "Starting point",
          freshness: "fresh",
          items: [title],
        },
      ],
    });
    vi.mocked(api.discover).mockResolvedValue({
      sessionId: "session-1",
      mode: "live",
      stage: "completed",
      reply: "A warm seasonal match.",
      bestMatch: { title, reason: "Requested actor and autumn mood." },
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);

    await user.click(await screen.findByRole("button", { name: /alex/i }));

    await user.type(
      await screen.findByLabelText(/ask streamerai/i),
      "an autumn movie with Sandra Bullock",
    );
    await user.click(screen.getByRole("button", { name: /find something/i }));

    expect(
      await screen.findByText("Requested actor and autumn mood."),
    ).toBeInTheDocument();
    const results = screen.getByRole("region", {
      name: /a considered shortlist/i,
    });
    expect(
      within(results).getByRole("button", {
        name: /play/i,
      }),
    ).toBeInTheDocument();
    await user.click(
      within(results).getByRole("button", { name: /add to library/i }),
    );
    expect(api.addToLibrary).toHaveBeenCalledWith("default", title.id);
  });

  it("shows quick API matches while deep discovery runs and merges canonical duplicates", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    const quick = {
      sessionId: "parallel-session",
      mode: "live" as const,
      stage: "completed" as const,
      reply: "Quick matches are ready.",
      bestMatch: { title, reason: "Quick similarity match." },
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    };
    api.discoverFast = vi.fn().mockResolvedValue(quick);
    let finishDeep!: (
      value: Awaited<ReturnType<StreamerApi["discover"]>>,
    ) => void;
    vi.mocked(api.discover).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishDeep = resolve;
        }),
    );
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    expect(
      screen.queryByRole("checkbox", { name: /Wikipedia/i }),
    ).not.toBeInTheDocument();
    await user.type(
      screen.getByLabelText(/ask streamerai/i),
      "a romantic film",
    );
    await user.click(screen.getByRole("button", { name: "Find something" }));

    expect(
      await screen.findByText("Quick similarity match."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Stop search" }),
    ).toBeInTheDocument();
    const chat = screen.getByRole("complementary", {
      name: "StreamerAI chat",
    });
    expect(
      within(chat).getByRole("button", { name: "StreamerAI is searching" }),
    ).toBeDisabled();
    expect(
      within(chat).queryByLabelText("Quick reply to StreamerAI"),
    ).not.toBeInTheDocument();
    const quickRequest = vi.mocked(api.discoverFast).mock.calls[0]![0];
    const deepRequest = vi.mocked(api.discover).mock.calls[0]![0];
    expect(quickRequest).not.toHaveProperty("useWikipedia");
    expect(deepRequest).not.toHaveProperty("useWikipedia");
    expect(deepRequest).toMatchObject({
      sessionId: quickRequest.sessionId,
      idempotencyKey: quickRequest.idempotencyKey,
      createSession: true,
    });

    const moreTitles = [
      "Second Film",
      "Third Film",
      "Fourth Film",
      "Fifth Film",
      "Sixth Film",
      "Seventh Film",
      "Eighth Film",
    ].map((name, index) => ({
      ...title,
      id: `sai:title:option-${index}`,
      title: name,
      matchPercent: 81 - index * 2,
    }));
    finishDeep({
      ...quick,
      reply: "I found a richer shortlist. Is this what you had in mind?",
      bestMatch: { title, reason: "Contextual match." },
      available: moreTitles.map((candidate) => ({
        title: candidate,
        reason: "Another validated option.",
      })),
    });
    expect(await screen.findByText("Contextual match.")).toBeInTheDocument();
    expect(
      await within(chat).findByLabelText("Quick reply to StreamerAI"),
    ).toBeInTheDocument();
    const results = screen.getByRole("region", {
      name: /a considered shortlist/i,
    });
    expect(
      within(results).getAllByRole("heading", { name: "The Lake House" }),
    ).toHaveLength(1);
    expect(
      within(results).getByRole("heading", { name: "Second Film" }),
    ).toBeInTheDocument();
    const alternatives = within(results).getByRole("group", {
      name: "More matches",
    });
    expect(within(alternatives).getAllByRole("article")).toHaveLength(3);
    for (const name of ["Second Film", "Third Film", "Fourth Film"])
      expect(
        within(alternatives).getByRole("heading", { name }),
      ).toBeInTheDocument();
    expect(
      within(alternatives).queryByRole("heading", { name: "Fifth Film" }),
    ).not.toBeInTheDocument();
    expect(
      within(results).queryByRole("heading", { name: "Fifth Film" }),
    ).not.toBeInTheDocument();
    expect(
      within(results).getByRole("button", { name: "Show More" }),
    ).toBeInTheDocument();
    await user.click(
      within(results).getByRole("button", { name: "Show More" }),
    );
    expect(within(alternatives).getAllByRole("article")).toHaveLength(6);
    for (const name of ["Fifth Film", "Sixth Film", "Seventh Film"])
      expect(
        within(alternatives).getByRole("heading", { name }),
      ).toBeInTheDocument();
    expect(
      within(results).queryByRole("heading", { name: "Eighth Film" }),
    ).not.toBeInTheDocument();
    await user.click(
      within(results).getByRole("button", { name: "Show More" }),
    );
    expect(within(alternatives).getAllByRole("article")).toHaveLength(7);
    expect(
      within(alternatives).getByRole("heading", { name: "Eighth Film" }),
    ).toBeInTheDocument();
    expect(
      within(results).queryByRole("button", { name: "Show More" }),
    ).not.toBeInTheDocument();
    expect(
      await within(results).findByText(
        "Sorry, there are no more suggestions for this search.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the featured tile placeholder as soon as searching starts", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    api.discoverFast = vi.fn().mockImplementation(() => new Promise(() => {}));
    vi.mocked(api.discover).mockImplementationOnce(() => new Promise(() => {}));
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(screen.getByLabelText(/ask streamerai/i), "a mystery film");
    await user.click(screen.getByRole("button", { name: "Find something" }));

    const progress = screen.getByRole("region", { name: "Discovery progress" });
    expect(within(progress).getByText("Thinking so hard…")).toBeInTheDocument();
    expect(progress.querySelectorAll(".pipeline__dots > span")).toHaveLength(3);
    const results = screen.getByRole("region", {
      name: /a considered shortlist/i,
    });
    expect(
      within(results).getByText("Finding your best match…"),
    ).toBeInTheDocument();
    expect(results.querySelector(".shortlist-placeholder")).not.toBeNull();
    expect(
      within(results).queryByText(
        "Sorry, there are no more suggestions for this search.",
      ),
    ).not.toBeInTheDocument();
    const chat = screen.getByRole("complementary", {
      name: "StreamerAI chat",
    });
    expect(
      within(chat).getByRole("button", { name: "StreamerAI is searching" }),
    ).toBeDisabled();
    expect(
      within(chat).queryByLabelText("Quick reply to StreamerAI"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Stop search" }));
    const quickReply = await within(chat).findByLabelText(
      "Quick reply to StreamerAI",
    );
    expect(
      within(chat).getByRole("button", {
        name: /search stopped\. try another request/i,
      }),
    ).toBeEnabled();
    await user.type(quickReply, "a cozy comedy{Enter}");
    await waitFor(() => expect(api.discover).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.discover).mock.calls[1]?.[0]).toMatchObject({
      message: "a cozy comedy",
    });
    expect(vi.mocked(api.discover).mock.calls[1]?.[0]).toMatchObject({
      createSession: true,
    });
    expect(vi.mocked(api.discover).mock.calls[1]?.[0].sessionId).not.toBe(
      vi.mocked(api.discover).mock.calls[0]?.[0].sessionId,
    );
    expect(
      within(chat).getByRole("button", { name: "StreamerAI is searching" }),
    ).toBeDisabled();
  });

  it("shows a provisional match without probing and plays after the viewer clicks", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    const provisionalTitle = {
      ...title,
      availability: "unknown" as const,
      availabilityProvider: null,
      availabilityCheckedAt: null,
      formats: [],
    };
    api.discoverFast = vi.fn().mockResolvedValue({
      sessionId: "fast-promoted",
      mode: "live",
      stage: "completed",
      reply: "Checking the streaming source.",
      bestMatch: null,
      available: [],
      unavailable: [],
      unverified: [
        {
          title: provisionalTitle,
          reason: "Exact title match from TMDB.",
        },
      ],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    vi.mocked(api.discover).mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(screen.getByLabelText(/ask streamerai/i), "The Lake House");
    await user.click(screen.getByRole("button", { name: "Find something" }));

    const heading = await screen.findByRole("heading", {
      name: "The Lake House",
    });
    expect(api.checkPlayback).not.toHaveBeenCalled();
    expect(api.preparePlayback).not.toHaveBeenCalled();
    const play = within(heading.closest("article")!).getByRole("button", {
      name: "Play",
    });
    expect(play).toHaveClass("button--play-unverified");
    await user.click(play);
    expect(api.preparePlayback).toHaveBeenCalledWith(
      "default",
      provisionalTitle.id,
      undefined,
    );
    expect(
      await screen.findByRole("dialog", { name: /playing the lake house/i }),
    ).toBeVisible();
  });

  it("fuses a late exact fast hit with deep results without duplicate tiles", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    const panTau = {
      ...title,
      id: "sai:tmdb:tv:pan-tau",
      title: "Pan Tau",
      matchPercent: 83,
    };
    const wrongSuggestion = {
      ...title,
      id: "sai:tmdb:movie:unrelated",
      title: "The Magic Hat",
      matchPercent: 99,
    };
    let finishFast!: (
      value: Awaited<ReturnType<NonNullable<StreamerApi["discoverFast"]>>>,
    ) => void;
    api.discoverFast = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFast = resolve;
        }),
    );
    vi.mocked(api.discover).mockResolvedValueOnce({
      sessionId: "deep-first",
      mode: "live",
      stage: "completed",
      reply: "A contextual shortlist.",
      bestMatch: { title: wrongSuggestion, reason: "Agent suggestion." },
      available: [{ title: panTau, reason: "Agent also found this title." }],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });

    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(screen.getByLabelText(/ask streamerai/i), "Pan Tau");
    await user.click(screen.getByRole("button", { name: "Find something" }));
    const results = await screen.findByRole("region", {
      name: /a considered shortlist/i,
    });
    expect(
      within(results).getByRole("heading", { name: "The Magic Hat" }),
    ).toBeInTheDocument();

    finishFast({
      sessionId: "deep-first",
      mode: "live",
      stage: "completed",
      reply: "Exact database match.",
      bestMatch: { title: panTau, reason: "Exact title match." },
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    await waitFor(() =>
      expect(
        within(results)
          .getByRole("heading", { name: "Pan Tau" })
          .closest("article"),
      ).toHaveClass("title-card--hero"),
    );
    expect(
      within(results).getAllByRole("heading", { name: "Pan Tau" }),
    ).toHaveLength(1);
    expect(
      within(results).getAllByRole("heading", { name: "The Magic Hat" }),
    ).toHaveLength(1);
  });

  it("does not replace a chat refinement with a late initial fast response", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    let finishFast!: (
      value: Awaited<ReturnType<NonNullable<StreamerApi["discoverFast"]>>>,
    ) => void;
    api.discoverFast = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFast = resolve;
        }),
    );
    const refinedTitle = {
      ...title,
      id: "sai:title:refined",
      title: "A Better Fit",
    };
    vi.mocked(api.discover)
      .mockResolvedValueOnce({
        sessionId: "refinement-session",
        mode: "live",
        stage: "completed",
        reply: "Original answer. Is this what you had in mind?",
        bestMatch: { title, reason: "Initial suggestion." },
        available: [],
        unavailable: [],
        unverified: [],
        warnings: [],
        completedAt: "2026-09-27T12:00:00.000Z",
      })
      .mockResolvedValueOnce({
        sessionId: "refinement-session",
        mode: "live",
        stage: "completed",
        reply: "Refined answer. Is this a better fit?",
        bestMatch: { title: refinedTitle, reason: "Matches your feedback." },
        available: [],
        unavailable: [],
        unverified: [],
        warnings: [],
        completedAt: "2026-09-27T12:00:00.000Z",
      });

    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(
      screen.getByLabelText(/ask streamerai/i),
      "a romantic film",
    );
    await user.click(screen.getByRole("button", { name: "Find something" }));
    await user.click(
      await screen.findByRole("button", {
        name: /is this what you had in mind/i,
      }),
    );
    const chat = screen.getByRole("complementary", { name: "StreamerAI chat" });
    await user.type(
      within(chat).getByLabelText("Reply to StreamerAI"),
      "Less wistful, please",
    );
    await user.click(within(chat).getByRole("button", { name: "Send" }));
    expect(
      await within(chat).findByText("Refined answer. Is this a better fit?"),
    ).toBeInTheDocument();
    expect(vi.mocked(api.discover).mock.calls[1]?.[0]).toMatchObject({
      sessionId: "refinement-session",
      message: "Less wistful, please",
    });
    expect(vi.mocked(api.discoverFast).mock.calls[0]?.[1]?.aborted).toBe(true);

    const staleTitle = {
      ...title,
      id: "sai:title:stale-fast",
      title: "Stale Fast Suggestion",
    };
    await act(async () => {
      finishFast({
        sessionId: "refinement-session",
        mode: "live",
        stage: "completed",
        reply: "Late initial quick answer.",
        bestMatch: { title: staleTitle, reason: "Stale quick suggestion." },
        available: [],
        unavailable: [],
        unverified: [],
        warnings: [],
        completedAt: "2026-09-27T12:00:00.000Z",
      });
    });

    const results = screen.getByRole("region", {
      name: /a considered shortlist/i,
    });
    expect(
      within(results).getByRole("heading", { name: "A Better Fit" }),
    ).toBeInTheDocument();
    expect(
      within(results).queryByRole("heading", {
        name: "Stale Fast Suggestion",
      }),
    ).not.toBeInTheDocument();
    expect(within(chat).getByText("Less wistful, please")).toBeInTheDocument();
    expect(
      within(chat).getByText("Refined answer. Is this a better fit?"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Late initial quick answer."),
    ).not.toBeInTheDocument();
  });

  it("stops a reply search without accepting its late answer", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    const firstAnswer = {
      sessionId: "stopped-reply-session",
      mode: "live" as const,
      stage: "completed" as const,
      reply: "Original answer. Is this what you had in mind?",
      bestMatch: null,
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    };
    let finishReply!: (value: typeof firstAnswer) => void;
    vi.mocked(api.discover)
      .mockResolvedValueOnce(firstAnswer)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishReply = resolve;
          }),
      );

    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(screen.getByLabelText(/ask streamerai/i), "a quiet film");
    await user.click(screen.getByRole("button", { name: "Find something" }));
    await user.click(
      await screen.findByRole("button", {
        name: /original answer\. is this what you had in mind/i,
      }),
    );
    const chat = screen.getByRole("complementary", {
      name: "StreamerAI chat",
    });
    await user.type(
      within(chat).getByLabelText("Reply to StreamerAI"),
      "Make it lighter",
    );
    await user.click(within(chat).getByRole("button", { name: "Send" }));
    const stop = within(chat).getByRole("button", {
      name: "Stop reply search",
    });
    expect(stop).toBeEnabled();
    expect(within(chat).getByText("Rethinking your picks")).toBeInTheDocument();
    const followupRequest = vi.mocked(api.discover).mock.calls[1];
    expect(followupRequest?.[0]).toMatchObject({
      sessionId: "stopped-reply-session",
      message: "Make it lighter",
    });

    await user.click(stop);
    expect(followupRequest?.[1]?.aborted).toBe(true);
    expect(api.cancelDiscovery).toHaveBeenCalledWith(
      "default",
      followupRequest?.[0].idempotencyKey,
    );
    expect(within(chat).getByRole("button", { name: "Send" })).toBeEnabled();
    expect(within(chat).getByLabelText("Reply to StreamerAI")).toHaveValue(
      "Make it lighter",
    );
    expect(within(chat).getByText(/search stopped/i)).toBeInTheDocument();

    await act(async () => {
      finishReply({ ...firstAnswer, reply: "Late reply after stop." });
    });
    expect(within(chat).queryByText("Late reply after stop.")).toBeNull();
  });

  it("stops only deep discovery and keeps already returned quick matches", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    api.discoverFast = vi.fn().mockResolvedValue({
      sessionId: "stop-parallel",
      mode: "live",
      stage: "completed",
      reply: "Quick matches are ready.",
      bestMatch: { title, reason: "Quick similarity match." },
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    let finishDeep!: (
      value: Awaited<ReturnType<StreamerApi["discover"]>>,
    ) => void;
    vi.mocked(api.discover).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishDeep = resolve;
        }),
    );
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);
    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(
      screen.getByLabelText(/ask streamerai/i),
      "a romantic film",
    );
    await user.click(screen.getByRole("button", { name: "Find something" }));
    expect(
      await screen.findByText("Quick similarity match."),
    ).toBeInTheDocument();
    const deepSignal = vi.mocked(api.discover).mock.calls[0]?.[1];
    const fastSignal = vi.mocked(api.discoverFast).mock.calls[0]?.[1];
    await user.click(screen.getByRole("button", { name: "Stop search" }));
    expect(deepSignal?.aborted).toBe(true);
    expect(fastSignal?.aborted).toBe(false);
    expect(screen.getByText("Quick similarity match.")).toBeInTheDocument();
    finishDeep({
      sessionId: "stop-parallel",
      mode: "live",
      stage: "completed",
      reply: "Late deep reply.",
      bestMatch: null,
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    expect(screen.queryByText("Late deep reply.")).not.toBeInTheDocument();
  });

  it("starts each main search in a fresh session and keeps refinements in the floating chat", async () => {
    const user = userEvent.setup();
    const api = createApi();
    const response = (sessionId: string, reply: string) => ({
      sessionId,
      mode: "live" as const,
      stage: "completed" as const,
      reply,
      bestMatch: { title, reason: "A validated match." },
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    vi.mocked(api.discover)
      .mockResolvedValueOnce(
        response("session-one", "Is this what you had in mind?"),
      )
      .mockResolvedValueOnce(
        response(
          "session-one",
          "Here is a less spooky option. Is this better?",
        ),
      )
      .mockResolvedValueOnce(
        response("session-two", "A fresh shortlist. Is this right?"),
      );
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);

    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(screen.getByLabelText(/ask streamerai/i), "an autumn film");
    await user.click(screen.getByRole("button", { name: "Find something" }));
    expect(
      await screen.findByRole("button", {
        name: /is this what you had in mind/i,
      }),
    ).toBeInTheDocument();
    expect(
      vi.mocked(api.discover).mock.calls[0]?.[0].sessionId,
    ).toBeUndefined();

    await user.click(
      screen.getByRole("button", { name: /is this what you had in mind/i }),
    );
    const chat = screen.getByRole("complementary", { name: "StreamerAI chat" });
    expect(
      within(chat).getByText("Is this what you had in mind?"),
    ).toBeInTheDocument();
    await user.type(
      within(chat).getByLabelText("Reply to StreamerAI"),
      "Less spooky, please",
    );
    await user.click(within(chat).getByRole("button", { name: "Send" }));
    expect(
      await within(chat).findByText(
        "Here is a less spooky option. Is this better?",
      ),
    ).toBeInTheDocument();
    expect(vi.mocked(api.discover).mock.calls[1]?.[0]).toMatchObject({
      sessionId: "session-one",
      message: "Less spooky, please",
    });
    expect(screen.getByText(/Best suggestion for/)).toHaveTextContent(
      "an autumn film",
    );

    await user.clear(screen.getByLabelText(/ask streamerai/i));
    await user.type(screen.getByLabelText(/ask streamerai/i), "a space comedy");
    await user.click(screen.getByRole("button", { name: "Find something" }));
    await waitFor(() => expect(api.discover).toHaveBeenCalledTimes(3));
    expect(
      vi.mocked(api.discover).mock.calls[2]?.[0].sessionId,
    ).toBeUndefined();
    expect(
      await screen.findByRole("button", {
        name: /a fresh shortlist\. is this right/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Best suggestion for/)).toHaveTextContent(
      "a space comedy",
    );
    await user.click(
      screen.getByRole("button", {
        name: /a fresh shortlist\. is this right/i,
      }),
    );
    expect(
      within(
        screen.getByRole("complementary", { name: "StreamerAI chat" }),
      ).queryByText("Less spooky, please"),
    ).not.toBeInTheDocument();
  });

  it("sends a quick reply from the closed chat without opening it or moving input focus", async () => {
    const user = userEvent.setup();
    const api = createApi();
    const response = (reply: string) => ({
      sessionId: "quick-reply-session",
      mode: "live" as const,
      stage: "completed" as const,
      reply,
      bestMatch: { title, reason: "A validated match." },
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    let finishReply!: (
      value: Awaited<ReturnType<StreamerApi["discover"]>>,
    ) => void;
    vi.mocked(api.discover)
      .mockResolvedValueOnce(response("Is this what you had in mind?"))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishReply = resolve;
          }),
      );
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);

    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(screen.getByLabelText(/ask streamerai/i), "an autumn film");
    await user.click(screen.getByRole("button", { name: "Find something" }));
    const chat = await screen.findByRole("complementary", {
      name: "StreamerAI chat",
    });
    const quickReply = await within(chat).findByLabelText(
      "Quick reply to StreamerAI",
    );
    const bubble = within(chat).getByRole("button", {
      name: /is this what you had in mind/i,
    });
    expect(bubble).toHaveAttribute("aria-expanded", "false");

    await user.type(quickReply, "Make it lighter");
    expect(quickReply).toHaveFocus();
    expect(bubble).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(api.discover).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.discover).mock.calls[1]?.[0]).toMatchObject({
      sessionId: "quick-reply-session",
      message: "Make it lighter",
    });
    expect(quickReply).toHaveFocus();
    expect(bubble).toHaveAttribute("aria-expanded", "false");
    expect(chat.querySelector(".discovery-chat__mark")).toHaveClass(
      "is-searching",
    );

    await act(async () => {
      finishReply(response("A brighter choice for you."));
    });
    expect(quickReply).toHaveFocus();
    expect(bubble).toHaveAttribute("aria-expanded", "false");
    expect(
      within(chat).getByText("A brighter choice for you."),
    ).toBeInTheDocument();
    expect(chat.querySelector(".discovery-chat__mark")).not.toHaveClass(
      "is-searching",
    );

    await user.click(bubble);
    expect(
      within(chat).getByLabelText("Reply to StreamerAI"),
    ).toBeInTheDocument();
    expect(within(chat).getByText("Make it lighter")).toBeInTheDocument();
    expect(
      within(chat).getByText("A brighter choice for you."),
    ).toBeInTheDocument();
  });

  it("keeps a watched-list question closed and sends the quick reply in the same session", async () => {
    const user = userEvent.setup();
    const api = createApi();
    const base = {
      sessionId: "unseen-session",
      mode: "live" as const,
      bestMatch: null,
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    };
    vi.mocked(api.discover)
      .mockResolvedValueOnce({
        ...base,
        stage: "needs-input",
        reply: "Which films have you already seen?",
      })
      .mockResolvedValueOnce({
        ...base,
        stage: "completed",
        reply: "I excluded Arrival.",
      });
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);

    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(
      screen.getByLabelText(/ask streamerai/i),
      "Something I haven't seen",
    );
    await user.click(screen.getByRole("button", { name: "Find something" }));
    const chat = await screen.findByRole("complementary", {
      name: "StreamerAI chat",
    });
    expect(
      within(chat).getByText("Which films have you already seen?"),
    ).toBeInTheDocument();
    const bubble = await within(chat).findByRole("button", {
      name: /which films have you already seen/i,
    });
    expect(bubble).toHaveAttribute("aria-expanded", "false");
    await user.type(
      within(chat).getByLabelText("Quick reply to StreamerAI"),
      "Arrival",
    );
    expect(bubble).toHaveAttribute("aria-expanded", "false");
    await user.click(
      within(chat).getByRole("button", { name: "Send quick reply" }),
    );
    expect(
      await within(chat).findByText("I excluded Arrival."),
    ).toBeInTheDocument();
    expect(bubble).toHaveAttribute("aria-expanded", "false");
    expect(vi.mocked(api.discover).mock.calls[1]?.[0]).toMatchObject({
      sessionId: "unseen-session",
      message: "Arrival",
    });
    await user.click(bubble);
    expect(
      within(chat).getByText("Which films have you already seen?"),
    ).toBeInTheDocument();
    expect(within(chat).getByText("Arrival")).toBeInTheDocument();
    expect(within(chat).getByText("I excluded Arrival.")).toBeInTheDocument();
  });

  it.each([
    ["Home", "Home"],
    ["logo", "StreamerAI home"],
  ])(
    "returns to a clean Home when clicking the %s button",
    async (_label, buttonName) => {
      const user = userEvent.setup();
      const api = createApi();
      const scroll = vi.spyOn(window, "scrollTo");
      vi.mocked(api.discover).mockResolvedValueOnce({
        sessionId: "session-before-home",
        mode: "live",
        stage: "completed",
        reply: "A shortlist. Is this what you had in mind?",
        bestMatch: null,
        available: [],
        unavailable: [],
        unverified: [],
        warnings: [],
        completedAt: "2026-09-27T12:00:00.000Z",
      });
      window.history.replaceState({}, "", "/");
      render(<App api={api} />);

      await user.click(await screen.findByRole("button", { name: /alex/i }));
      await user.type(
        screen.getByLabelText(/ask streamerai/i),
        "an autumn film",
      );
      await user.click(screen.getByRole("button", { name: "Find something" }));
      expect(
        await screen.findByRole("region", { name: /a considered shortlist/i }),
      ).toBeInTheDocument();
      expect(
        await screen.findByRole("complementary", { name: "StreamerAI chat" }),
      ).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: buttonName }));
      expect(
        screen.queryByRole("region", { name: /a considered shortlist/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("complementary", { name: "StreamerAI chat" }),
      ).not.toBeInTheDocument();
      expect(screen.getByLabelText(/ask streamerai/i)).toHaveValue("");
      expect(scroll).toHaveBeenLastCalledWith({ top: 0, behavior: "auto" });
      scroll.mockRestore();
    },
  );

  it("aborts a pending discovery when Home is clicked", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.discover).mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);

    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(screen.getByLabelText(/ask streamerai/i), "an autumn film");
    await user.click(screen.getByRole("button", { name: "Find something" }));
    expect(
      screen.getByRole("button", { name: "Stop search" }),
    ).toBeInTheDocument();
    const signal = vi.mocked(api.discover).mock.calls[0]?.[1];
    await user.click(screen.getByRole("button", { name: "Home" }));

    expect(signal?.aborted).toBe(true);
    expect(api.cancelDiscovery).toHaveBeenCalledWith(
      "default",
      vi.mocked(api.discover).mock.calls[0]?.[0].idempotencyKey,
    );
    expect(
      screen.queryByRole("region", { name: "Discovery progress" }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText(/ask streamerai/i)).toHaveValue("");
  });

  it("shows a wake-up notice only when the live local model is not resident", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.getHome).mockResolvedValue({
      profileId: "default",
      mode: "live",
      generatedAt: "2026-09-27T12:00:00.000Z",
      sections: [],
    });
    vi.mocked(api.getInferenceResidency).mockResolvedValue({
      state: "unloaded",
      checkedAt: "2026-09-27T12:00:00.000Z",
    });
    let resolveDiscovery:
      | ((value: Awaited<ReturnType<StreamerApi["discover"]>>) => void)
      | undefined;
    vi.mocked(api.discover).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDiscovery = resolve;
        }),
    );
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);

    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await screen.findByRole("heading", {
      name: /what are you in the mood for/i,
    });
    await waitFor(() => expect(api.getHome).toHaveBeenCalled());
    await user.type(
      screen.getByLabelText(/ask streamerai/i),
      "an autumn movie",
    );
    await user.click(screen.getByRole("button", { name: "Find something" }));

    expect(
      await screen.findByText(/the agent dozed off/i, {
        selector: ".agent-wake-notice",
      }),
    ).toBeInTheDocument();
    const orb = screen.getByRole("button", { name: "StreamerAI is searching" });
    const sleep = orb.querySelector(".discovery-chat__sleep");
    expect(sleep).toHaveTextContent("zzz");
    expect(sleep?.closest('[aria-hidden="true"]')).toBeInTheDocument();
    expect(api.getInferenceResidency).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      true,
      "default",
    );
    await new Promise((resolve) => setTimeout(resolve, 800));
    const progress = screen.getByRole("region", { name: "Discovery progress" });
    expect(
      within(progress).getByText("Waking up StreamerAI…"),
    ).toBeInTheDocument();

    resolveDiscovery?.({
      sessionId: "cold-session",
      mode: "live",
      stage: "completed",
      reply: "Found a match.",
      bestMatch: null,
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    expect(
      await screen.findByRole("region", { name: /a considered shortlist/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/the agent dozed off/i, {
        selector: ".agent-wake-notice",
      }),
    ).not.toBeInTheDocument();
    expect(sleep).not.toBeInTheDocument();
  });

  it("stops discovery and ignores a response that arrives after cancellation", async () => {
    const user = userEvent.setup();
    const api = createApi();
    let confirmStop!: () => void;
    vi.mocked(api.cancelDiscovery).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          confirmStop = resolve;
        }),
    );
    let resolveDiscovery:
      | ((value: Awaited<ReturnType<StreamerApi["discover"]>>) => void)
      | undefined;
    vi.mocked(api.discover).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDiscovery = resolve;
        }),
    );
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);

    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(
      screen.getByLabelText(/ask streamerai/i),
      "a gentle comedy",
    );
    await user.click(screen.getByRole("button", { name: "Find something" }));

    const stop = screen.getByRole("button", { name: "Stop search" });
    expect(document.querySelector(".discovery-chat__sleep")).toBeNull();
    expect(stop).toHaveClass("is-searching");
    expect(stop.querySelector(".composer-submit__gleam")).toBeInTheDocument();
    expect(stop).not.toHaveClass("is-launching");
    expect(
      screen.getByRole("region", { name: "Discovery progress" }),
    ).toBeInTheDocument();
    const signal = vi.mocked(api.discover).mock.calls[0]?.[1];
    expect(signal?.aborted).toBe(false);
    await user.click(stop);
    expect(signal?.aborted).toBe(true);
    expect(api.cancelDiscovery).toHaveBeenCalledWith(
      "default",
      vi.mocked(api.discover).mock.calls[0]?.[0].idempotencyKey,
    );
    expect(
      screen.getByRole("button", { name: "Stopping search" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stopping search" })).toHaveClass(
      "is-stopping",
    );
    expect(
      within(
        screen.getByRole("region", { name: "Discovery progress" }),
      ).getByText("Stopping search…"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Find something" }),
    ).not.toBeInTheDocument();
    confirmStop();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Find something" }),
      ).toBeEnabled(),
    );

    resolveDiscovery?.({
      sessionId: "late-session",
      mode: "live",
      stage: "completed",
      reply: "This result should be discarded.",
      bestMatch: { title, reason: "Late result" },
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    await waitFor(() => {
      expect(
        screen.queryByText("This result should be discarded."),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: "Discovery progress" }),
      ).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Find something" }));
    await waitFor(() => expect(api.discover).toHaveBeenCalledTimes(2));
    expect(
      vi.mocked(api.discover).mock.calls[1]?.[0].sessionId,
    ).toBeUndefined();
  });

  it("reports when the server cannot confirm a stopped search", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.discover).mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    vi.mocked(api.cancelDiscovery).mockRejectedValueOnce(
      new Error("Connection lost"),
    );
    window.history.replaceState({}, "", "/");
    render(<App api={api} />);

    await user.click(await screen.findByRole("button", { name: /alex/i }));
    await user.type(
      screen.getByLabelText(/ask streamerai/i),
      "a gentle comedy",
    );
    await user.click(screen.getByRole("button", { name: "Find something" }));
    const signal = vi.mocked(api.discover).mock.calls[0]?.[1];
    await user.click(screen.getByRole("button", { name: "Stop search" }));

    expect(signal?.aborted).toBe(true);
    expect(
      await screen.findByText(/search stop could not be confirmed/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Find something" }),
    ).toBeEnabled();
  });

  it("uses the cached available state and prepares Play on demand", async () => {
    const user = userEvent.setup();
    const api = createApi();
    vi.mocked(api.discover).mockResolvedValue({
      sessionId: "session-check",
      mode: "live",
      stage: "completed",
      reply: "A verified match.",
      bestMatch: { title, reason: "A good fit." },
      available: [],
      unavailable: [],
      unverified: [],
      warnings: [],
      completedAt: "2026-09-27T12:00:00.000Z",
    });
    render(
      <StrictMode>
        <App api={api} />
      </StrictMode>,
    );

    await user.click(await screen.findByRole("button", { name: /alex/i }));

    await user.type(
      await screen.findByLabelText(/ask streamerai/i),
      "a warm romantic movie",
    );
    await user.click(screen.getByRole("button", { name: /find something/i }));
    const heading = await screen.findByRole("heading", {
      name: "The Lake House",
    });
    const play = within(heading.closest("article")!).getByRole("button", {
      name: "Play",
    });
    expect(play).toBeEnabled();
    expect(play).not.toHaveClass("button--play-unverified");
    expect(api.checkPlayback).not.toHaveBeenCalled();
    expect(api.preparePlayback).not.toHaveBeenCalled();
    await user.click(play);
    expect(
      await screen.findByRole("dialog", { name: /playing the lake house/i }),
    ).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("button", { name: "StreamerAI home" }),
      ).getByLabelText("StreamerAI"),
    ).toHaveTextContent("STREAMERAI");
    expect(
      within(
        screen.getByRole("dialog", { name: /playing the lake house/i }),
      ).getByLabelText("StreamerAI"),
    ).toHaveTextContent("STREAMERAI");
    expect(api.getPlaybackManifest).toHaveBeenCalledWith("grant-1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.closePlayback).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /close player/i }));
    await waitFor(() =>
      expect(api.closePlayback).toHaveBeenCalledWith("grant-1"),
    );
  });
});
