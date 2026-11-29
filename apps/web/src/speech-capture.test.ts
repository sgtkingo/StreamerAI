import { afterEach, expect, it, vi } from "vitest";
import { captureSpeech, speechWave } from "./speech-capture";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function audioDevice() {
  vi.useFakeTimers();
  const stop = vi.fn(),
    close = vi.fn().mockResolvedValue(undefined),
    disconnect = vi.fn();
  const node = { connect: vi.fn(), disconnect };
  const processor: typeof node & {
    onaudioprocess:
      | ((event: {
          inputBuffer: { getChannelData(index: number): Float32Array };
        }) => void)
      | null;
  } = { ...node, onaudioprocess: null };
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi
        .fn()
        .mockResolvedValue({ getTracks: () => [{ stop, onended: null }] }),
    },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate = 48000;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = close;
      createMediaStreamSource = () => node;
      createScriptProcessor = () => processor;
      createGain = () => ({ ...node, gain: { value: 1 } });
    },
  );
  return { stop, close, processor };
}

it("stops the microphone after speech and a pause, or on cancellation", async () => {
  const device = audioDevice();
  const capture = await captureSpeech();
  for (let i = 0; i < 4; i++)
    device.processor.onaudioprocess?.({
      inputBuffer: { getChannelData: () => new Float32Array(4096).fill(0.2) },
    });
  await vi.advanceTimersByTimeAsync(1600);
  expect(await capture.finished).toBeInstanceOf(Blob);
  expect(device.stop).toHaveBeenCalledOnce();
  expect(device.close).toHaveBeenCalledOnce();
  const cancelled = await captureSpeech();
  cancelled.cancel();
  expect(await cancelled.finished).toBeNull();
  expect(device.stop).toHaveBeenCalledTimes(2);
});

it("releases the microphone after silence without uploading a recording", async () => {
  const device = audioDevice();
  const capture = await captureSpeech();
  await vi.advanceTimersByTimeAsync(8200);
  expect(await capture.finished).toBeNull();
  expect(device.stop).toHaveBeenCalledOnce();
});

it("reports bounded live microphone levels, ignores background noise and resets on stop", async () => {
  const device = audioDevice();
  const onLevel = vi.fn();
  const capture = await captureSpeech(undefined, onLevel);
  const frame = device.processor.onaudioprocess!;
  const speak = (volume: number) =>
    frame({
      inputBuffer: {
        getChannelData: () => new Float32Array(4096).fill(volume),
      },
    });
  speak(0.003);
  expect(onLevel).toHaveBeenLastCalledWith(0);
  speak(0.04);
  const quiet = onLevel.mock.lastCall![0] as number;
  expect(quiet).toBeGreaterThan(0);
  speak(0.1);
  expect(onLevel.mock.lastCall![0]).toBeGreaterThan(quiet);
  speak(0.9);
  expect(onLevel).toHaveBeenLastCalledWith(1);
  speak(0);
  expect(onLevel).toHaveBeenLastCalledWith(0);
  speak(0.1);
  capture.stop();
  expect(onLevel).toHaveBeenLastCalledWith(0);
  const calls = onLevel.mock.calls.length;
  speak(0.9);
  expect(onLevel).toHaveBeenCalledTimes(calls);
  expect(await capture.finished).toBeInstanceOf(Blob);
});

it("closes a pending microphone request and stops a stream granted after cancellation", async () => {
  const device = audioDevice();
  let grant!: (value: MediaStream) => void;
  vi.mocked(navigator.mediaDevices.getUserMedia).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );
  const controller = new AbortController();
  const pending = captureSpeech(controller.signal);
  controller.abort();
  expect(device.close).toHaveBeenCalledOnce();
  grant({ getTracks: () => [{ stop: device.stop }] } as unknown as MediaStream);
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(device.stop).toHaveBeenCalledOnce();
  expect(device.close).toHaveBeenCalledOnce();
});

it("stops an active capture when its request is aborted", async () => {
  const device = audioDevice();
  const controller = new AbortController();
  const capture = await captureSpeech(controller.signal);
  controller.abort();
  expect(await capture.finished).toBeNull();
  expect(device.stop).toHaveBeenCalledOnce();
});

it("resamples browser audio into bounded mono 16 kHz PCM without clipping", async () => {
  const samples = new Float32Array(48000).fill(0.5);
  const audio = speechWave(samples, 48000);
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = reject;
    reader.readAsArrayBuffer(audio);
  });
  const view = new DataView(bytes);
  expect(bytes.byteLength).toBe(32044);
  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getInt16(44, true)).toBe(16384);
  expect(view.getUint32(40, true)).toBe(32000);
  expect(speechWave(new Float32Array(48000 * 31), 48000).size).toBe(960044);
});
