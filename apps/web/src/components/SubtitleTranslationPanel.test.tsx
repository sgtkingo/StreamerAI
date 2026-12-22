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
  expect(prepare).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: /Allow download/ }));
  expect(
    await screen.findByText("Faster-whisper Small is ready"),
  ).toBeVisible();
  expect(prepare).toHaveBeenCalledOnce();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(api.saveSubtitleTranslation).not.toHaveBeenCalled();
});

it("saves the global agent for manual translation and keeps local Ollama as the default", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async (value) => value);
  const api = {
    getSubtitleTranslation: async () => DEFAULT_SUBTITLE_TRANSLATION,
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  await user.click(await screen.findByRole("checkbox"));
  const engine = screen.getByLabelText("Translation engine");
  expect(engine).toHaveDisplayValue("Dedicated local Ollama");
  await user.selectOptions(engine, "Same as global agent");
  expect(screen.queryByLabelText("Ollama model")).not.toBeInTheDocument();
  expect(screen.getByText(/may incur charges/)).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  );
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ engine: "agent", enabled: true }),
    ),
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
  await user.type(screen.getByLabelText("Ollama model"), "qwen3.5:4b");
  await user.selectOptions(screen.getByLabelText("Lines per batch"), "4");
  await user.click(
    screen.getByRole("button", { name: "Save subtitle settings" }),
  );
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      enabled: true,
      model: "qwen3.5:4b",
      batchSize: 4,
    }),
  );
  expect(await screen.findByText("Enabled")).toBeVisible();
});
