import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { StreamerApi } from "../../api/client";
import { DEFAULT_SUBTITLE_TRANSLATION } from "@streamer-ai/contracts";
import { AdminOnboarding } from "./AdminOnboarding";

vi.mock("../IntegrationManager", () => ({
  IntegrationManager: () => <p>Service picker</p>,
}));
vi.mock("../AgentBackendSettings", () => ({
  AgentBackendSettings: () => <p>Agent picker</p>,
}));
vi.mock("../ServerAiSetup", () => ({ ServerAiSetup: () => null }));

afterEach(() => sessionStorage.clear());

function api() {
  return {
    getIntegrations: vi.fn().mockResolvedValue({
      items: [
        { name: "Webshare", configured: true, category: "media" },
        { name: "TMDB", configured: true, category: "metadata" },
        { name: "Cloud Sync", configured: true, category: "sync" },
        { name: "Hellspy", configured: false, category: "media" },
      ],
    }),
    getAgentSelection: vi.fn().mockResolvedValue({
      mode: "api",
      provider: "ollama",
      model: "qwen3.5:4b",
      available: true,
    }),
    getBackupSchedule: vi.fn().mockResolvedValue({
      enabled: true,
      intervalMinutes: 1440,
      cloudEnabled: false,
    }),
    setAdminOnboarding: vi
      .fn()
      .mockResolvedValue({ adminOnboardingPending: false }),
  } as unknown as StreamerApi;
}

function renderOnboarding(client = api()) {
  const onComplete = vi.fn();
  render(
    <AdminOnboarding
      api={client}
      profileId="viewer"
      householdName="Home"
      household={<p>Household name editor</p>}
      backups={<p>Backup schedule editor</p>}
      devices={<p>Device pairing</p>}
      onComplete={onComplete}
    />,
  );
  return { client, onComplete };
}

it("walks the owner through the shared household setup and completes it", async () => {
  const { client, onComplete } = renderOnboarding();
  expect(
    screen.getByRole("heading", { name: /Your home server/ }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Start setup/ }));
  expect(screen.getByText("Household name editor")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
  expect(screen.getByText("Service picker")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
  expect(
    screen.getByRole("heading", { name: /One assistant for/ }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
  expect(
    screen.getByRole("heading", { name: "AI subtitles and voice search" }),
  ).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
  expect(await screen.findByText("Backup schedule editor")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
  expect(screen.getByText("Device pairing")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));

  expect(screen.getByRole("heading", { name: "Home is ready." })).toBeVisible();
  expect(await screen.findByText("Webshare, TMDB")).toBeVisible();
  expect(screen.getByText("qwen3.5:4b")).toBeVisible();
  expect(screen.getByText("Encrypted, daily")).toBeVisible();
  expect(client.getIntegrations).toHaveBeenCalledWith("viewer");

  fireEvent.click(screen.getByRole("button", { name: "Go to administration" }));
  await waitFor(() => expect(onComplete).toHaveBeenCalledWith("admin"));
  expect(client.setAdminOnboarding).toHaveBeenCalledWith("complete");
});

it("jumps to the summary with Finish later and keeps the step across reloads", async () => {
  renderOnboarding();
  fireEvent.click(screen.getByRole("button", { name: "Finish later" }));
  expect(
    await screen.findByRole("heading", { name: "Home is ready." }),
  ).toBeVisible();
  expect(sessionStorage.getItem("streamerai.adminOnboardingStep")).toBe(
    "Finish",
  );
});

function subtitleApi() {
  sessionStorage.setItem(
    "streamerai.adminOnboardingStep",
    "Subtitles and voice",
  );
  const client = api();
  client.getSubtitleTranslation = vi
    .fn()
    .mockResolvedValue({ ...DEFAULT_SUBTITLE_TRANSLATION, configured: false });
  client.saveSubtitleTranslation = vi.fn(async (value) => value);
  client.getSpeechSetup = vi.fn().mockResolvedValue({
    runtime: true,
    ready: false,
    downloading: false,
    modelBytes: 190000000,
  });
  client.getTranscriptionSetup = vi.fn().mockResolvedValue({
    supported: true,
    ready: false,
    state: "idle",
    totalBytes: 635000000,
    modelBytes: 486000000,
  });
  client.prepareTranscription = vi.fn().mockResolvedValue({
    state: "downloading",
    ready: false,
    supported: true,
    totalBytes: 635000000,
  });
  client.prepareSpeech = vi.fn().mockResolvedValue({ ready: false });
  return client;
}
const translateBox = () =>
  screen.findByRole("checkbox", { name: "Translate missing subtitles" });
const choose = (name: string) =>
  fireEvent.click(screen.getByRole("checkbox", { name }));
const proceed = () =>
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));

it.each([true, false])(
  "saves household subtitle lookup without changing sources (initially %s)",
  async (enabled) => {
    const client = subtitleApi();
    const lookup = { enabled, local: true, folders: ["/captions"] };
    client.getSubtitleLookup = vi.fn().mockResolvedValue(lookup);
    client.saveSubtitleLookup = vi.fn(async (value) => value);
    renderOnboarding(client);
    const box = await screen.findByRole("checkbox", {
      name: "Automatically find subtitles",
    });
    expect((box as HTMLInputElement).checked).toBe(enabled);
    fireEvent.click(box);
    proceed();
    expect(await screen.findByText("Backup schedule editor")).toBeVisible();
    expect(client.saveSubtitleLookup).toHaveBeenCalledWith({
      ...lookup,
      enabled: !enabled,
    });
  },
);
it("uses the local model automatically and confirms only the two optional downloads together", async () => {
  const client = subtitleApi();
  renderOnboarding(client);
  expect(await translateBox()).toBeChecked();
  expect(
    screen.getByRole("combobox", { name: /Start translation/ }),
  ).toHaveValue("auto");
  expect(
    screen.getByRole("checkbox", { name: "Offline movie glossary" }),
  ).toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: "Voice search" }),
  ).not.toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: "Whisper audio transcription" }),
  ).not.toBeChecked();
  choose("Voice search");
  choose("Whisper audio transcription");
  proceed();
  expect(screen.getByRole("dialog")).toHaveTextContent("825.0 MB");
  fireEvent.click(screen.getByText("Decline"));
  expect(client.saveSubtitleTranslation).not.toHaveBeenCalled();
  expect(client.prepareTranscription).not.toHaveBeenCalled();
  expect(client.prepareSpeech).not.toHaveBeenCalled();
  proceed();
  fireEvent.click(screen.getByText("Allow download"));
  expect(await screen.findByText("Backup schedule editor")).toBeVisible();
  expect(client.saveSubtitleTranslation).toHaveBeenCalledWith(
    expect.objectContaining({
      engine: "agent",
      enabled: true,
      agentAuto: true,
      titleContext: true,
      movieGlossary: true,
    }),
  );
  expect(client.prepareTranscription).toHaveBeenCalledOnce();
  expect(client.prepareSpeech).toHaveBeenCalledOnce();
});

