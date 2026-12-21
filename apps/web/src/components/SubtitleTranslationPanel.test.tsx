import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { DEFAULT_SUBTITLE_TRANSLATION } from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { SubtitleTranslationPanel } from "./SubtitleTranslationPanel";

it("offers the selected agent for manual translation and labels Whisper as in development", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async (value) => value);
  const api = {
    getSubtitleTranslation: async () => DEFAULT_SUBTITLE_TRANSLATION,
    saveSubtitleTranslation: save,
  } as unknown as StreamerApi;
  render(<SubtitleTranslationPanel api={api} />);
  await user.click(await screen.findByRole("checkbox"));
  expect(screen.getByRole("heading", { name: /Whisper/ })).toBeVisible();
  expect(screen.getByText("In development")).toBeVisible();
  await user.selectOptions(
    screen.getByLabelText("Translation engine"),
    "agent",
  );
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
