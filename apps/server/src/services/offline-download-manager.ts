import { DownloadStorage } from "./download-storage.js";
import { createHash, randomUUID } from "node:crypto";
import {
  access,
  mkdir,
  open,
  realpath,
  rename,
  rm,
  rmdir,
} from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import type { StreamerDatabase } from "@streamer-ai/database";
import {
  ConnectorIdSchema,
  type MediaCandidateRef,
  type TitleSource,
} from "@streamer-ai/contracts";
import type { DownloadProvider } from "../integrations/download-provider.js";
import { validatePlaybackSourceUrl } from "./playback-ticket-store.js";
import {
  LOCAL_MEDIA_EXTENSIONS,
  LocalMediaLibrary,
} from "./local-media-library.js";
import { PreferredSourceStore } from "./preferred-source-store.js";
import { directSourceId, directTitleId } from "./direct-search.js";

export interface OfflineDownload {
  id: string;
  profileId: string;
  titleId: string;
  sourceId: string;
  rootId: string;
  state: "downloading" | "complete" | "failed" | "cancelled";
  queued?: boolean;
  bytes: number;
  totalBytes: number | null;
  error: string | null;
  /** Fast Search downloads: the file name (they have no catalog title). */
  label?: string;
  direct?: boolean;
}

const MAX_BYTES = 30 * 1024 * 1024 * 1024;
/** Fast Search files are saved here, under their original names. */
export const DIRECT_FOLDER = "Fast Search";
const SAVED_KEY = "local-files.saved-downloads";
interface SavedDownload {
  job: OfflineDownload;
  target: string;
  candidateId: string;
  episode?: { seasonNumber: number; episodeNumber: number };
}
const savedKey = (
  job: Pick<OfflineDownload, "profileId" | "titleId" | "sourceId" | "rootId">,
) => JSON.stringify([job.profileId, job.titleId, job.sourceId, job.rootId]);
const safeName = (name: string) =>
  [...name]
    .map((character) =>
      character.charCodeAt(0) < 32 || /[\\/:*?"<>|]/.test(character)
        ? "_"
        : character,
    )
    .join("")
    .replace(/^\.+/, "")
    .slice(0, 180);

export class OfflineDownloadManager {
  private jobs = new Map<string, OfflineDownload>();
  private controllers = new Map<string, AbortController>();
  private jobProviders = new Map<string, string>();
  private running = new Map<string, Promise<void>>();
  private saved = new Map<string, SavedDownload>();
  private preferred: PreferredSourceStore;
  readonly storage: DownloadStorage;
  private active = new Set<OfflineDownload>();
  private savedBytes = 0;
  private queue: Array<() => void> = [];
  private reservedPaths = new Set<string>();
  private deleting = new Set<string>();
  private readonly providers = new Map<string, DownloadProvider>();
  private readonly legacyDirectId?: string;

  constructor(
    private readonly database: StreamerDatabase,
    private readonly local: LocalMediaLibrary,
    providers: readonly DownloadProvider[],
    private readonly fetchSource: typeof fetch = globalThis.fetch,
    private readonly isInstalled: (providerId: string) => boolean = () => true,
  ) {
    for (const provider of providers) {
      const id = ConnectorIdSchema.parse(provider.id);
      if (this.providers.has(id))
        throw new Error("Duplicate download provider.");
      this.providers.set(id, provider);
      if (provider.legacyDirect) {
        if (this.legacyDirectId)
          throw new Error("Ambiguous legacy download provider.");
        this.legacyDirectId = id;
      }
    }
    this.preferred = new PreferredSourceStore(database);
    this.storage = new DownloadStorage(database, local.getConfig().roots);
    for (const record of database.settings.get<SavedDownload[]>(SAVED_KEY) ??
      []) {
      if (
        record?.job?.state !== "complete" ||
        typeof record.target !== "string"
      )
        continue;
      this.saved.set(savedKey(record.job), record);
      const root = this.storage.getRoot(record.job.rootId);
      if (!root) continue;
      const source = record.job.direct
        ? undefined
        : database.titles
            .get(record.job.titleId)
            ?.sources?.find((s) => s.id === record.job.sourceId);
      if (
        !record.episode &&
        source &&
        source.seasonNumber !== null &&
        source.episodeNumber !== null
      )
        record.episode = {
          seasonNumber: source.seasonNumber,
          episodeNumber: source.episodeNumber,
        };
      record.candidateId = this.local.registerDownload(
        root,
        record.target,
        record.job.bytes,
        record.job.direct ? undefined : record.job.titleId,
        record.episode,
      );
    }
    this.savedBytes = this.usedBytes();
    if (this.local.hasDownloads())
      this.local.enrichLibrary(undefined, "downloaded");
  }

  supports(providerId: string): boolean {
    return this.providers.has(providerId) && this.isInstalled(providerId);
  }

  private provider(id = this.legacyDirectId): DownloadProvider {
    const provider = id && this.isInstalled(id) && this.providers.get(id);
    if (!provider)
      throw new Error("Choose a source that supports offline downloads.");
    return provider;
  }

  private persistSaved() {
    this.database.settings.set(SAVED_KEY, [...this.saved.values()]);
    this.savedBytes = this.usedBytes();
  }

  private usedBytes() {
    let used = 0;
    for (const { job } of this.saved.values()) used += job.bytes;
    return used;
  }

  async storageStatus() {
    const config = await this.storage.describe();
    const jobs = [...this.jobs.values()].filter(
      (job) => job.state === "downloading",
    );
    return {
      ...config,
      usedBytes: this.usedBytes(),
      roots: config.roots.map((root) => ({
        ...root,
        savedCount: [...this.saved.values()].filter(
          (record) => record.job.rootId === root.id,
        ).length,
        activeCount: jobs.filter((job) => job.rootId === root.id).length,
      })),
    };
  }

  removeDestination(id: string) {
    if (
      [...this.saved.values()].some((entry) => entry.job.rootId === id) ||
      [...this.jobs.values()].some(
        (job) => job.state === "downloading" && job.rootId === id,
      )
    )
      throw Error("This destination still has downloads.");
    this.storage.remove(id);
  }

  private checkQuota(job: OfflineDownload, bytes: number) {
    const limit = this.storage.limitBytes;
    if (limit === null) return;
    let used = this.savedBytes;
    for (const other of this.active) {
      if (other.state !== "downloading" || other.queued) continue;
      const prior = this.saved.get(savedKey(other))?.job.bytes ?? 0;
      used += Math.max(0, (other === job ? bytes : other.bytes) - prior);
    }
    if (used > limit) throw Error("Download storage limit reached.");
  }

  drain() {
    while (this.active.size < this.storage.maxConcurrent && this.queue.length)
      this.queue.shift()!();
  }

  private enqueue(
    job: OfflineDownload,
    providerId: string,
    transfer: (signal: AbortSignal) => Promise<void>,
  ) {
    const key = savedKey(job);
    if (
      !this.storage.getRoot(job.rootId) ||
      this.deleting.has(key) ||
      [...this.jobs.values()].some(
        (other) => other.state === "downloading" && savedKey(other) === key,
      )
    )
      throw Error("Destination unavailable or download already active.");
    const controller = new AbortController();
    this.jobs.set(job.id, job);
    this.controllers.set(job.id, controller);
    this.jobProviders.set(job.id, providerId);
    job.queued = true;
    const task = new Promise<void>((resolve) => {
      const start = () => {
        this.active.add(job);
        job.queued = false;
        controller.signal.removeEventListener("abort", cancel);
        void transfer(controller.signal)
          .catch((error: unknown) => {
            job.state = controller.signal.aborted ? "cancelled" : "failed";
            job.error = controller.signal.aborted
              ? null
              : error instanceof Error
                ? error.message
                : "Download failed.";
          })
          .finally(() => {
            this.active.delete(job);
            resolve();
            this.drain();
          });
      };
      const cancel = () => {
        this.queue.splice(this.queue.indexOf(start), 1);
        job.state = "cancelled";
        job.queued = false;
        resolve();
      };
      controller.signal.addEventListener("abort", cancel, { once: true });
      this.queue.push(start);
      this.drain();
    }).finally(() => {
      this.controllers.delete(job.id);
      this.jobProviders.delete(job.id);
      this.running.delete(job.id);
    });
    this.running.set(job.id, task);
    return { ...job };
  }

  // The saved record links a provider source to one specific indexed file.
  // Other profiles can play that file, but only its owner can remove it.
  sourceLinks(
    profileId: string,
    titleId: string,
    sources: readonly TitleSource[],
  ) {
    const localIds = new Map(
      sources
        .filter(
          (source) =>
            source.providerId === "downloaded" ||
            source.providerId === "local-files",
        )
        .map((source) => [source.candidateId, source.id]),
    );
    if (!localIds.size) return [];
    const links = [];
    for (const { job, candidateId } of this.saved.values()) {
      if (job.direct || job.titleId !== titleId) continue;
      const localSourceId = localIds.get(candidateId);
      if (localSourceId)
        links.push({
          localSourceId,
          originSourceId: job.sourceId,
          ...(job.profileId === profileId ? { downloadId: job.id } : {}),
        });
    }
    return links;
  }

  list(profileId: string): OfflineDownload[] {
    const savedIds = new Set(
      [...this.saved.values()].map((item) => item.job.id),
    );
    const entries = [
      ...[...this.saved.values()].map((item) => item.job),
      ...[...this.jobs.values()].filter(
        (job) => job.state !== "complete" || savedIds.has(job.id),
      ),
    ];
    return [...new Map(entries.map((job) => [job.id, job])).values()]
      .filter((job) => job.profileId === profileId)
      .map((job) => ({ ...job }));
  }

  start(input: {
    profileId: string;
    titleId: string;
    sourceId: string;
    rootId: string;
    replaceExisting?: boolean;
  }): OfflineDownload {
    if (!this.database.profiles.get(input.profileId))
      throw new Error("Profile not found.");
    const title = this.database.titles.get(input.titleId);
    const source = title?.sources?.find((item) => item.id === input.sourceId);
    if (!source || !this.supports(source.providerId))
      throw new Error("Choose a source that supports offline downloads.");
    if (!this.storage.getRoot(input.rootId))
      throw new Error("Choose a connected destination folder.");
    const existing = this.saved.get(savedKey(input));
    if (existing && !input.replaceExisting)
      throw new Error(
        "This source is already saved offline. Confirm replacement to download it again.",
      );
    if (
      [...this.jobs.values()].some(
        (job) =>
          job.state === "downloading" && savedKey(job) === savedKey(input),
      )
    )
      throw new Error("This source is already downloading.");
    const ext = extname(source.releaseName).slice(1).toLowerCase();
    if (
      !LOCAL_MEDIA_EXTENSIONS.includes(
        ext as (typeof LOCAL_MEDIA_EXTENSIONS)[number],
      )
    )
      throw new Error("This source has an unsupported video format.");
    const id = randomUUID();
    const job: OfflineDownload = {
      id,
      profileId: input.profileId,
      titleId: input.titleId,
      sourceId: input.sourceId,
      rootId: input.rootId,
      state: "downloading",
      bytes: 0,
      totalBytes: source.sizeBytes,
      error: null,
    };
    return this.enqueue(job, source.providerId, (signal) =>
      this.transfer(
        job,
        { providerId: source.providerId, candidateId: source.candidateId },
        source.releaseName,
        source.seasonNumber !== null && source.episodeNumber !== null
          ? {
              seasonNumber: source.seasonNumber,
              episodeNumber: source.episodeNumber,
            }
          : undefined,
        signal,
        existing,
      ),
    );
  }

  /** Saves a provider file into the root's "Fast Search" folder. */
  async startDirect(input: {
    profileId: string;
    providerId?: string;
    candidateId: string;
    rootId: string;
    replaceExisting?: boolean;
  }): Promise<OfflineDownload> {
    if (!this.database.profiles.get(input.profileId))
      throw new Error("Profile not found.");
    if (!this.storage.getRoot(input.rootId))
      throw new Error("Choose a connected destination folder.");
    const provider = this.provider(input.providerId);
    const ref = { providerId: provider.id, candidateId: input.candidateId };
    const key = {
      profileId: input.profileId,
      titleId: directTitleId(ref),
      sourceId: directSourceId(ref),
      rootId: input.rootId,
    };
    const existing = this.saved.get(savedKey(key));
    if (existing && !input.replaceExisting)
      throw new Error(
        "This file is already saved offline. Confirm replacement to download it again.",
      );
    if (
      [...this.jobs.values()].some(
        (job) => job.state === "downloading" && savedKey(job) === savedKey(key),
      )
    )
      throw new Error("This file is already downloading.");
    let file;
    try {
      file = await provider.inspect(input.profileId, input.candidateId);
    } catch {
      throw new Error("The source could not verify this file.");
    }
    if (!file)
      throw new Error("This source does not allow downloading this file.");
    const ext = extname(file.name).slice(1).toLowerCase();
    if (
      !LOCAL_MEDIA_EXTENSIONS.includes(
        ext as (typeof LOCAL_MEDIA_EXTENSIONS)[number],
      )
    )
      throw new Error("This file has an unsupported video format.");
    const id = randomUUID();
    const job: OfflineDownload = {
      id,
      ...key,
      state: "downloading",
      bytes: 0,
      totalBytes: file.sizeBytes,
      error: null,
      label: file.name,
      direct: true,
    };
    if (this.saved.get(savedKey(key)) !== existing)
      throw Error("This download has changed.");
    if (!this.supports(provider.id))
      throw new Error("Source is no longer installed.");
    return this.enqueue(job, provider.id, (signal) =>
      this.transferDirect(job, ref, file.name, signal, existing),
    );
  }

  cancelProvider(providerId: string) {
    for (const [id, provider] of this.jobProviders)
      if (provider === providerId) this.controllers.get(id)?.abort();
  }

  cancel(id: string, profileId: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.profileId !== profileId || job.state !== "downloading")
      return false;
    this.controllers.get(id)?.abort();
    return true;
  }

  async removeSaved(id: string, profileId: string): Promise<boolean> {
    const entry = [...this.saved.entries()].find(
      ([, record]) =>
        record.job.id === id && record.job.profileId === profileId,
    );
    if (!entry) return false;
    const [key, record] = entry;
    if (this.deleting.has(key)) return false;
    this.deleting.add(key);
    try {
      return await this.removeRecord(key, record, profileId);
    } finally {
      this.deleting.delete(key);
    }
  }
  private async removeRecord(
    key: string,
    record: SavedDownload,
    profileId: string,
  ) {
    if (
      [...this.jobs.values()].some(
        (job) => job.state === "downloading" && savedKey(job) === key,
      )
    )
      throw new Error("Wait for the replacement download to finish first.");
    if (record.job.direct) return this.removeDirect(key, record);

    const root = this.storage.getRoot(record.job.rootId);
    if (!root || (await realpath(root.path)) !== root.path)
      throw new Error("The saved file's destination folder is unavailable.");
    const managedFolder = dirname(dirname(record.target));
    if (
      ![".streamerai-downloads", "Movies", "TV Shows"].some(
        (name) => managedFolder === join(root.path, name),
      )
    )
      throw Error("Invalid managed folder.");
    if ((await realpath(managedFolder)) !== managedFolder)
      throw new Error("The managed download folder has changed.");
    const targetFolder = dirname(record.target);
    const folderPart = relative(managedFolder, targetFolder);
    if (
      !folderPart ||
      folderPart === ".." ||
      folderPart.startsWith(`..${sep}`) ||
      isAbsolute(folderPart) ||
      dirname(targetFolder) !== managedFolder
    )
      throw new Error("The saved file is outside the managed download folder.");
    try {
      if ((await realpath(targetFolder)) !== targetFolder)
        throw new Error("The saved file's folder has changed.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const indexed = this.local.getFile(record.candidateId);
    if (
      indexed &&
      (indexed.path !== record.target || indexed.rootId !== record.job.rootId)
    )
      throw new Error("The saved file no longer matches its library entry.");
    try {
      if ((await realpath(record.target)) !== record.target)
        throw new Error("The saved file has been moved outside its folder.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    await rm(record.target, { force: true });
    try {
      await rmdir(targetFolder);
    } catch {
      // Keep the managed folder when it still contains other files.
    }
    this.local.unregisterDownload(record.target);
    this.saved.delete(key);
    for (const job of this.jobs.values())
      if (savedKey(job) === key) this.jobs.delete(job.id);
    this.persistSaved();

    const remoteSource = this.database.titles
      .get(record.job.titleId)
      ?.sources?.find((source) => source.id === record.job.sourceId);
    if (remoteSource) {
      const episode =
        remoteSource.seasonNumber !== null &&
        remoteSource.episodeNumber !== null
          ? {
              seasonNumber: remoteSource.seasonNumber,
              episodeNumber: remoteSource.episodeNumber,
            }
          : undefined;
      this.preferred.set(
        profileId,
        record.job.titleId,
        remoteSource.id,
        episode,
      );
    }
    return true;
  }

  async close(): Promise<void> {
    for (const controller of this.controllers.values()) controller.abort();
    await Promise.all(this.running.values());
  }

  /** Streams a provider file into a new temporary file, with size limits. */
  private async download(
    job: OfflineDownload,
    ref: MediaCandidateRef,
    temporary: string,
    signal: AbortSignal,
  ): Promise<string> {
    this.checkQuota(job, job.totalBytes ?? 0);
    let url: string;
    try {
      url = validatePlaybackSourceUrl(
        await this.provider(ref.providerId).createLink(
          job.profileId,
          ref.candidateId,
          signal,
        ),
      );
    } catch {
      throw new Error("The source could not provide a download link.");
    }
    signal.throwIfAborted();
    const response = await this.fetchSource(url, {
      method: "GET",
      redirect: "error",
      signal,
    });
    if (!response.ok || !response.body)
      throw new Error(
        "The streaming source did not provide a downloadable file.",
      );
    const stated = Number(response.headers.get("content-length"));
    if (Number.isFinite(stated) && stated > MAX_BYTES)
      throw new Error("File exceeds the 30 GB offline limit.");
    job.totalBytes =
      Number.isFinite(stated) && stated > 0 ? stated : job.totalBytes;
    this.checkQuota(job, job.totalBytes ?? 0);
    const hash = createHash("sha256");
    const output = await open(temporary, "wx");
    try {
      for await (const chunk of response.body) {
        signal.throwIfAborted();
        const buffer = Buffer.from(chunk);
        this.checkQuota(job, job.bytes + buffer.length);
        job.bytes += buffer.length;
        if (job.bytes > MAX_BYTES)
          throw new Error("File exceeds the 30 GB offline limit.");
        await output.writeFile(buffer);
        hash.update(buffer);
      }
      await output.sync();
      signal.throwIfAborted();
      if (job.bytes === 0) throw new Error("Downloaded file is empty.");
      if (Number.isFinite(stated) && stated > 0 && job.bytes !== stated)
        throw new Error("The download ended before the file was complete.");
    } catch (error) {
      await output.close();
      await rm(temporary, { force: true });
      throw error;
    }
    await output.close();
    return hash.digest("hex");
  }

  private async prepareFolder(rootId: string, name: string): Promise<string> {
    const root = this.storage.getRoot(rootId);
    if (!root || (await realpath(root.path)) !== root.path)
      throw new Error("Destination folder is unavailable.");
    const folder = join(root.path, name);
    await mkdir(folder, { recursive: true });
    if ((await realpath(folder)) !== folder)
      throw new Error("Destination folder changed while preparing download.");
    return folder;
  }

  private async transferDirect(
    job: OfflineDownload,
    ref: MediaCandidateRef,
    filename: string,
    signal: AbortSignal,
    existing?: SavedDownload,
  ): Promise<void> {
    const folder = await this.prepareFolder(job.rootId, DIRECT_FOLDER);
    const name = safeName(filename);
    if (!name) throw new Error("Source filename is invalid.");
    let target = existing?.target;
    if (target && dirname(target) !== folder)
      throw new Error("The saved file is no longer in the Fast Search folder.");
    if (!target) {
      // Keep files that are already there: "name (2).mkv", "name (3).mkv", …
      const extension = extname(name);
      const base = name.slice(0, name.length - extension.length);
      for (let copy = 1; ; copy++) {
        const candidate = join(
          folder,
          copy === 1 ? name : `${base} (${copy})${extension}`,
        );
        try {
          if (!this.reservedPaths.has(candidate)) await access(candidate);
        } catch (reason) {
          if ((reason as NodeJS.ErrnoException).code !== "ENOENT") throw reason;
          if (this.reservedPaths.has(candidate)) continue;
          target = candidate;
          break;
        }
        if (copy > 99) throw new Error("Too many files with the same name.");
      }
    }
    this.reservedPaths.add(target);
    try {
      await this.saveTransfer(job, ref, target, signal);
    } finally {
      this.reservedPaths.delete(target);
    }
  }

  private async removeDirect(
    key: string,
    record: SavedDownload,
  ): Promise<boolean> {
    const folder = await this.prepareFolder(record.job.rootId, DIRECT_FOLDER);
    if (dirname(record.target) !== folder)
      throw new Error("The saved file is outside the Fast Search folder.");
    try {
      if ((await realpath(record.target)) !== record.target)
        throw new Error("The saved file has been moved outside its folder.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await rm(record.target, { force: true });
    this.saved.delete(key);
    for (const job of this.jobs.values())
      if (savedKey(job) === key) this.jobs.delete(job.id);
    this.persistSaved();
    this.local.unregisterDownload(record.target);
    return true;
  }

  private async transfer(
    job: OfflineDownload,
    ref: MediaCandidateRef,
    filename: string,
    selectedEpisode:
      { seasonNumber: number; episodeNumber: number } | undefined,
    signal: AbortSignal,
    existing?: SavedDownload,
  ): Promise<void> {
    const folder = await this.prepareFolder(
      job.rootId,
      selectedEpisode ? "TV Shows" : "Movies",
    );
    const name = safeName(filename);
    if (!name) throw new Error("Source filename is invalid.");
    if (existing) {
      const resolved = await this.local.resolveFile(
        existing.candidateId,
        "downloaded",
      );
      const parent = dirname(dirname(existing.target));
      if (
        resolved.path !== existing.target ||
        resolved.rootId !== job.rootId ||
        (parent !== folder &&
          parent !==
            join(
              this.storage.getRoot(job.rootId)!.path,
              ".streamerai-downloads",
            ))
      )
        throw Error(
          "The saved offline file is no longer in its managed folder.",
        );
    }
    const jobFolder = existing
      ? dirname(existing.target)
      : join(folder, job.id);
    if (!existing) await mkdir(jobFolder);
    const target = existing?.target ?? join(jobFolder, name);
    try {
      await this.saveTransfer(job, ref, target, signal, selectedEpisode);
    } catch (error) {
      if (!existing) await rmdir(jobFolder).catch(() => undefined);
      throw error;
    }
  }

  private async saveTransfer(
    job: OfflineDownload,
    ref: MediaCandidateRef,
    target: string,
    signal: AbortSignal,
    episode?: { seasonNumber: number; episodeNumber: number },
  ) {
    const root = this.storage.getRoot(job.rootId)!;
    const temporary = join(
      await this.prepareFolder(job.rootId, ".temporary"),
      job.id + ".part",
    );
    let contentHash: string;
    try {
      contentHash = await this.download(job, ref, temporary, signal);
      await this.local.checkDownloadCopies(job.bytes, signal);
      if ((await realpath(dirname(target))) !== dirname(target))
        throw Error("Destination changed during download.");
      signal.throwIfAborted();
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
    const indexedId = this.local.registerDownload(
      root,
      target,
      job.bytes,
      job.direct ? undefined : job.titleId,
      episode,
      contentHash,
    );
    const record = {
      job: { ...job, state: "complete" as const },
      target,
      candidateId: indexedId,
      episode,
    };
    this.saved.set(savedKey(job), record);
    this.persistSaved();
    job.state = "complete";
    this.local.enrichLibrary(
      undefined,
      "downloaded",
      job.direct ? undefined : job.titleId,
    );
    if (!job.direct) {
      const source = this.database.titles
        .get(job.titleId)
        ?.sources?.find(
          (item) =>
            item.providerId === "downloaded" && item.candidateId === indexedId,
        );
      if (source)
        this.preferred.set(job.profileId, job.titleId, source.id, episode);
    }
  }
}
