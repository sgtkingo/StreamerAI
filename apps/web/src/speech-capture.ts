import { translate } from "./i18n";
export const SPEECH_RATE = 16000;
export function speechWave(samples: Float32Array, sourceRate: number): Blob {
  const length = Math.min(
    30 * SPEECH_RATE,
    Math.floor((samples.length * SPEECH_RATE) / sourceRate),
  );
  const bytes = new ArrayBuffer(44 + length * 2),
    view = new DataView(bytes);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++)
      view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, bytes.byteLength - 8, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SPEECH_RATE, true);
  view.setUint32(28, SPEECH_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    const start = Math.floor((i * sourceRate) / SPEECH_RATE),
      end = Math.max(
        start + 1,
        Math.floor(((i + 1) * sourceRate) / SPEECH_RATE),
      );
    let sum = 0;
    for (let j = start; j < end && j < samples.length; j++) sum += samples[j];
    const value = Math.max(-1, Math.min(1, sum / (end - start)));
    view.setInt16(
      44 + i * 2,
      Math.round(value * (value < 0 ? 32768 : 32767)),
      true,
    );
  }
  return new Blob([bytes], { type: "audio/wav" });
}
export interface SpeechCapture {
  finished: Promise<Blob | null>;
  stop(): void;
  cancel(): void;
}
export async function captureSpeech(
  signal?: AbortSignal,
  onLevel?: (level: number) => void,
): Promise<SpeechCapture> {
  signal?.throwIfAborted();
  if (
    !window.isSecureContext ||
    !navigator.mediaDevices?.getUserMedia ||
    !window.AudioContext
  )
    throw new Error(
      translate(
        "Voice search needs microphone access over HTTPS or localhost.",
      ),
    );
  const context = new AudioContext();
  let closing = false;
  const closeContext = () => {
    if (!closing) {
      closing = true;
      void context.close().catch(() => undefined);
    }
  };
  signal?.addEventListener("abort", closeContext, { once: true });
  void context.resume().catch(() => undefined);
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    if (signal?.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      signal.throwIfAborted();
    }
  } catch (reason) {
    closeContext();
    throw reason;
  } finally {
    signal?.removeEventListener("abort", closeContext);
  }
  let source: MediaStreamAudioSourceNode,
    processor: ScriptProcessorNode,
    mute: GainNode;
  try {
    source = context.createMediaStreamSource(stream);
    processor = context.createScriptProcessor(4096, 1, 1);
    mute = context.createGain();
  } catch (reason) {
    stream.getTracks().forEach((track) => track.stop());
    closeContext();
    throw reason;
  }
  mute.gain.value = 0;
  const chunks: Float32Array[] = [];
  let count = 0,
    ended = false,
    heard = false,
    lastVoice = performance.now();
  const started = performance.now();
  let finish!: (value: Blob | null) => void;
  const finished = new Promise<Blob | null>((resolve) => {
    finish = resolve;
  });
  const end = (cancel = false) => {
    if (ended) return;
    ended = true;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", cancelCapture);
    signal?.removeEventListener("abort", cancelCapture);
    processor.onaudioprocess = null;
    source.disconnect();
    processor.disconnect();
    mute.disconnect();
    stream.getTracks().forEach((track) => track.stop());
    closeContext();
    onLevel?.(0);
    if (cancel || !heard) {
      finish(null);
      return;
    }
    const samples = new Float32Array(count);
    let offset = 0;
    for (const chunk of chunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }
    finish(speechWave(samples, context.sampleRate));
  };
  const cancelCapture = () => end(true);
  const hidden = () => {
    if (document.hidden) cancelCapture();
  };
  const timer = window.setInterval(() => {
    const now = performance.now();
    if (
      now - started > 30000 ||
      (heard && now - lastVoice > 1400) ||
      (!heard && now - started > 8000)
    )
      end();
  }, 100);
  processor.onaudioprocess = (event) => {
    if (ended) return;
    const input = event.inputBuffer.getChannelData(0);
    if (count + input.length > context.sampleRate * 30) {
      end();
      return;
    }
    chunks.push(input.slice());
    count += input.length;
    let energy = 0;
    for (const value of input) energy += value * value;
    const rms = Math.sqrt(energy / input.length);
    // Keep background noise quiet, but make normal speech visible on small meters.
    onLevel?.(Math.min(1, Math.max(0, (rms - 0.008) / 0.12)));
    if (rms > 0.012) {
      heard = true;
      lastVoice = performance.now();
    }
  };
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", cancelCapture);
  signal?.addEventListener("abort", cancelCapture, { once: true });
  stream.getTracks().forEach((track) => {
    track.onended = cancelCapture;
  });
  try {
    source.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);
  } catch (reason) {
    cancelCapture();
    throw reason;
  }
  if (document.hidden || signal?.aborted) cancelCapture();
  return { finished, stop: () => end(), cancel: cancelCapture };
}
