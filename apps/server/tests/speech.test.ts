import { afterEach, expect, it, vi } from "vitest";
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
  truncateSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStreamerDatabase } from "@streamer-ai/database";
import { createApp } from "../src/app.js";
import { readRuntimeConfig } from "../src/runtime-config.js";
import {
  SpeechService,
  validateSpeechWave,
  MAX_SPEECH_BYTES,
} from "../src/services/speech.js";
import { NonPersistentMemorySecretStore } from "../src/stores/secret-store.js";

export function wave(amplitude = 0, seconds = 1) {
  const audio = Buffer.alloc(44 + 16000 * 2 * seconds);
  audio.write("RIFF");
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write("WAVEfmt ", 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(16000, 24);
  audio.writeUInt32LE(32000, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(audio.length - 44, 40);
  for (let i = 44; i < audio.length; i += 2)
    audio.writeInt16LE(Math.round(Math.sin(i / 20) * amplitude), i);
  return audio;
}
afterEach(() => vi.restoreAllMocks());
it("keeps the previous file after an invalid update and deletes only the search model", async () => {
  const directory = mkdtempSync(join(tmpdir(), "streamer-voice-update-"));
  const model = join(directory, "ggml-small-q5_1.bin");
  const service = new SpeechService(directory, process.execPath);
  try {
    writeFileSync(model, "old");
    truncateSync(model, service.status().modelBytes);
    writeFileSync(join(directory, "other"), "keep");
    const request = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("broken"));
    const job = service.prepare(true);
    expect(() => service.removeModel()).toThrow("SPEECH_BUSY");
    await expect(job).rejects.toThrow("SPEECH_MODEL_DOWNLOAD_FAILED");
    expect(request).toHaveBeenCalledOnce();
    expect(service.status()).toMatchObject({
      ready: true,
      installed: true,
      error: "SPEECH_UPDATE_FAILED",
    });
    service.removeModel();
    expect(service.status()).toMatchObject({
      ready: false,
      installed: false,
      error: null,
    });
    expect(readdirSync(directory)).toEqual(["other"]);
  } finally {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
it("reports actual streamed bytes and keeps progress when a download fails", async () => {
  const directory = mkdtempSync(join(tmpdir(), "streamer-speech-progress-"));
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
    },
  });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body));
  const service = new SpeechService(directory, process.execPath);
  const preparing = service.prepare();
  const failure = expect(preparing).rejects.toThrow(
    "SPEECH_MODEL_DOWNLOAD_FAILED",
  );
  try {
    stream.enqueue(new Uint8Array(4096));
    await vi.waitFor(() =>
      expect(service.status().download.receivedBytes).toBe(4096),
    );
    expect(service.status().download).toMatchObject({
      state: "downloading",
      totalBytes: 190085487,
    });
    stream.enqueue(new Uint8Array(8192));
    await vi.waitFor(() =>
      expect(service.status().download.receivedBytes).toBe(12288),
    );
    stream.close();
    await failure;
    expect(service.status().download).toMatchObject({
      state: "error",
      receivedBytes: 12288,
    });
    expect(readdirSync(directory)).toEqual([]);
  } finally {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
it("rejects truncated models, verifies cached model content, and forbids work after shutdown", async () => {
  const directory = mkdtempSync(join(tmpdir(), "streamer-speech-integrity-"));
  const model = join(directory, "ggml-small-q5_1.bin");
  const service = new SpeechService(directory, process.execPath);
  const fetcher = vi.spyOn(globalThis, "fetch");
  try {
    writeFileSync(model, "truncated");
    expect(service.status().ready).toBe(false);
    // A correctly sized but corrupt file must not be sent to the native parser.
    truncateSync(model, 190085487);
    await expect(service.transcribe(wave(5000))).rejects.toThrow(
      "SPEECH_NOT_READY",
    );
    expect(service.status()).toMatchObject({
      ready: false,
      error: "SPEECH_MODEL_INVALID",
    });
    expect(fetcher).not.toHaveBeenCalled();
    await service.close();
    await expect(service.prepare()).rejects.toThrow("SPEECH_CANCELLED");
    await expect(service.transcribe(wave())).rejects.toThrow(
      "SPEECH_CANCELLED",
    );
  } finally {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
it("shares model preparation and rejects corrupt downloads without publishing a model", async () => {
  const directory = mkdtempSync(join(tmpdir(), "streamer-speech-download-"));
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("invalid model"));
  const service = new SpeechService(directory, process.execPath);
  try {
    const outcomes = await Promise.allSettled([
      service.prepare(),
      service.prepare(),
    ]);
    expect(outcomes.map((result) => result.status)).toEqual([
      "rejected",
      "rejected",
    ]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(service.status()).toMatchObject({
      ready: false,
      downloading: false,
      error: "SPEECH_MODEL_DOWNLOAD_FAILED",
    });
    expect(readdirSync(directory)).toEqual([]);
  } finally {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
it("rejects malformed, oversized and non-PCM recordings and distinguishes silence", () => {
  expect(validateSpeechWave(wave())).toBe(false);
  expect(validateSpeechWave(wave(5000))).toBe(true);
  for (const audio of [
    Buffer.alloc(0),
    Buffer.alloc(MAX_SPEECH_BYTES + 1),
    wave().subarray(0, 500),
  ])
    expect(() => validateSpeechWave(audio)).toThrow("SPEECH_INVALID_AUDIO");
  const stereo = wave();
  stereo.writeUInt16LE(2, 22);
  expect(() => validateSpeechWave(stereo)).toThrow("SPEECH_INVALID_AUDIO");
});
it("does not launch STT or download models for silence or an unprepared server", async () => {
  const fetcher = vi.spyOn(globalThis, "fetch");
  const service = new SpeechService("missing-speech-test", "missing-runtime");
  await expect(service.transcribe(wave())).resolves.toBe("");
  await expect(service.transcribe(wave(5000))).rejects.toThrow(
    "SPEECH_NOT_READY",
  );
  expect(fetcher).not.toHaveBeenCalled();
});
it("requires pairing, household membership, profile unlock and owner access for model preparation", async () => {
  const directory = mkdtempSync(join(tmpdir(), "streamer-speech-test-"));
  const database = openStreamerDatabase({ filename: ":memory:" });
  const app = createApp({
    environment: "test",
    logger: false,
    database,
    secretStore: new NonPersistentMemorySecretStore(),
    runtimeConfig: readRuntimeConfig({
      NODE_ENV: "test",
      STREAMERAI_ACCESS_MODE: "paired",
      STREAMERAI_DATA_DIR: directory,
    }),
  });
  const headers = { host: "localhost:5173", origin: "http://localhost:5173" };
  const cookie = (result: { headers: Record<string, unknown> }) =>
    String(result.headers["set-cookie"]).split(";", 1)[0]!;
  const status = "/api/v1/profiles/default/speech";
  try {
    expect((await app.inject({ url: status, headers })).statusCode).toBe(401);
    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/installation/setup",
      headers,
      payload: {},
    });
    const ownerHeaders = { ...headers, cookie: cookie(setup) };
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/local",
      headers: ownerHeaders,
      payload: { masterPin: "01234567" },
    });
    const viewer = await app.inject({
      method: "POST",
      url: "/api/v1/installation/authorize",
      headers,
      payload: { masterPin: "01234567", admin: false },
    });
    const viewerHeaders = { ...headers, cookie: cookie(viewer) };
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: "/api/v1/admin/transcription/model",
          headers: viewerHeaders,
        })
      ).statusCode,
    ).toBe(403);
    const remove = {
      method: "DELETE",
      url: "/api/v1/admin/speech/model",
    } as const;
    expect(
      (await app.inject({ ...remove, headers: viewerHeaders })).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ ...remove, headers: ownerHeaders })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ url: status, headers: viewerHeaders })).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/admin/transcription/prepare",
          headers: viewerHeaders,
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          url: "/api/v1/admin/transcription",
          headers: ownerHeaders,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/admin/speech/prepare",
          headers: viewerHeaders,
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: status + "/transcribe",
          headers: { ...viewerHeaders, "content-type": "audio/wav" },
          payload: wave(0, 5),
        })
      ).json(),
    ).toEqual({ text: "" });
    expect(
      (
        await app.inject({
          method: "POST",
          url: status + "/transcribe",
          headers: { ...viewerHeaders, "content-type": "audio/wav" },
          payload: Buffer.alloc(MAX_SPEECH_BYTES + 1),
        })
      ).statusCode,
    ).toBe(413);
    database.accounts.upsert({ id: "other", name: "Other" });
    database.profiles.create({
      id: "other-profile",
      accountId: "other",
      name: "Other",
      locale: "en",
    });
    expect(
      (
        await app.inject({
          url: "/api/v1/profiles/other-profile/speech",
          headers: viewerHeaders,
        })
      ).statusCode,
    ).toBe(404);
    database.profiles.setPinHash("default", "1".repeat(64));
    expect(
      (await app.inject({ url: status, headers: viewerHeaders })).statusCode,
    ).toBe(423);
  } finally {
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
