import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { FasterWhisperRuntime } from "../src/services/faster-whisper-runtime.js";
import lock from "../src/services/faster-whisper-lock.json" with { type: "json" };

it("pins the runtime, binary wheels and model for each supported server", () => {
  for (const platform of ["linux", "win32"] as const) {
    const files = [...lock[platform], ...lock.shared, ...lock.model];
    expect(new Set(files.map((item) => item.url)).size).toBe(files.length);
    for (const item of files) {
      const url = new URL(item.url);
      expect(url.protocol).toEqual("https:");
      expect([
        "github.com",
        "files.pythonhosted.org",
        "huggingface.co",
      ]).toContain(url.host);
      expect(item.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(item.bytes).toBeGreaterThan(0);
    }
    expect(
      files.some((item) => item.url.includes("faster_whisper-1.2.1-")),
    ).toBe(true);
    expect(files.some((item) => item.url.endsWith("/model.bin"))).toBe(true);
  }
});

it("starts no download on status, coalesces setup and rejects truncated archives before extraction", async () => {
  const directory = await mkdtemp(join(tmpdir(), "streamer-asr-"));
  const download = vi.fn(async () => new Response("truncated"));
  const runtime = new FasterWhisperRuntime(directory, download);
  try {
    expect(runtime.status().ready).toBe(false);
    expect(download).not.toHaveBeenCalled();
    if (!runtime.status().supported) return;
    const job = runtime.prepare();
    expect(runtime.prepare()).toBe(job);
    expect(runtime.status().state).toBe("downloading");
    await expect(job).rejects.toThrow("Transcription setup failed");
    expect(download).toHaveBeenCalledOnce();
    expect(runtime.status()).toMatchObject({ state: "error", ready: false });
    expect(await readdir(directory)).toEqual([]);
    await expect(runtime.prepare()).rejects.toThrow();
    expect(download).toHaveBeenCalledTimes(2);
  } finally {
    await runtime.close();
    await rm(directory, { force: true, recursive: true });
  }
});
