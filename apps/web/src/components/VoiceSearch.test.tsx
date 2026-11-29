import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { VoiceSearch } from "./VoiceSearch";
import { captureSpeech } from "../speech-capture";
import type { StreamerApi } from "../api/client";

vi.mock("../speech-capture", () => ({ captureSpeech: vi.fn() }));
beforeEach(() => vi.clearAllMocks());
function recording() {
  let finish!: (audio: Blob | null) => void;
  const finished = new Promise<Blob | null>((resolve) => {
    finish = resolve;
  });
  const recorder = {
    finished,
    stop: vi.fn(() => finish(new Blob(["audio"], { type: "audio/wav" }))),
    cancel: vi.fn(() => finish(null)),
  };
  vi.mocked(captureSpeech).mockResolvedValue(recorder);
  return { recorder, finish };
}
it("records only on click, stops on the second click and submits the local transcript once", async () => {
  const { recorder } = recording();
  const transcribeSpeech = vi
      .fn()
      .mockResolvedValue({ text: " Najdi český film " }),
    onTranscript = vi.fn();
  render(
    <VoiceSearch
      api={{ transcribeSpeech } as unknown as StreamerApi}
      profileId="viewer"
      disabled={false}
      onTranscript={onTranscript}
    />,
  );
  expect(captureSpeech).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  const opening = screen.getByRole("button", { name: "Opening microphone" });
  expect(opening).toHaveAttribute("aria-busy", "true");
  expect(screen.getByRole("status")).toHaveTextContent(
    "Allow microphone access",
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Finish voice search" }),
  );
  await waitFor(() =>
    expect(onTranscript).toHaveBeenCalledWith("Najdi český film"),
  );
  expect(onTranscript).toHaveBeenCalledTimes(1);
  expect(recorder.stop).toHaveBeenCalledOnce();
  expect(transcribeSpeech).toHaveBeenCalledWith(
    "viewer",
    expect.any(Blob),
    expect.any(AbortSignal),
  );
});
it("never searches after silent capture, unmount or a late response", async () => {
  const { finish } = recording();
  const onTranscript = vi.fn(),
    transcribeSpeech = vi.fn();
  const view = render(
    <VoiceSearch
      api={{ transcribeSpeech } as unknown as StreamerApi}
      profileId="viewer"
      disabled={false}
      onTranscript={onTranscript}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  await screen.findByRole("button", { name: "Finish voice search" });
  await act(async () => finish(null));
  expect(transcribeSpeech).not.toHaveBeenCalled();
  const { recorder } = recording();
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  await screen.findByRole("button", { name: "Finish voice search" });
  view.unmount();
  expect(recorder.cancel).toHaveBeenCalled();
  expect(onTranscript).not.toHaveBeenCalled();
});
it("discards an in-flight transcription when a normal search starts", async () => {
  const { finish } = recording();
  let reply!: (value: { text: string }) => void;
  const transcribeSpeech = vi.fn(
      () =>
        new Promise<{ text: string }>((resolve) => {
          reply = resolve;
        }),
    ),
    onTranscript = vi.fn();
  const api = { transcribeSpeech } as unknown as StreamerApi;
  const view = render(
    <VoiceSearch
      api={api}
      profileId="viewer"
      disabled={false}
      onTranscript={onTranscript}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  await screen.findByRole("button", { name: "Finish voice search" });
  await act(async () => finish(new Blob(["audio"])));
  await waitFor(() => expect(transcribeSpeech).toHaveBeenCalledOnce());
  view.rerender(
    <VoiceSearch
      api={api}
      profileId="viewer"
      disabled
      onTranscript={onTranscript}
    />,
  );
  await act(async () => reply({ text: "Late transcript" }));
  expect(onTranscript).not.toHaveBeenCalled();
});

it("cancels a native page handoff and ignores the old capture after a new one starts", async () => {
  const first = recording();
  // Delay the old completion to expose a race with the next recorder.
  first.recorder.cancel.mockImplementation(() => undefined);
  const onTranscript = vi.fn();
  const api = {
    transcribeSpeech: vi.fn().mockResolvedValue({ text: "new query" }),
  } as unknown as StreamerApi;
  render(
    <VoiceSearch
      api={api}
      profileId="viewer"
      disabled={false}
      onTranscript={onTranscript}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  await screen.findByRole("button", { name: "Finish voice search" });
  fireEvent(window, new Event("streamer:voice-cancel"));
  const second = recording();
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  await screen.findByRole("button", { name: "Finish voice search" });
  await act(async () => first.finish(null));
  fireEvent.click(screen.getByRole("button", { name: "Finish voice search" }));
  await waitFor(() => expect(onTranscript).toHaveBeenCalledWith("new query"));
  expect(second.recorder.stop).toHaveBeenCalledOnce();
});

it("never submits a transcript returned after the page is left", async () => {
  const capture = recording();
  let reply!: (value: { text: string }) => void;
  const api = {
    transcribeSpeech: vi.fn(
      () =>
        new Promise<{ text: string }>((resolve) => {
          reply = resolve;
        }),
    ),
  } as unknown as StreamerApi;
  const onTranscript = vi.fn();
  render(
    <VoiceSearch
      api={api}
      profileId="viewer"
      disabled={false}
      onTranscript={onTranscript}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  await screen.findByRole("button", { name: "Finish voice search" });
  await act(async () => capture.finish(new Blob(["audio"])));
  await waitFor(() => expect(api.transcribeSpeech).toHaveBeenCalledOnce());
  fireEvent(window, new Event("pagehide"));
  await act(async () => reply({ text: "late query" }));
  expect(onTranscript).not.toHaveBeenCalled();
});

it("reacts to actual microphone levels and shows a busy transcription until the result arrives", async () => {
  recording();
  let reply!: (value: { text: string }) => void;
  const transcribeSpeech = vi.fn(
    () =>
      new Promise<{ text: string }>((resolve) => {
        reply = resolve;
      }),
  );
  const onTranscript = vi.fn();
  const view = render(
    <VoiceSearch
      api={{ transcribeSpeech } as unknown as StreamerApi}
      profileId="viewer"
      disabled={false}
      onTranscript={onTranscript}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  const button = await screen.findByRole("button", {
    name: "Finish voice search",
  });
  expect(screen.getByRole("status")).toHaveTextContent("Listening…");
  expect(button).toHaveAttribute("aria-pressed", "true");
  expect(
    view.container.querySelector(".composer-microphone__meter"),
  ).toBeInTheDocument();
  const onLevel = vi.mocked(captureSpeech).mock.calls[0][1]!;
  act(() => onLevel(0.75));
  expect(view.container.querySelector(".composer-voice")).toHaveStyle({
    "--voice-level": "0.75",
  });
  act(() => onLevel(0));
  expect(view.container.querySelector(".composer-voice")).toHaveStyle({
    "--voice-level": "0",
  });
  fireEvent.click(button);
  const busy = await screen.findByRole("button", {
    name: "Transcribing on your home server",
  });
  expect(busy).toBeDisabled();
  expect(busy).toHaveAttribute("aria-busy", "true");
  expect(screen.getByRole("status")).toHaveTextContent("Transcribing…");
  expect(
    view.container.querySelector(".composer-microphone__spinner"),
  ).toBeInTheDocument();
  await act(async () => reply({ text: "a good comedy" }));
  expect(onTranscript).toHaveBeenCalledWith("a good comedy");
  expect(screen.getByRole("button", { name: "Search by voice" })).toBeEnabled();
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

it("clears the meter on cancellation and ignores levels from an older recording", async () => {
  recording();
  const view = render(
    <VoiceSearch
      api={{ transcribeSpeech: vi.fn() } as unknown as StreamerApi}
      profileId="viewer"
      disabled={false}
      onTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  await screen.findByRole("button", { name: "Finish voice search" });
  const onLevel = vi.mocked(captureSpeech).mock.calls[0][1]!;
  act(() => onLevel(0.8));
  fireEvent.keyDown(document, { key: "Escape" });
  await screen.findByRole("button", { name: "Search by voice" });
  recording();
  fireEvent.click(screen.getByRole("button", { name: "Search by voice" }));
  await screen.findByRole("button", { name: "Finish voice search" });
  act(() => onLevel(1));
  expect(view.container.querySelector(".composer-voice")).toHaveStyle({
    "--voice-level": "0",
  });
});
