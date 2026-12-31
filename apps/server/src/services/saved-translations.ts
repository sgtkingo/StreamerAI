import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  MediaLanguageSchema,
  SubtitleCueSchema,
  type MediaLanguage,
  type PlaybackMediaInfo,
  type SubtitleCue,
  type SubtitleWindow,
} from "@streamer-ai/contracts";
import { normalizeSubtitleCues, parseSrt } from "./subtitle-service.js";
import type { PlaybackTicketRecord } from "./playback-ticket-store.js";

type Plan = NonNullable<PlaybackMediaInfo["subtitleTranslation"]>;
const step = 30_000;
const maxBytes = 16 * 1024 * 1024;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

async function read(path: string) {
  if ((await stat(path)).size > maxBytes) throw Error("Oversized translation");
  return readFile(path, "utf8");
}

async function replace(path: string, data: string, signal: AbortSignal) {
  if (Buffer.byteLength(data) > maxBytes) throw Error("Oversized translation");
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, data, { mode: 0o600, flag: "wx", signal });
    signal.throwIfAborted();
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

function timestamp(ms: number) {
  const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return (
    pad(ms / 3600000) +
    ":" +
    pad((ms / 60000) % 60) +
    ":" +
    pad((ms / 1000) % 60) +
    "," +
    String(ms % 1000).padStart(3, "0")
  );
}

function toSrt(cues: SubtitleCue[]) {
  return cues
    .map((cue, i) => {
      const text = cue.text
        .replace(/\r\n?/g, "\n")
        .replace(/\n\s*\n/g, "\n")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
      return (
        i +
        1 +
        "\n" +
        timestamp(cue.startMs) +
        " --> " +
        timestamp(cue.endMs) +
        "\n" +
        text +
        "\n"
      );
    })
    .join("\n");
}

// A completed SRT belongs to a profile, edition and target language. Only an
// unfinished translation depends on the original subtitle provider and track.
export class SavedTranslation {
  private readonly path: string;
  private windows = new Map<number, SubtitleCue[]>();
  private writing = Promise.resolve();
  private source?: string;
  private plan?: Plan;
  saved?: { from: MediaLanguage; cues: SubtitleCue[] };

  constructor(
    private readonly directory: string,
    ticket: PlaybackTicketRecord,
    readonly target: MediaLanguage,
    private readonly durationMs: number,
    readonly transcriptId?: string,
  ) {
    this.path = join(
      directory,
      hash(
        JSON.stringify([
          ticket.profileId,
          ticket.providerId,
          ticket.titleId,
          ticket.variantId,
          ticket.sourceFilename,
          ticket.sourceSizeBytes,
          ticket.seasonNumber,
          ticket.episodeNumber,
          durationMs,
          target,
          ...(transcriptId ? [transcriptId] : []),
        ]),
      ),
    );
  }

  async open(plan?: Plan, sourceId?: unknown) {
    this.plan = plan;
    if (plan)
      this.source = hash(JSON.stringify([plan.from, sourceId, plan.agent]));
    try {
      const state = JSON.parse(await read(this.path + ".json"));
      if (state.digest) {
        const from = MediaLanguageSchema.parse(state.from);
        const srt = await read(this.path + ".srt");
        if (hash(srt) !== state.digest) return;
        const cues = parseSrt(srt);
        if (cues.length) this.saved = { from, cues };
      } else if (
        plan &&
        state.source === this.source &&
        Array.isArray(state.windows)
      ) {
        const windows = new Map<number, SubtitleCue[]>();
        for (const [start, cues] of state.windows) {
          if (
            !Number.isInteger(start) ||
            start < 0 ||
            start % step ||
            start >= this.durationMs
          )
            return;
          windows.set(start, SubtitleCueSchema.array().max(96).parse(cues));
        }
        this.windows = windows;
      }
    } catch {
      // No checkpoint yet, or a damaged file. Never offer an incomplete SRT.
    }
  }

  completedStarts() {
    return [...this.windows.keys()];
  }

  accepts(plan: Plan) {
    return (
      this.plan?.trackId === plan.trackId &&
      this.plan.agent === plan.agent &&
      this.plan.from === plan.from
    );
  }

  matches(window: SubtitleWindow, target: string, agent?: string) {
    return (
      target === this.target &&
      this.plan?.trackId === window.trackId &&
      this.plan.agent === agent &&
      window.startMs % step === 0 &&
      window.startMs < this.durationMs &&
      window.endMs === Math.min(window.startMs + step, this.durationMs)
    );
  }

  cached(window: SubtitleWindow) {
    const cues = this.windows.get(window.startMs);
    if (cues) return { ...window, cues };
    if (this.saved)
      return {
        ...window,
        cues: this.saved.cues.filter(
          (c) => c.endMs > window.startMs && c.startMs < window.endMs,
        ),
      };
  }

  // A seek and a prefetch can finish simultaneously. Serialize publication so
  // a late checkpoint can never replace the completed file's metadata.
  record(window: SubtitleWindow, signal: AbortSignal) {
    const write = this.writing.then(async () => {
      signal.throwIfAborted();
      if (!this.matches(window, this.target, this.plan?.agent))
        throw Error("Invalid translation window");
      if (this.saved || !this.plan) return;
      const windows = new Map(this.windows);
      windows.set(window.startMs, window.cues);
      if (windows.size < Math.ceil(this.durationMs / step)) {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        await replace(
          this.path + ".json",
          JSON.stringify({ source: this.source, windows: [...windows] }),
          signal,
        );
        this.windows = windows;
        return;
      }
      // A cue spanning two windows belongs to the one containing its start.
      const cues = normalizeSubtitleCues(
        [...windows].flatMap(([start, items]) =>
          items.filter((c) => c.startMs >= start && c.startMs < start + step),
        ),
      );
      await this.publish(cues, signal);
    });
    this.writing = write.catch(() => {});
    return write;
  }

  async publish(cues: SubtitleCue[], signal: AbortSignal) {
    if (!this.plan || !cues.length) throw Error("Empty translation");
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const srt = toSrt(cues);
    const from = this.plan.from;
    await replace(this.path + ".srt", srt, signal);
    await replace(
      this.path + ".json",
      JSON.stringify({ from, digest: hash(srt) }),
      signal,
    );
    this.saved = { from, cues: parseSrt(srt) };
    this.windows.clear();
  }
}