it.each([
  ["api", "openai"],
  ["local", "codex"],
  ["api", "custom"],
  ["api", "ollama"],
])(
  "requires opt-in for %s / %s and defaults to manual with dictionaries",
  async (mode, provider) => {
    const client = subtitleApi();
    client.getAgentSelection = vi.fn().mockResolvedValue({
      mode,
      provider,
      model: "test:cloud",
      available: true,
    });
    renderOnboarding(client);
    expect(await translateBox()).not.toBeChecked();
    expect(screen.getByText(/may charge for translating/)).toBeVisible();
    choose("Translate missing subtitles");
    expect(
      screen.getByRole("combobox", { name: /Start translation/ }),
    ).toHaveValue("manual");
    expect(
      screen.getByRole("checkbox", { name: "Offline movie glossary" }),
    ).toBeChecked();
    proceed();
    expect(await screen.findByText("Backup schedule editor")).toBeVisible();
    expect(client.saveSubtitleTranslation).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: true,
        agentAuto: false,
        movieGlossary: true,
        titleContext: true,
        wikipedia: true,
      }),
    );
    expect(client.prepareTranscription).not.toHaveBeenCalled();
  },
);

it("respects saved choices, installed models and work in progress without making writes", async () => {
  const client = subtitleApi();
  client.getSubtitleTranslation = vi
    .fn()
    .mockResolvedValue({ ...DEFAULT_SUBTITLE_TRANSLATION, configured: true });
  client.getSpeechSetup = vi
    .fn()
    .mockResolvedValue({ runtime: true, ready: true });
  client.getTranscriptionSetup = vi
    .fn()
    .mockResolvedValue({ state: "installing", supported: true });
  renderOnboarding(client);
  expect(await translateBox()).not.toBeChecked();
  for (const name of ["Voice search", "Whisper audio transcription"]) {
    const box = screen.getByRole("checkbox", { name });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
  }
  proceed();
  expect(await screen.findByText("Backup schedule editor")).toBeVisible();
  expect(client.saveSubtitleTranslation).not.toHaveBeenCalled();
  expect(client.prepareSpeech).not.toHaveBeenCalled();
  expect(client.prepareTranscription).not.toHaveBeenCalled();
});

