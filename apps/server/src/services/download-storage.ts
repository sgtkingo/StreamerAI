import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, realpath, stat, statfs } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { StreamerDatabase } from "@streamer-ai/database";
import type { LocalRoot } from "./local-media-library.js";

interface StorageConfig {
  roots: LocalRoot[];
  maxConcurrent: number;
  limitBytes: number | null;
}

const key = "downloads.storage.v1";

// The first entry is the default. Copy the old IDs only once so disconnecting
// a scanned folder cannot invalidate saved downloads or add a new destination.
export class DownloadStorage {
  private config: StorageConfig;
  private firstRun: boolean;

  constructor(
    private readonly db: StreamerDatabase,
    legacy: LocalRoot[],
  ) {
    const saved = db.settings.get<StorageConfig>(key);
    this.firstRun = !saved && !legacy.length;
    this.config = saved ?? {
      roots: [...legacy],
      maxConcurrent: 2,
      limitBytes: null,
    };
    if (!saved && legacy.length) this.save(this.config);
  }

  private save(config: StorageConfig) {
    this.db.settings.set(key, config);
    this.config = config;
    this.firstRun = false;
  }

  async initialize(defaultPath?: string) {
    if (!this.firstRun) return;
    if (defaultPath) {
      await mkdir(defaultPath, { recursive: true });
      await this.add(defaultPath);
    } else this.save(this.config);
  }

  get roots() {
    return this.config.roots;
  }
  get maxConcurrent() {
    return this.config.maxConcurrent;
  }
  get limitBytes() {
    return this.config.limitBytes;
  }
  getRoot(id: string) {
    return this.roots.find((root) => root.id === id);
  }

  async add(input: string) {
    if (!isAbsolute(input.trim()))
      throw Error("Choose an absolute server path.");
    const path = await realpath(input.trim());
    if (!(await stat(path)).isDirectory()) throw Error("Choose a directory.");
    await access(path, constants.W_OK);
    if (this.roots.some((root) => root.path === path))
      throw Error("This destination is already connected.");
    this.save({
      ...this.config,
      roots: [...this.roots, { id: randomUUID(), path }],
    });
  }

  configure(options: {
    defaultId?: string;
    maxConcurrent: number;
    limitBytes: number | null;
  }) {
    const { defaultId, maxConcurrent, limitBytes } = options;
    const root = defaultId && this.getRoot(defaultId);
    if (defaultId && !root) throw Error("Destination not found.");
    this.save({
      maxConcurrent,
      limitBytes,
      roots: root
        ? [root, ...this.roots.filter((item) => item.id !== root.id)]
        : this.roots,
    });
  }

  remove(id: string) {
    this.save({
      ...this.config,
      roots: this.roots.filter((root) => root.id !== id),
    });
  }

  async describe() {
    const roots = await Promise.all(
      this.roots.map(async (root) => {
        try {
          if (
            (await realpath(root.path)) !== root.path ||
            !(await stat(root.path)).isDirectory()
          )
            throw Error();
          const disk = await statfs(root.path);
          const writable = await access(root.path, constants.W_OK).then(
            () => true,
            () => false,
          );
          return {
            ...root,
            writable,
            freeBytes: disk.bavail * disk.bsize,
            totalBytes: disk.blocks * disk.bsize,
          };
        } catch {
          return {
            ...root,
            writable: false,
            freeBytes: null,
            totalBytes: null,
          };
        }
      }),
    );
    return { ...this.config, roots };
  }
}
