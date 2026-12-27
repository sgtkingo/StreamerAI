import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { StreamerApi } from "../api/client";
import { SpeechSetup } from "./SpeechSetup";
import { TranscriptionSetupPanel } from "./TranscriptionSetupPanel";

afterEach(() => vi.useRealTimers());
it("confirms updates and deletion separately and returns to setup", async () => {
  const prepareSpeech = vi.fn().mockResolvedValue({});
  const removeSpeechModel = vi.fn().mockResolvedValue({});
  const getSpeechSetup = vi
    .fn()
    .mockResolvedValueOnce({ ...idle, ready: true })
    .mockResolvedValueOnce({
      ...idle,
      ready: true,
      error: "SPEECH_UPDATE_FAILED",
    })
    .mockResolvedValue(idle);
  render(
    <SpeechSetup
      api={
        {
          getSpeechSetup,
          prepareSpeech,
          removeSpeechModel,
        } as unknown as StreamerApi
      }
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Update Whisper Small" }),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent("190.1 MB");
  expect(prepareSpeech).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Allow download"));
  expect(await screen.findByRole("alert")).toHaveTextContent("previous model");
  expect(prepareSpeech).toHaveBeenCalledWith(true);
  fireEvent.click(screen.getByRole("button", { name: "Delete Whisper Small" }));
  fireEvent.click(screen.getByText("Cancel"));
  expect(removeSpeechModel).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete Whisper Small" }));
  fireEvent.click(screen.getByText("Delete model"));
  expect(await screen.findByText("Enable voice search")).toBeVisible();
  expect(removeSpeechModel).toHaveBeenCalledOnce();
});
it("confirms subtitle model updates and deletion independently of voice search", async () => {
  const status = {
    supported: true,
    state: "ready",
    ready: true,
    receivedBytes: 635000000,
    totalBytes: 635000000,
    modelBytes: 486000000,
  };
  const prepareTranscription = vi.fn(async () => ({
    ...status,
    updateFailed: true,
  }));
  const removed = { ...status, ready: false, state: "idle" };
  const removeTranscriptionModel = vi.fn(async () => removed);
  const getTranscriptionSetup = vi
    .fn()
    .mockResolvedValueOnce(status)
    .mockResolvedValueOnce({ ...status, updateFailed: true })
    .mockResolvedValue(removed);
  render(
    <TranscriptionSetupPanel
      api={
        {
          prepareTranscription,
          removeTranscriptionModel,
          getTranscriptionSetup,
        } as unknown as StreamerApi
      }
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Update Faster-whisper Small" }),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent("486.0 MB");
  expect(prepareTranscription).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Allow download"));
  expect(await screen.findByRole("alert")).toHaveTextContent("previous model");
  expect(prepareTranscription).toHaveBeenCalledWith(true);
  const remove = screen.getByRole("button", {
    name: "Delete Faster-whisper Small",
  });
  fireEvent.click(remove);
  fireEvent.click(screen.getByText("Cancel"));
  expect(removeTranscriptionModel).not.toHaveBeenCalled();
  fireEvent.click(remove);
  fireEvent.click(screen.getByText("Delete model"));
  expect(await screen.findByText("Enable audio transcription")).toBeVisible();
  expect(removeTranscriptionModel).toHaveBeenCalledOnce();
});
const idle = {
  runtime: true,
  ready: false,
  downloading: false,
  modelBytes: 190085487,
};
const downloading = {
  ...idle,
  downloading: true,
  download: {
    state: "downloading" as const,
    receivedBytes: 80000000,
    totalBytes: 190085487,
    percentage: 42.08,
    bytesPerSecond: 4000000,
    remainingSeconds: 28,
  },
};

it("shows the model, total size and separate download controls for both speech features", async () => {
  const api = {
    getSpeechSetup: vi.fn().mockResolvedValue(idle),
    getTranscriptionSetup: vi.fn().mockResolvedValue({
      state: "idle",
      ready: false,
      supported: true,
      totalBytes: 635000000,
      modelBytes: 486000000,
      receivedBytes: 0,
    }),
    prepareSpeech: vi.fn(),
    prepareTranscription: vi.fn(),
  } as unknown as StreamerApi;
  render(
    <>
      <SpeechSetup api={api} />
      <TranscriptionSetupPanel api={api} />
    </>,
  );
  for (const [feature, model, size] of [
    ["Voice search", "Whisper Small", "190.1 MB"],
    ["Whisper audio transcription", "Faster-whisper Small", "635.0 MB"],
  ] as const) {
    const region = screen.getByRole("region", { name: feature });
    expect(await screen.findByText(model)).toBeVisible();
    const block = region.querySelector(".speech-model__download");
    expect(block).toHaveTextContent(model);
    expect(block).toHaveTextContent(
      `One-time download · ${size} · All paired devices`,
    );
    expect(
      block?.querySelector('button [data-icon="download"]'),
    ).toBeInTheDocument();
  }
  expect(api.prepareSpeech).not.toHaveBeenCalled();
  expect(api.prepareTranscription).not.toHaveBeenCalled();
});

it("shows real byte progress and speed, then verification and readiness without another click", async () => {
  vi.useFakeTimers();
  const getSpeechSetup = vi
    .fn()
    .mockResolvedValueOnce(downloading)
    .mockResolvedValueOnce({
      ...downloading,
      download: {
        ...downloading.download,
        state: "verifying",
        receivedBytes: idle.modelBytes,
        bytesPerSecond: null,
        remainingSeconds: null,
      },
    })
    .mockResolvedValue({ ...idle, ready: true });
  render(
    <SpeechSetup
      api={{ getSpeechSetup, prepareSpeech: vi.fn() } as unknown as StreamerApi}
    />,
  );
  await act(async () => undefined);
  expect(screen.getByRole("progressbar")).toHaveAttribute(
    "value",
    String((80000000 / idle.modelBytes) * 100),
  );
  expect(screen.getByText("42%")).toBeVisible();
  expect(screen.getByText("4.0 MB/s")).toBeVisible();
  expect(screen.getByText("About 28 sec left")).toBeVisible();
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Verifying speech model",
  );
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "100");
  expect(screen.queryByText(/sec left/)).not.toBeInTheDocument();
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Whisper Small is ready",
  );
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
});

