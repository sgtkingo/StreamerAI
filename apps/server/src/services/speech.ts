import { createHash, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createReadStream, existsSync, statSync, unlinkSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MODEL_BYTES = 190085487;
const MODEL_SHA =
  "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb";
const MODEL_URL =
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin";
export const MAX_SPEECH_BYTES = 44 + 30 * 16000 * 2;
export class SpeechError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Only bounded mono, 16 kHz, 16-bit PCM from our recorder is accepted. */
export function validateSpeechWave(audio: Buffer): boolean {
  if (
    audio.length < 3244 ||
    audio.length > MAX_SPEECH_BYTES ||
    audio.toString("ascii", 0, 4) !== "RIFF" ||
    audio.readUInt32LE(4) !== audio.length - 8 ||
    audio.toString("ascii", 8, 16) !== "WAVEfmt " ||
    audio.readUInt32LE(16) !== 16 ||
    audio.readUInt16LE(20) !== 1 ||
    audio.readUInt16LE(22) !== 1 ||
    audio.readUInt32LE(24) !== 16000 ||
    audio.readUInt32LE(28) !== 32000 ||
    audio.readUInt16LE(32) !== 2 ||
    audio.readUInt16LE(34) !== 16 ||
    audio.toString("ascii", 36, 40) !== "data" ||
    audio.readUInt32LE(40) !== audio.length - 44 ||
    audio.length % 2 !== 0
  )
    throw new SpeechError("SPEECH_INVALID_AUDIO");
  let energy = 0;
  for (let i = 44; i < audio.length; i += 2)
    energy += (audio.readInt16LE(i) / 32768) ** 2;
  return Math.sqrt(energy / ((audio.length - 44) / 2)) > 0.003;
}

export class SpeechService {
  private preparing: Promise<void> | null = null;
  private preparationError: string | null = null;
  private preparationPhase: "connecting" | "downloading" | "verifying" =
    "connecting";
  private receivedBytes = 0;
  private transferStartedAt = 0;
  private lastChunkAt = 0;
  private active: Promise<string> | null = null;
  private verifiedStamp: string | null = null;
  private verification: { stamp: string; promise: Promise<boolean> } | null =
    null;
  private child: ChildProcess | null = null;
  private readonly lifetime = new AbortController();
  readonly executable: string;
  private readonly model: string;
  constructor(
    private readonly directory: string,
    executable?: string,
  ) {
    this.executable =
      executable ??
      process.env.STREAMERAI_WHISPER_PATH ??
      fileURLToPath(
        new URL(
          `../../../../dist/speech-runtime/whisper-cli${process.platform === "win32" ? ".exe" : ""}`,
          import.meta.url,
        ),
      );
    this.model = join(directory, "ggml-small-q5_1.bin");
  }
  status() {
    const runtime = existsSync(this.executable);
    const ready =
      !this.lifetime.signal.aborted &&
      !this.preparing &&
      runtime &&
      this.modelStamp() !== null &&
      (this.preparationError === null ||
        this.preparationError === "SPEECH_UPDATE_FAILED");
    const state = this.preparing
      ? this.preparationPhase
      : this.preparationError
        ? "error"
        : ready
          ? "ready"
          : "idle";
    const receivedBytes = ready ? MODEL_BYTES : this.receivedBytes;
    const elapsed = (Date.now() - this.transferStartedAt) / 1000;
    const bytesPerSecond =
      state === "downloading" &&
      elapsed > 0 &&
      Date.now() - this.lastChunkAt < 5000
        ? Math.round(receivedBytes / elapsed)
        : null;
    return {
      runtime,
      installed: existsSync(this.model),
      ready,
      downloading: this.preparing !== null,
      modelBytes: MODEL_BYTES,
      error: this.preparationError,
      download: {
        state,
        receivedBytes,
        totalBytes: MODEL_BYTES,
        percentage: Math.min(100, (receivedBytes / MODEL_BYTES) * 100),
        bytesPerSecond,
        remainingSeconds:
          bytesPerSecond && bytesPerSecond > 0
            ? Math.ceil((MODEL_BYTES - receivedBytes) / bytesPerSecond)
            : null,
      },
    };
  }
  removeModel() {
    this.checkCancelled();
    if (this.active || this.preparing) throw new SpeechError("SPEECH_BUSY");
    // Only the managed voice-search file. Never touch the transcription runtime.
    if (existsSync(this.model)) unlinkSync(this.model);
    this.verifiedStamp = null;
    this.preparationError = null;
    this.receivedBytes = 0;
  }
  /** Only the owner can start a download. Updates replace the file after verification. */
  async prepare(update = false): Promise<void> {
    this.checkCancelled();
    if (!existsSync(this.executable))
      throw new SpeechError("SPEECH_NOT_INSTALLED");
    if (!this.preparing) {
      const previous = update && this.status().ready ? this.modelStamp() : null;
      this.preparationError = null;
      this.receivedBytes = !update && this.modelStamp() ? MODEL_BYTES : 0;
      this.transferStartedAt = 0;
      this.lastChunkAt = 0;
      this.preparationPhase =
        !update && this.modelStamp() ? "verifying" : "connecting";
      this.preparing = this.prepareModel(update)
        .catch((reason: unknown) => {
          this.preparationError =
            previous && previous === this.modelStamp()
              ? "SPEECH_UPDATE_FAILED"
              : "SPEECH_MODEL_DOWNLOAD_FAILED";
          throw reason;
        })
        .finally(() => {
          this.preparing = null;
        });
    }
    return this.preparing;
  }
  private modelStamp(): string | null {
    try {
      const file = statSync(this.model);
      return file.isFile() && file.size === MODEL_BYTES
        ? `${file.size}:${file.mtimeMs}:${file.ctimeMs}`
        : null;
    } catch {
      return null;
    }
  }
  private async modelValid(): Promise<boolean> {
    const stamp = this.modelStamp();
    if (!stamp) return false;
    if (this.verifiedStamp === stamp) return true;
    if (this.verification?.stamp === stamp) return this.verification.promise;
    const promise = (async () => {
      try {
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(this.model, {
          signal: this.lifetime.signal,
        }))
          hash.update(chunk);
        const valid =
          hash.digest("hex") === MODEL_SHA && this.modelStamp() === stamp;
        if (valid) {
          this.verifiedStamp = stamp;
          this.preparationError = null;
        } else this.preparationError = "SPEECH_MODEL_INVALID";
        return valid;
      } catch {
        return false;
      }
    })();
    this.verification = { stamp, promise };
    try {
      return await promise;
    } finally {
      if (this.verification?.promise === promise) this.verification = null;
    }
  }
  private checkCancelled(signal?: AbortSignal) {
    if (this.lifetime.signal.aborted || signal?.aborted)
      throw new SpeechError("SPEECH_CANCELLED");
  }
  private async prepareModel(update: boolean) {
    if (!update && (await this.modelValid())) return;
    this.checkCancelled();
    await this.download();
    this.verifiedStamp = this.modelStamp();
    this.preparationError = null;
  }
  private async download() {
    this.receivedBytes = 0;
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = join(this.directory, `model-${randomUUID()}.partial`);
    try {
      this.preparationPhase = "connecting";
      const response = await fetch(MODEL_URL, {
        signal: AbortSignal.any([
          this.lifetime.signal,
          AbortSignal.timeout(300000),
        ]),
      });
      if (!response.ok || !response.body) throw new Error("download");
      this.preparationPhase = "downloading";
      this.transferStartedAt = Date.now();
      const file = await open(temporary, "wx", 0o600);
      const digest = createHash("sha256");
      let bytes = 0;
      try {
        for await (const chunk of response.body) {
          bytes += chunk.length;
          if (bytes > MODEL_BYTES) throw new Error("size");
          digest.update(chunk);
          await file.writeFile(chunk);
          this.receivedBytes = bytes;
          this.lastChunkAt = Date.now();
        }
      } finally {
        await file.close();
      }
      this.preparationPhase = "verifying";
      if (bytes !== MODEL_BYTES || digest.digest("hex") !== MODEL_SHA)
        throw new Error("digest");
      await rename(temporary, this.model);
    } catch {
      await rm(temporary, { force: true });
      throw new SpeechError("SPEECH_MODEL_DOWNLOAD_FAILED");
    }
  }
  async transcribe(audio: Buffer, signal?: AbortSignal): Promise<string> {
    this.checkCancelled(signal);
    if (!validateSpeechWave(audio)) return "";
    if (this.active) throw new SpeechError("SPEECH_BUSY");
    if (!this.status().ready) throw new SpeechError("SPEECH_NOT_READY");
    const job = this.runTranscription(audio, signal);
    this.active = job;
    try {
      return await job;
    } finally {
      if (this.active === job) this.active = null;
    }
  }
  private async runTranscription(
    audio: Buffer,
    signal?: AbortSignal,
  ): Promise<string> {
    let temporary: string | undefined;
    try {
      if (!(await this.modelValid())) {
        this.checkCancelled(signal);
        throw new SpeechError("SPEECH_NOT_READY");
      }
      this.checkCancelled(signal);
      temporary = await mkdtemp(join(this.directory, "utterance-"));
      const input = join(temporary, "audio.wav"),
        output = join(temporary, "result");
      await writeFile(input, audio, { mode: 0o600 });
      this.checkCancelled(signal);
      await new Promise<void>((resolve, reject) => {
        let timedOut = false;
        let spawnFailed = false;
        const child = spawn(
          this.executable,
          [
            "-m",
            this.model,
            "-f",
            input,
            "-l",
            "auto",
            "-otxt",
            "-of",
            output,
            "-nt",
            "-t",
            "4",
          ],
          { windowsHide: true, stdio: "ignore" },
        );
        this.child = child;
        const abort = () => {
          child.kill();
        };
        signal?.addEventListener("abort", abort, { once: true });
        this.lifetime.signal.addEventListener("abort", abort, { once: true });
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill();
        }, 90000);
        child.on("error", () => {
          spawnFailed = true;
        });
        child.on("close", (code) => {
          if (this.child === child) this.child = null;
          signal?.removeEventListener("abort", abort);
          this.lifetime.signal.removeEventListener("abort", abort);
          clearTimeout(timer);
          if (signal?.aborted || this.lifetime.signal.aborted)
            reject(new SpeechError("SPEECH_CANCELLED"));
          else if (timedOut) reject(new SpeechError("SPEECH_TIMEOUT"));
          else if (spawnFailed) reject(new SpeechError("SPEECH_FAILED"));
          else if (code === 0) resolve();
          else reject(new SpeechError("SPEECH_FAILED"));
        });
      });
      return (await readFile(output + ".txt", "utf8"))
        .replace(/\[[^\]]*\]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 2000);
    } finally {
      if (temporary)
        await rm(temporary, {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 100,
        });
    }
  }
  async close() {
    this.lifetime.abort();
    this.child?.kill();
    await Promise.allSettled([
      this.preparing,
      this.active,
      this.verification?.promise,
    ]);
  }
}
