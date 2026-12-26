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
  TranscriptionEventSchema,
  type PlaybackAudioTrack,
  type TranscriptionEvent,
} from "@streamer-ai/contracts";
import type { PlaybackTicketRecord } from "./playback-ticket-store.js";

type Progress = Extract<TranscriptionEvent, { type: "progress" }>;
const maxBytes = 16 * 1024 * 1024;

export class SavedTranscriptions {
  constructor(private readonly directory: string) {}

  private path(ticket: PlaybackTicketRecord, audio: PlaybackAudioTrack) {
    // Grants and signed source URLs expire. Never put provider paths or credentials in filenames.
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          ticket.providerId,
          ticket.variantId,
          ticket.sourceFilename,
          ticket.sourceSizeBytes,
          ticket.seasonNumber,
          ticket.episodeNumber,
          audio.streamIndex,
          audio.codec,
          audio.language,
        ]),
      )
      .digest("hex");
    return join(this.directory, key + ".json");
  }

  async available(ticket: PlaybackTicketRecord, tracks: PlaybackAudioTrack[]) {
    const indices = await Promise.all(
      tracks.map(async (audio) => {
        const file = await stat(this.path(ticket, audio)).catch(() => null);
        return file?.isFile() && file.size > 0 && file.size <= maxBytes
          ? audio.streamIndex
          : null;
      }),
    );
    return indices.filter((index) => index !== null);
  }

  async read(ticket: PlaybackTicketRecord, audio: PlaybackAudioTrack) {
    const path = this.path(ticket, audio);
    if ((await stat(path)).size > maxBytes)
      throw Error("Oversized transcription");
    const data: unknown = JSON.parse(await readFile(path, "utf8"));
    if (!Array.isArray(data)) throw Error("Invalid transcription");
    let through = 0,
      count = 0;
    const events: Progress[] = [];
    for (const item of data) {
      const event = TranscriptionEventSchema.parse(item);
      if (event.type !== "progress" || event.through <= through)
        throw Error("Invalid transcription");
      through = event.through;
      count += event.cues.length;
      if (count > 100_000) throw Error("Oversized transcription");
      events.push(event);
    }
    if (!count) throw Error("Empty transcription");
    return events;
  }

  async save(
    ticket: PlaybackTicketRecord,
    audio: PlaybackAudioTrack,
    events: Progress[],
    signal: AbortSignal,
  ) {
    const path = this.path(ticket, audio);
    const temp = path + "." + randomUUID() + ".tmp";
    const content = JSON.stringify(events);
    if (Buffer.byteLength(content) > maxBytes)
      throw Error("Oversized transcription");
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      await writeFile(temp, content, { flag: "wx", mode: 0o600, signal });
      signal.throwIfAborted();
      await rename(temp, path);
    } finally {
      await unlink(temp).catch(() => undefined);
    }
  }
}