it("can set up voice and transcription without an agent and retry just the failed download", async () => {
  const client = subtitleApi();
  client.getAgentSelection = vi
    .fn()
    .mockResolvedValue({ mode: "mcp", available: true });
  vi.mocked(client.prepareSpeech!).mockRejectedValueOnce(new Error("offline"));
  renderOnboarding(client);
  expect(await translateBox()).toBeDisabled();
  choose("Voice search");
  choose("Whisper audio transcription");
  proceed();
  fireEvent.click(screen.getByText("Allow download"));
  expect(await screen.findByRole("alert")).toBeVisible();
  proceed();
  expect(screen.getByRole("dialog")).toHaveTextContent("190.0 MB");
  fireEvent.click(screen.getByText("Allow download"));
  expect(await screen.findByText("Backup schedule editor")).toBeVisible();
  expect(client.prepareSpeech).toHaveBeenCalledTimes(2);
  expect(client.prepareTranscription).toHaveBeenCalledOnce();
  expect(client.saveSubtitleTranslation).not.toHaveBeenCalled();
});

it("leaves existing manual translation and separate glossary preferences untouched", async () => {
  const client = subtitleApi();
  client.getSubtitleTranslation = vi.fn().mockResolvedValue({
    ...DEFAULT_SUBTITLE_TRANSLATION,
    configured: true,
    enabled: true,
    titleContext: false,
    movieGlossary: true,
  });
  renderOnboarding(client);
  expect(await translateBox()).toBeChecked();
  expect(
    screen.getByRole("combobox", { name: /Start translation/ }),
  ).toHaveValue("manual");
  proceed();
  expect(await screen.findByText("Backup schedule editor")).toBeVisible();
  expect(client.saveSubtitleTranslation).not.toHaveBeenCalled();
});
it("saves a local opt-out and starts no downloads when saving fails", async () => {
  const client = subtitleApi();
  vi.mocked(client.saveSubtitleTranslation!).mockRejectedValueOnce(
    new Error("offline"),
  );
  renderOnboarding(client);
  fireEvent.click(await translateBox());
  choose("Voice search");
  proceed();
  fireEvent.click(screen.getByText("Allow download"));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(client.saveSubtitleTranslation).toHaveBeenCalledWith(
    expect.objectContaining({ enabled: false }),
  );
  expect(client.prepareSpeech).not.toHaveBeenCalled();
});
it("allows skipping the step without enabling or downloading anything", async () => {
  const client = subtitleApi();
  renderOnboarding(client);
  await translateBox();
  choose("Voice search");
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  expect(screen.getByText("Backup schedule editor")).toBeVisible();
  expect(client.saveSubtitleTranslation).not.toHaveBeenCalled();
  expect(client.prepareSpeech).not.toHaveBeenCalled();
});
it("resumes legacy backup step numbers after inserting the subtitle step", () => {
  sessionStorage.setItem("streamerai.adminOnboardingStep", "4");
  renderOnboarding();
  expect(screen.getByText("Backup schedule editor")).toBeVisible();
});

it("stays in setup and explains the problem when completion fails", async () => {
  const client = api();
  client.setAdminOnboarding = vi
    .fn()
    .mockRejectedValue(new Error("Server unavailable"));
  const { onComplete } = renderOnboarding(client);
  fireEvent.click(screen.getByRole("button", { name: "Finish later" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /Open the player/ }),
  );
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(onComplete).not.toHaveBeenCalled();
});

it("keeps the successful checks visible, retries failed checks and returns to a fresh summary after editing", async () => {
  const client = api();
  client.getSubtitleLookup = vi
    .fn()
    .mockResolvedValue({ enabled: true, local: true, folders: [] });
  client.getIntegrations = vi.fn().mockResolvedValue({
    items: [
      {
        id: "local-subtitles",
        configured: true,
        name: "Local files",
        category: "subtitle",
      },
      {
        id: "webshare-subtitles",
        configured: true,
        name: "Webshare Subtitles",
        category: "subtitle",
      },
    ],
  });
  vi.mocked(client.getBackupSchedule!).mockRejectedValueOnce(Error("offline"));
  renderOnboarding(client);
  fireEvent.click(screen.getByRole("button", { name: "Finish later" }));
  expect(
    await screen.findByText("Local files, Webshare Subtitles"),
  ).toBeVisible();
  expect(screen.getByText("Check failed")).toBeVisible();
  expect(screen.queryByText("Automatic backups are off")).toBeNull();
  expect(screen.queryByText("Home is ready.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  expect(await screen.findByText("Encrypted, daily")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Edit Backups" }));
  expect(screen.getByText("Backup schedule editor")).toBeVisible();
  client.getBackupSchedule = vi.fn().mockResolvedValue({ enabled: false });
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  expect(await screen.findByText("Automatic backups are off")).toBeVisible();
  expect(client.setAdminOnboarding).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Household" }));
  expect(screen.getByText("Household name editor")).toBeVisible();
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "2");
});