it("offers retry after an interrupted download", async () => {
  const prepareSpeech = vi.fn().mockResolvedValue({ ready: false });
  const getSpeechSetup = vi
    .fn()
    .mockResolvedValueOnce({ ...idle, error: "SPEECH_MODEL_DOWNLOAD_FAILED" })
    .mockResolvedValue(downloading);
  render(
    <SpeechSetup
      api={{ getSpeechSetup, prepareSpeech } as unknown as StreamerApi}
    />,
  );
  await act(async () => undefined);
  expect(screen.getByRole("alert")).toHaveTextContent("download didn’t finish");
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Try download again" })),
  );
  expect(prepareSpeech).not.toHaveBeenCalled();
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Allow download" })),
  );
  expect(prepareSpeech).toHaveBeenCalledOnce();
  expect(screen.getByRole("progressbar")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("downloads only on click, polls during preparation, and stops polling when ready", async () => {
  vi.useFakeTimers();
  const getSpeechSetup = vi
    .fn()
    .mockResolvedValueOnce(idle)
    .mockResolvedValueOnce({ ...idle, downloading: true })
    .mockResolvedValue({ ...idle, ready: true });
  const prepareSpeech = vi.fn().mockResolvedValue({ ready: false });
  render(
    <SpeechSetup
      api={{ getSpeechSetup, prepareSpeech } as unknown as StreamerApi}
    />,
  );
  await act(async () => undefined);
  expect(prepareSpeech).not.toHaveBeenCalled();
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Enable voice search" }),
    ),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent("190.1 MB");
  fireEvent.click(screen.getByRole("button", { name: "Decline" }));
  expect(prepareSpeech).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Enable voice search" }));
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Allow download" })),
  );
  expect(
    screen.getByRole("progressbar", { name: "Speech model download" }),
  ).not.toHaveAttribute("value");
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Whisper Small is ready",
  );
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(getSpeechSetup).toHaveBeenCalledTimes(3);
  expect(prepareSpeech).toHaveBeenCalledOnce();
});

it("ignores an older status response that arrives after a newer refresh", async () => {
  let old!: (value: typeof idle) => void;
  const getSpeechSetup = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          old = resolve;
        }),
    )
    .mockResolvedValue({ ...idle, ready: true });
  render(
    <SpeechSetup
      api={{ getSpeechSetup, prepareSpeech: vi.fn() } as unknown as StreamerApi}
    />,
  );
  await act(async () => fireEvent.focus(window));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Whisper Small is ready",
  );
  await act(async () => old(idle));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Whisper Small is ready",
  );
});
