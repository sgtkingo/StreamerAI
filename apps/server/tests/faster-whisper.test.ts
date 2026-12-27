import {
  mkdir,
  writeFile,
  truncate,
  mkdtemp,
  readdir,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, it, vi } from "vitest";
import { FasterWhisperRuntime } from "../src/services/faster-whisper-runtime.js";
import lock from "../src/services/faster-whisper-lock.json" with { type: "json" };

it("keeps the previous model after a failed update and removes only the transcription bundle", async () => {
  const root = await mkdtemp(join(tmpdir(), "streamer-update-"));
  const download = vi.fn(async () => new Response("bad"));
  const runtime = new FasterWhisperRuntime(root, download);
  try {
    if (!runtime.status().supported) return;
    const dir = runtime.directory;
    await mkdir(join(dir, "python/bin"), { recursive: true });
    await mkdir(join(dir, "packages/faster_whisper"), { recursive: true });
    await mkdir(join(dir, "model"));
    for (const path of [
      runtime.python,
      join(dir, "ready"),
      join(dir, "packages/faster_whisper/__init__.py"),
      join(root, "other"),
    ])
      await writeFile(path, "");
    for (const asset of lock.model) {
      const file = join(dir, "model", basename(new URL(asset.url).pathname));
      await writeFile(file, "");
      await truncate(file, asset.bytes);
    }
    expect(runtime.status().ready).toBe(true);
    const task = runtime.prepare(true);
    expect(runtime.status().totalBytes).toBe(runtime.status().modelBytes);
    await expect(runtime.remove()).rejects.toThrow("busy");
    await expect(task).rejects.toThrow();
    expect(download.mock.calls[0]).toContain(lock.model[0]!.url);
    expect(runtime.status()).toMatchObject({ ready: true, updateFailed: true });
    await runtime.remove();
    expect(await readdir(root)).toEqual(["other"]);
    expect(runtime.status()).toMatchObject({
      ready: false,
      installed: false,
      state: "idle",
    });
  } finally {
    await runtime.close();
    await rm(root, { recursive: true, force: true });
  }
});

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
