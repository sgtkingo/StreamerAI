import { createHash } from "node:crypto";
import { lstat, open, opendir, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { StreamerDatabase } from "@streamer-ai/database";
import {
  SubtitleLookupSettingsSchema,
  type ExternalSubtitleTrack,
} from "@streamer-ai/contracts";
import { MAX_EXTERNAL_SUBTITLE_BYTES } from "../integrations/media-playback.js";
import type { LocalMediaLibrary } from "./local-media-library.js";
import type { PlaybackTicketRecord } from "./playback-ticket-store.js";
import {
  decodeSubtitle,
  matchExternalSubtitleFilename,
  subtitleExtension,
} from "./subtitle-files.js";

const key = "server.subtitle-lookup";
export function subtitleLookupSettings(db: StreamerDatabase) {
  // Retain the legacy field for older clients. Local lookup belongs to the built-in service.
  return {
    ...SubtitleLookupSettingsSchema.parse(db.settings.get(key) ?? {}),
    local: true,
  };
}

// Seed the managed library once, including upgrades with only the global
// lookup preference saved. Later edits to either source remain independent.
export async function ensureDefaultSubtitleFolder(
  db: StreamerDatabase,
  library: LocalMediaLibrary,
  libraryPath: string,
) {
  const initialized = "server.subtitle-lookup.default-folder-initialized";
  if (db.settings.get(initialized)) return;
  const settings = subtitleLookupSettings(db);
  if (!settings.folders.length) {
    const path = await realpath(libraryPath).catch(() => undefined);
    if (path && library.getConfig().roots.some((root) => root.path === path))
      db.settings.set(key, { ...settings, folders: [path] });
  }
  db.settings.set(initialized, true);
}

export function registerSubtitleLookup(
  app: FastifyInstance,
  db: StreamerDatabase,
  owner: (request: FastifyRequest) => boolean,
) {
  const url = "/api/v1/admin/subtitle-lookup";
  app.get(url, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!owner(request)) return reply.code(403).send();
    return subtitleLookupSettings(db);
  });
  app.put(url, async (request, reply) => {
    if (!owner(request)) return reply.code(403).send();
    const settings = SubtitleLookupSettingsSchema.safeParse(request.body);
    if (!settings.success) return reply.code(400).send();
    const current = subtitleLookupSettings(db);
    const folders = new Set<string>();
    for (const folder of settings.data.folders) {
      try {
        if (
          !isAbsolute(folder) ||
          (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(folder))
        )
          throw Error();
        // An offline drive must not prevent switching lookup off or removing other folders.
        if (
          !current.folders.includes(folder) &&
          ((await realpath(folder)) !== resolve(folder) ||
            !(await stat(folder)).isDirectory())
        )
          throw Error();
        folders.add(resolve(folder));
      } catch {
        return reply.code(400).send({
          error: {
            code: "FOLDER_BROWSE_FAILED",
            message:
              "Cannot read that folder. Check the server's permissions or enter another path.",
          },
        });
      }
    }
    const value = { ...settings.data, local: true, folders: [...folders] };
    db.settings.set(key, value);
    return value;
  });
}

export type LocalSubtitle = {
  kind: "local";
  available: () => Promise<boolean>;
  track: ExternalSubtitleTrack;
  load: (
    signal?: AbortSignal,
  ) => Promise<{ filename: string; content: string }>;
};

// Only a server-issued local media ID can supply an adjacent directory. For
// remote streams the filename is a match hint and never part of a path.
export async function localSubtitles(
  db: StreamerDatabase,
  library: LocalMediaLibrary,
  ticket: PlaybackTicketRecord,
  signal?: AbortSignal,
) {
  const filename = ticket.sourceFilename;
  const settings = subtitleLookupSettings(db);
  const matches: LocalSubtitle[] = [];
  if (!settings.local || !filename || /[\\/:?#]/.test(filename)) return matches;
  const adjacent = async () => {
    if (
      ticket.providerId !== "local-files" &&
      ticket.providerId !== "downloaded"
    )
      return;
    const file = await library
      .resolveFile(ticket.variantId, ticket.providerId)
      .catch(() => null);
    if (file?.name === filename) return dirname(file.path);
  };
  const sibling = await adjacent();
  const folders = new Set([...(sibling ? [sibling] : []), ...settings.folders]);
  for (const folder of folders) {
    try {
      if ((await realpath(folder)) !== folder) continue;
      const dir = await opendir(folder);
      for await (const entry of dir) {
        signal?.throwIfAborted();
        if (!entry.isFile() || entry.isSymbolicLink()) continue;
        const name = entry.name;
        const extension = subtitleExtension(name);
        if (!extension) continue;
        const match = matchExternalSubtitleFilename(filename, name);
        if (!match || match.matchType === "fuzzy") continue;
        const path = join(folder, name);
        const info = await lstat(path).catch(() => null);
        if (
          !info?.isFile() ||
          info.size === 0 ||
          info.size > MAX_EXTERNAL_SUBTITLE_BYTES
        )
          continue;
        const fileId =
          "local_" +
          createHash("sha256")
            .update(JSON.stringify([ticket.grantId, path]))
            .digest("base64url");
        const available = async () => {
          const active = subtitleLookupSettings(db);
          return (
            active.local &&
            (active.folders.includes(folder) || folder === (await adjacent()))
          );
        };
        matches.push({
          available,
          kind: "local",
          track: { fileId, filename: name, extension, ...match },
          async load(abort) {
            if (!(await available()) || (await realpath(path)) !== path)
              throw Error("Subtitle source unavailable.");
            const handle = await open(path, "r");
            try {
              const current = await handle.stat();
              if (
                !current.isFile() ||
                current.ino !== info.ino ||
                current.dev !== info.dev ||
                current.size !== info.size
              )
                throw Error("Subtitle file changed.");
              const bytes = Buffer.alloc(current.size);
              let offset = 0;
              while (offset < bytes.length) {
                abort?.throwIfAborted();
                const { bytesRead } = await handle.read(
                  bytes,
                  offset,
                  bytes.length - offset,
                );
                if (!bytesRead) throw Error("Incomplete subtitle file.");
                offset += bytesRead;
              }
              return {
                filename: name,
                content: decodeSubtitle(bytes, "local-subtitles"),
              };
            } finally {
              await handle.close();
            }
          },
        });
        if (matches.length >= 100) return matches;
      }
    } catch {
      signal?.throwIfAborted();
      // One unavailable folder should not prevent other sources from working.
    }
  }
  return matches;
}
