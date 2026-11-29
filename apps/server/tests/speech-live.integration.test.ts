import { expect, it } from "vitest";
import { resolve } from "node:path";
import { readdir } from "node:fs/promises";
import { SpeechService } from "../src/services/speech.js";

// Opt in: downloads the pinned 190 MB multilingual model and runs real CPU STT.
it.skipIf(process.env.STREAMERAI_SPEECH_LIVE !== "1")(
  "transcribes a real WAV using the packaged local engine",
  async () => {
    const service = new SpeechService(
      resolve(import.meta.dirname, "../../../data/speech"),
    );
    await service.prepare();
    const response = await fetch(
      "https://raw.githubusercontent.com/ggml-org/whisper.cpp/2eeeba56e9edd762b4b38467bab96c2517163158/samples/jfk.wav",
    );
    expect(response.ok).toBe(true);
    const source = Buffer.from(await response.arrayBuffer());
    // Normalize the public sample's extra RIFF metadata into our browser wire format.
    let format = Buffer.alloc(0),
      pcm = Buffer.alloc(0);
    for (let offset = 12; offset + 8 <= source.length;) {
      const size = source.readUInt32LE(offset + 4),
        tag = source.toString("ascii", offset, offset + 4);
      if (tag === "fmt ") format = source.subarray(offset + 8, offset + 24);
      if (tag === "data") pcm = source.subarray(offset + 8, offset + 8 + size);
      offset += 8 + size + (size % 2);
    }
    expect(format.readUInt16LE(0)).toBe(1);
    expect(format.readUInt16LE(2)).toBe(1);
    expect(format.readUInt32LE(4)).toBe(16000);
    const audio = Buffer.alloc(44 + pcm.length);
    audio.write("RIFF");
    audio.writeUInt32LE(audio.length - 8, 4);
    audio.write("WAVEfmt ", 8);
    audio.writeUInt32LE(16, 16);
    format.copy(audio, 20);
    audio.write("data", 36);
    audio.writeUInt32LE(pcm.length, 40);
    pcm.copy(audio, 44);
    const text = await service.transcribe(audio);
    expect(text.toLowerCase()).toContain("ask not");
    expect(text.toLowerCase()).toContain("country");
    // A cancelled request releases the single CPU slot and leaves no recordings.
    const controller = new AbortController();
    const cancelled = service.transcribe(audio, controller.signal);
    await expect(service.transcribe(audio)).rejects.toThrow("SPEECH_BUSY");
    const rejected = expect(cancelled).rejects.toThrow("SPEECH_CANCELLED");
    await new Promise((resolve) => setTimeout(resolve, 100));
    controller.abort();
    await rejected;
    expect(
      (
        await readdir(resolve(import.meta.dirname, "../../../data/speech"))
      ).filter((name) => name.startsWith("utterance-")),
    ).toEqual([]);
    await service.close();
  },
  300000,
);
