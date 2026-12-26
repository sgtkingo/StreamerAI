import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { DEFAULT_SUBTITLE_TRANSLATION } from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { SubtitleTranslationPanel } from "./SubtitleTranslationPanel";

it("downloads transcription once after confirmation even with translation disabled", async () => {
  const user = userEvent.setup();
  const idle = {
    state: "idle",
    supported: true,
    ready: false,
    totalBytes: 635000000,
    modelBytes: 486000000,
    receivedBytes: 0,
  };
  const ready = { ...idle, state: "ready", ready: true };
  const prepare = vi.fn(async () => ready);
  const api = {
    getSubtitleTranslation: async () => DEFAULT_SUBTITLE_TRANSLATION,
    saveSubtitleTranslation: vi.fn(),
    getTranscriptionSetup: vi
      .fn()
      .mockResolvedValueOnce(idle)
      .mockResolvedValue(ready),
    prepareTranscription: prepare,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  await user.click(
    await screen.findByRole("button", { name: /Enable audio transcription/ }),
  );
  expect(
    screen
      .getByText("Faster-whisper Small")
      .querySelector('[data-icon="bolt"]'),
  ).toBeVisible();
  expect(prepare).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: /Allow download/ }));
  expect(
    await screen.findByText("Faster-whisper Small is ready"),
  ).toBeVisible();
  expect(
    screen
      .getByText("Faster-whisper Small is ready")
      .closest(".speech-model__ready")
      ?.querySelector('[data-icon="bolt"]'),
  ).toBeVisible();
  expect(prepare).toHaveBeenCalledOnce();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(api.saveSubtitleTranslation).not.toHaveBeenCalled();
});

it("defaults to the global agent for manual translation", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async (value) => value);
  const api = {
    getSubtitleTranslation: async () => DEFAULT_SUBTITLE_TRANSLATION,
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  await user.click(await screen.findByRole("checkbox"));
  expect(
    screen.getByRole("radio", { name: "Same as global agent" }),
  ).toBeChecked();
  expect(screen.getByRole("radio", { name: "Manual" })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: "Auto" }));
  expect(screen.queryByLabelText("Ollama model")).not.toBeInTheDocument();
  expect(screen.getByText(/may incur charges/)).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  );
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        engine: "agent",
        enabled: true,
        agentAuto: true,
      }),
    ),
  );
});

it("defaults paid translation confirmation on and saves it independently of Auto", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async (value) => value);
  const api = {
    getSubtitleTranslation: async () => ({
      ...DEFAULT_SUBTITLE_TRANSLATION,
      enabled: true,
      agentAuto: true,
      confirmPaidTranslation: undefined,
    }),
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  const name = "Ask before paid translations";
  const toggle = await screen.findByRole("checkbox", { name });
  expect(toggle).toBeChecked();
  const submit = screen.getByRole("button", { name: "Save subtitle settings" });
  expect(submit).toBeDisabled();
  await user.click(toggle);
  await user.click(submit);
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ confirmPaidTranslation: false, agentAuto: true }),
  );
  expect(toggle).not.toBeChecked();
  await user.click(toggle);
  await user.click(screen.getByRole("button", { name: "Discard" }));
  expect(toggle).not.toBeChecked();
  await user.click(
    screen.getByRole("radio", { name: "Dedicated local Ollama" }),
  );
  expect(screen.queryByRole("checkbox", { name })).not.toBeInTheDocument();
  await user.click(submit);
  expect(save).toHaveBeenLastCalledWith(
    expect.objectContaining({
      confirmPaidTranslation: false,
      engine: "ollama",
    }),
  );
});

