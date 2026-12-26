import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SavedTranslation } from "../src/services/saved-translations.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "streamer-srt-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const ticket = {
  grantId: "a",
  profileId: "profile",
  providerId: "provider",
  titleId: "title",
  variantId: "v1",
  sourceSizeBytes: 123,
  sourceFilename: "secret.mkv",
  directUrl: "https://private.example",
  createdAt: "",
  expiresAt: "",
  started: true,
};
const plan = { trackId: "external:opaque", from: "en", to: "cs" } as const;
const cue = { startMs: 29970, endMs: 31530, text: "<Čau> &amp;\nDobrý den." };
const first = { trackId: plan.trackId, startMs: 0, endMs: 30000, cues: [cue] };
const last = { ...first, startMs: 30000, endMs: 32000 };
const signal = new AbortController().signal;

it("keeps overlapping lines once, validates SRT integrity and scopes files to the profile, language and media", async () => {
  const file = new SavedTranslation(dir, ticket, "cs", 32000);
  await file.open(plan, "track");
  expect(file.matches({ ...first, endMs: 31000 }, "cs")).toBe(false);
  expect(file.matches(last, "cs")).toBe(true);
  await Promise.all([file.record(last, signal), file.record(first, signal)]);
  const replay = new SavedTranslation(
    dir,
    { ...ticket, grantId: "new" },
    "cs",
    32000,
  );
  await replay.open();
  expect(replay.saved?.cues).toEqual([cue]);
  for (const other of [
    new SavedTranslation(dir, { ...ticket, profileId: "other" }, "cs", 32000),
    new SavedTranslation(dir, { ...ticket, variantId: "v2" }, "cs", 32000),
    new SavedTranslation(dir, ticket, "de", 32000),
  ]) {
    await other.open();
    expect(other.saved).toBeUndefined();
  }
  const files = await readdir(dir);
  expect(files).toHaveLength(2);
  expect(files.join()).not.toContain("secret");
  await writeFile(
    join(
      dir,
      files.find((f) => f.endsWith(".srt"))!,
    ),
    "1\n00:00:01,000 --> 00:00:02,000\nPartial",
  );
  const broken = new SavedTranslation(dir, ticket, "cs", 32000);
  await broken.open();
  expect(broken.saved).toBeUndefined();
});

it("resumes only a matching source across opaque track changes and leaves canceled windows unfinished", async () => {
  const file = new SavedTranslation(dir, ticket, "cs", 32000);
  await file.open(plan, ["provider", 42]);
  await file.record(first, signal);
  await expect(file.record(last, AbortSignal.abort())).rejects.toThrow();
  for (const id of [42, 43]) {
    const other = new SavedTranslation(
      dir,
      { ...ticket, grantId: "b" },
      "cs",
      32000,
    );
    const updated = { ...plan, trackId: "external:another" };
    await other.open(updated, ["provider", id]);
    expect(other.saved).toBeUndefined();
    expect(other.cached({ ...first, trackId: updated.trackId })?.cues).toEqual(
      id === 42 ? [cue] : undefined,
    );
    expect(other.cached(last)).toBeUndefined();
  }
});
