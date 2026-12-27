import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import {
  TranscriptionEventSchema,
  mediaLanguageCode,
  MediaLanguageSchema,
  type TranscriptionSetup,
  type TranscriptionEvent,
  type PlaybackAudioTrack,
} from "@streamer-ai/contracts";
import {
  FasterWhisperRuntime,
  workerPrelude,
} from "./faster-whisper-runtime.js";

export interface SubtitleTranscriber {
  status(): TranscriptionSetup;
  prepare(update?: boolean): Promise<void>;
  remove(): Promise<void>;
  close(): Promise<void>;
  transcribe(
    source: string,
    audio: PlaybackAudioTrack,
    signal: AbortSignal,
  ): AsyncIterable<TranscriptionEvent>;
}

// Decode one bounded window at a time. Two seconds of audio either side of
// each boundary provide acoustic context. Each word belongs to one window.
const worker =
  workerPrelude +
  `
import json
import numpy as np
language = None if sys.argv[1] == "auto" else sys.argv[1]
rate = 32000
offset = 0
data = b""
while True:
    pad = 2 if offset else 0
    span = 120 if offset else 30
    target = (pad + span + 2) * rate
    data += sys.stdin.buffer.read(target - len(data))
    if len(data) <= pad * rate:
        break
    final = len(data) < target
    end = offset - pad + len(data) / rate if final else offset + span
    audio = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768
    segments, info = model.transcribe(audio, language=language, beam_size=5,
        condition_on_previous_text=False, vad_filter=False, word_timestamps=True)
    cues = []
    for segment in segments:
        words = [w for w in segment.words or []
                 if offset <= offset - pad + (w.start + w.end)/2 < end]
        if not words:
            continue
        start = max(offset, offset - pad + words[0].start)
        stop = min(end, offset - pad + words[-1].end)
        text = "".join(w.word for w in words).strip()
        if any(char.isalnum() for char in text) and round(stop,3) > round(start,3):
            cues.append(dict(start=round(start,3),end=round(stop,3),text=text))
    if not language and cues and info.language_probability > 0.8:
        language = info.language
    print(json.dumps(dict(type="progress", through=end, cues=cues)), flush=True)
    if final:
        break
    offset += span
    data = data[-4*rate:]
`;

function completed(child: ChildProcess) {
  return new Promise<boolean>((resolve) => {
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });
}

export class FasterWhisperTranscriber implements SubtitleTranscriber {
  constructor(
    private readonly runtime: FasterWhisperRuntime,
    private readonly ffmpeg = process.env.STREAMERAI_FFMPEG_PATH || "ffmpeg",
  ) {}
  private active = 0;
  status() {
    const status = this.runtime.status();
    return { ...status, busy: status.busy || this.active > 0 };
  }
  prepare(update = false) {
    if (this.active) return Promise.reject(new Error("Transcription busy"));
    return this.runtime.prepare(update);
  }
  remove() {
    if (this.active) return Promise.reject(new Error("Transcription busy"));
    return this.runtime.remove();
  }
  close() {
    return this.runtime.close();
  }
  async *transcribe(
    source: string,
    audio: PlaybackAudioTrack,
    signal: AbortSignal,
  ): AsyncGenerator<TranscriptionEvent> {
    this.active++;
    try {
      yield* this.run(source, audio, signal);
    } finally {
      this.active--;
    }
  }
  private async *run(
    source: string,
    audio: PlaybackAudioTrack,
    signal: AbortSignal,
  ): AsyncGenerator<TranscriptionEvent> {
    await this.runtime.verify(signal);
    signal.throwIfAborted();
    const lang = MediaLanguageSchema.safeParse(
      mediaLanguageCode(audio.language),
    );
    const decoder = spawn(
      this.ffmpeg,
      [
        "-nostdin",
        "-v",
        "error",
        "-i",
        source,
        "-map",
        "0:" + audio.streamIndex,
        "-vn",
        "-sn",
        "-dn",
        "-t",
        "86400",
        "-ac",
        "1",
        // Keep the audio timeline aligned when the stream starts late or has gaps.
        "-af",
        "aresample=16000:async=1:first_pts=0",
        "-f",
        "s16le",
        "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
    );
    const decoded = completed(decoder);
    const recognizer = spawn(
      this.runtime.python,
      ["-I", "-B", "-u", "-c", worker, lang.success ? lang.data : "auto"],
      {
        cwd: this.runtime.directory,
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      },
    );
    const recognized = completed(recognizer);
    const stop = () => {
      decoder.kill();
      recognizer.kill();
    };
    signal.addEventListener("abort", stop, { once: true });
    const pumped = pipeline(decoder.stdout, recognizer.stdin, { signal }).then(
      () => true,
      () => {
        stop();
        return false;
      },
    );
    const lines = createInterface({
      input: recognizer.stdout,
      crlfDelay: Infinity,
    });
    try {
      let through = 0;
      for await (const line of lines) {
        signal.throwIfAborted();
        const event = TranscriptionEventSchema.parse(JSON.parse(line));
        if (event.type !== "progress" || event.through <= through)
          throw new Error("Invalid transcription");
        through = event.through;
        yield event;
      }
      if (
        !through ||
        !(await recognized) ||
        !(await pumped) ||
        !(await decoded)
      )
        throw new Error("Transcription failed");
      signal.throwIfAborted();
      yield { type: "complete" };
    } finally {
      signal.removeEventListener("abort", stop);
      lines.close();
      stop();
      await Promise.all([pumped, recognized, decoded]);
    }
  }
}