it("defaults the glossary on and saves its setting independently of Wikipedia", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async (value) => value);
  const load = vi.fn().mockResolvedValue({
    from: "en",
    to: "cs",
    availablePairs: [{ from: "en", to: "cs" }],
    termCount: 3,
    movies: [
      {
        title: "The Fellowship of the Ring",
        year: 2001,
        terms: [{ source: "Gollum", target: "Glum" }],
      },
      {
        title: "Harry Potter",
        year: 2009,
        terms: [
          { source: "Kreacher", target: "Krátura" },
          { source: "Luna Lovegood", target: "Lenka Láskorádová" },
        ],
      },
    ],
  });
  const api = {
    getSubtitleTranslation: async () => ({
      ...DEFAULT_SUBTITLE_TRANSLATION,
      engine: "ollama",
      enabled: true,
      movieGlossary: undefined,
    }),
    getMovieGlossary: load,
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  const toggle = await screen.findByRole("checkbox", {
    name: "Offline movie glossary",
  });
  expect(toggle).toBeChecked();
  expect(load).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Browse glossary" }));
  expect(await screen.findByText("2 movies · 3 terms")).toBeVisible();
  expect(screen.getByText("English → Czech")).toBeVisible();
  expect(
    screen.queryByRole("combobox", { name: "Preview language pair" }),
  ).not.toBeInTheDocument();
  const search = screen.getByRole("searchbox");
  await user.type(search, "laskoradova{Enter}");
  expect(
    screen.queryByText("The Fellowship of the Ring"),
  ).not.toBeInTheDocument();
  await user.click(screen.getByText("Harry Potter"));
  expect(screen.getByText("Lenka Láskorádová")).toBeVisible();
  expect(screen.getAllByRole("term")[0]).toHaveTextContent("Luna Lovegood");
  await user.clear(search);
  await user.type(search, "missing film");
  expect(screen.getByText(/No matches/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Hide glossary" }));
  expect(save).not.toHaveBeenCalled();
  await user.click(toggle);
  await user.click(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ movieGlossary: false }),
  );
  expect(screen.getByLabelText("Look up names on Wikipedia")).not.toBeChecked();
  await user.click(screen.getByLabelText("Use title context"));
  expect(toggle).toBeDisabled();
  expect(toggle).not.toBeChecked();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  expect(toggle).not.toBeChecked();
  await user.click(screen.getByRole("radio", { name: "Same as global agent" }));
  expect(toggle).toBeDisabled();
  await user.click(screen.getByLabelText("Use title context"));
  expect(toggle).not.toBeChecked();
  await user.click(toggle);
  await user.click(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  );
  expect(save).toHaveBeenLastCalledWith(
    expect.objectContaining({
      engine: "agent",
      movieGlossary: true,
      titleContext: true,
    }),
  );
});

it("finds a series by year and marks it separately from the films", async () => {
  const user = userEvent.setup();
  const pair = { from: "cs", to: "en" };
  const api = {
    getSubtitleTranslation: async () => ({
      ...DEFAULT_SUBTITLE_TRANSLATION,
      enabled: true,
    }),
    saveSubtitleTranslation: vi.fn(),
    getMovieGlossary: async () => ({
      ...pair,
      availablePairs: [pair],
      termCount: 1,
      movies: [],
      series: [
        {
          title: "Harry Potter",
          year: 2026,
          terms: [{ source: "Bradavice", target: "Hogwarts" }],
        },
      ],
    }),
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  await user.click(
    await screen.findByRole("button", { name: "Browse glossary" }),
  );
  expect(await screen.findByText(/1 series/)).toBeVisible();
  await user.type(screen.getByRole("searchbox"), "Harry Potter 2026");
  await user.click(screen.getByText("(2026) · Series"));
  expect(screen.getByText("Bradavice")).toBeVisible();
  expect(screen.getByText("Hogwarts")).toBeVisible();
});
it("previews only the selected language direction and keeps playback settings unchanged", async () => {
  const user = userEvent.setup();
  const first = { from: "en", to: "cs" },
    second = { from: "fr", to: "de" };
  const catalog = { availablePairs: [first, second], termCount: 1 };
  const load = vi
    .fn()
    .mockResolvedValueOnce({ ...catalog, ...first, movies: [] })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({
      ...catalog,
      ...second,
      movies: [
        {
          title: "Film",
          year: 2001,
          terms: [{ source: "Arbre", target: "Baum" }],
        },
      ],
    });
  const api = {
    getSubtitleTranslation: async () => ({
      ...DEFAULT_SUBTITLE_TRANSLATION,
      enabled: true,
    }),
    saveSubtitleTranslation: vi.fn(),
    getMovieGlossary: load,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  await user.click(
    await screen.findByRole("button", { name: "Browse glossary" }),
  );
  const select = await screen.findByRole("combobox", {
    name: "Preview language pair",
  });
  await user.type(screen.getByRole("searchbox"), "old");
  await user.selectOptions(select, "French → German");
  expect(load).toHaveBeenLastCalledWith(second);
  await user.click(await screen.findByRole("button", { name: "Retry" }));
  expect(load).toHaveBeenLastCalledWith(second);
  await user.click(await screen.findByText("Film"));
  expect(screen.getByText("Arbre")).toHaveAttribute("lang", "fr");
  expect(screen.getByText("Baum")).toHaveAttribute("lang", "de");
  expect(screen.getByRole("searchbox")).toHaveValue("");
  expect(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  ).toBeDisabled();
});

it("recovers from a failed glossary preview while keeping the user's choices", async () => {
  const user = userEvent.setup();
  const api = {
    getSubtitleTranslation: async () => ({
      ...DEFAULT_SUBTITLE_TRANSLATION,
      enabled: true,
    }),
    saveSubtitleTranslation: vi.fn(),
    getMovieGlossary: vi
      .fn()
      .mockRejectedValueOnce(new Error("internal"))
      .mockResolvedValue({
        from: "en",
        to: "cs",
        availablePairs: [{ from: "en", to: "cs" }],
        termCount: 0,
        movies: [],
      }),
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  await user.click(
    await screen.findByRole("button", { name: "Browse glossary" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn’t load the preview",
  );
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("0 movies · 0 terms")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  ).toBeDisabled();
});

it("saves glossary preferences and requires fresh consent when switching to an agent", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async (value) => value);
  const api = {
    getSubtitleTranslation: async () => ({
      ...DEFAULT_SUBTITLE_TRANSLATION,
      enabled: true,
      engine: "ollama",
      titleContext: true,
      wikipedia: true,
    }),
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  const context = await screen.findByLabelText("Use title context");
  const wiki = screen.getByLabelText("Look up names on Wikipedia");
  expect(context).toBeChecked();
  expect(wiki).toBeChecked();
  await user.click(screen.getByRole("radio", { name: "Same as global agent" }));
  expect(context).not.toBeChecked();
  expect(wiki).not.toBeChecked();
  expect(wiki).toBeDisabled();
  await user.click(context);
  await user.click(wiki);
  await user.click(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      engine: "agent",
      titleContext: true,
      wikipedia: true,
    }),
  );
});

it("saves the independent subtitle harness with an installed model and batch size", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async (value) => value);
  const api = {
    getSubtitleTranslation: async () => DEFAULT_SUBTITLE_TRANSLATION,
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  const toggle = await screen.findByRole("checkbox");
  expect(toggle).not.toBeChecked();
  await user.click(toggle);
  await user.click(
    screen.getByRole("radio", { name: "Dedicated local Ollama" }),
  );
  await user.type(screen.getByLabelText("Ollama model"), "qwen3.5:4b");
  await user.click(screen.getByRole("radio", { name: "Manual" }));
  await user.selectOptions(screen.getByLabelText("Lines per batch"), "4");
  await user.click(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  );
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      enabled: true,
      engine: "ollama",
      model: "qwen3.5:4b",
      manualOnly: true,
      confirmPaidTranslation: true,
      batchSize: 4,
      movieGlossary: true,
      titleContext: undefined,
      wikipedia: undefined,
      customDictionary: undefined,
      dictionary: undefined,
    }),
  );
  expect(await screen.findByText("Enabled")).toBeVisible();
});

it("tracks the saved global agent and warns about unsupported connections", async () => {
  const api = {
    getSubtitleTranslation: async () => ({
      ...DEFAULT_SUBTITLE_TRANSLATION,
      engine: "agent",
      enabled: true,
    }),
    saveSubtitleTranslation: vi.fn(),
  } as unknown as StreamerApi;
  const agent = {
    available: true,
    code: "OK",
    message: "",
    model: "auto",
    effectiveModel: "gpt-5.4",
  };
  const { rerender } = render(
    <SubtitleTranslationPanel
      api={api}
      globalAgent={{ ...agent, mode: "api", provider: "openai" }}
    />,
  );
  expect(await screen.findByText("OpenAI · API · gpt-5.4")).toBeVisible();
  rerender(
    <SubtitleTranslationPanel
      api={api}
      globalAgent={{ ...agent, mode: "local", provider: "codex" }}
    />,
  );
  expect(screen.getByText("Codex · CLI · gpt-5.4")).toBeVisible();
  rerender(
    <SubtitleTranslationPanel
      api={api}
      globalAgent={{ ...agent, mode: "mcp", provider: "claude" }}
    />,
  );
  expect(screen.getByText(/Connect an API or CLI/)).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  ).toBeDisabled();
});

it("discards changes and never saves hidden local edits when switching engines", async () => {
  const user = userEvent.setup();
  // Older local settings did not store an engine.
  const saved = { enabled: false, batchSize: 8, model: "qwen3.5:4b" };
  const api = {
    getSubtitleTranslation: async () => saved,
    saveSubtitleTranslation: vi.fn(async (value) => value),
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  const toggle = await screen.findByRole("checkbox");
  await user.click(toggle);
  await user.click(screen.getByRole("radio", { name: "Manual" }));
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  expect(toggle).not.toBeChecked();
  expect(screen.getByRole("radio", { name: "Auto" })).toBeChecked();
  await user.type(screen.getByLabelText("Ollama model"), "-cloud");
  expect(screen.getByRole("alert")).toBeVisible();
  const submit = screen.getByRole("button", { name: "Save subtitle settings" });
  expect(submit).toBeDisabled();
  await user.click(screen.getByRole("radio", { name: "Same as global agent" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await user.click(submit);
  expect(await screen.findByText("Settings saved")).toBeVisible();
  expect(api.saveSubtitleTranslation).toHaveBeenCalledWith({
    ...saved,
    engine: "agent",
    confirmPaidTranslation: true,
  });
  expect(submit).toBeDisabled();
});

it("keeps the draft available for retry after a save fails", async () => {
  const user = userEvent.setup();
  const save = vi
    .fn(async (value) => value)
    .mockRejectedValueOnce(new Error("offline"));
  const api = {
    getSubtitleTranslation: async () => DEFAULT_SUBTITLE_TRANSLATION,
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  const toggle = await screen.findByRole("checkbox");
  await user.click(toggle);
  const submit = screen.getByRole("button", { name: "Save subtitle settings" });
  await user.click(submit);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(toggle).toBeChecked();
  expect(submit).toBeEnabled();
  await user.click(submit);
  expect(await screen.findByText("Settings saved")).toBeVisible();
  expect(save).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("checks and previews a CSV locally, saves once, and allows discard or removal", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async (value) => value);
  const api = {
    getSubtitleTranslation: async () => ({
      ...DEFAULT_SUBTITLE_TRANSLATION,
      enabled: true,
    }),
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  const toggle = await screen.findByRole("checkbox", { name: "My dictionary" });
  expect(toggle).toBeDisabled();
  expect(
    screen.getByRole("group", { name: "Features and dictionaries" }),
  ).toBeVisible();
  const help = screen.getByRole("button", { name: "About My dictionary" });
  await user.hover(help);
  expect(screen.getByRole("tooltip")).toHaveTextContent("UTF-8 CSV");
  await user.unhover(help);
  expect(screen.getByRole("link", { name: /Example CSV/ })).toHaveAttribute(
    "download",
  );
  const upload = screen.getByLabelText("Dictionary CSV file");
  const file = (contents: string) =>
    new File([contents], "test.csv", { type: "text/csv" });
  const saveButton = screen.getByRole("button", {
    name: "Save subtitle settings",
  });
  await user.upload(upload, file("from,to,source,target\nen,cs,Home,Domov\n"));
  expect(await screen.findByText(/1 term · Preview/)).toBeVisible();
  expect(toggle).toBeChecked();
  expect(screen.getByLabelText("Use title context")).not.toBeChecked();
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByText(/1 term · Preview/));
  expect(screen.getByText("Domov")).toBeVisible();
  await user.click(saveButton);
  await waitFor(() => expect(saveButton).toBeDisabled());
  expect(save).toHaveBeenLastCalledWith(
    expect.objectContaining({
      customDictionary: true,
      dictionary: [{ from: "en", to: "cs", source: "Home", target: "Domov" }],
    }),
  );
  await user.upload(upload, file("broken file"));
  expect(await screen.findByRole("alert")).toHaveTextContent("column headings");
  expect(screen.getByText("Domov")).toBeVisible();
  expect(saveButton).toBeDisabled();
  await user.upload(upload, file("x".repeat(65537)));
  expect(screen.getByRole("alert")).toHaveTextContent("64 KB");
  await user.upload(
    upload,
    file("from,to,source,target,tmdb_id\nen,cs,Home,Doma,120"),
  );
  expect(await screen.findByText("Doma")).toBeVisible();
  await user.upload(upload, file("wrong"));
  expect(await screen.findByRole("alert")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  expect(screen.getByText("Domov")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Remove" }));
  expect(toggle).toBeDisabled();
  expect(screen.getByText(/Saving will remove/)).toBeVisible();
  await user.click(saveButton);
  expect(save).toHaveBeenLastCalledWith(
    expect.objectContaining({ dictionary: null, customDictionary: false }),
  );
});
it("keeps the dictionary but resets sharing when switching engines", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async (value) => value);
  const api = {
    getSubtitleTranslation: async () => ({
      ...DEFAULT_SUBTITLE_TRANSLATION,
      engine: "ollama",
      enabled: true,
      customDictionary: true,
      dictionary: [{ from: "en", to: "cs", source: "Home", target: "Domov" }],
    }),
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  const toggle = await screen.findByRole("checkbox", { name: "My dictionary" });
  expect(toggle).toBeChecked();
  await user.click(screen.getByRole("radio", { name: "Same as global agent" }));
  expect(toggle).not.toBeChecked();
  expect(toggle).toBeEnabled();
  await user.click(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  );
  expect(save.mock.calls[0]![0].dictionary).toBeUndefined();
  expect(save.mock.calls[0]![0].customDictionary).toBeFalsy();
});
