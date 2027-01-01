import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";

// CI runners report tmpdir() as an 8.3 short path (C:\\Users\\RUNNER~1); the
// library resolves folders to their long form, so compare against that.
const tempRoot = realpathSync.native(tmpdir());
import { join, resolve } from "node:path";
import { openStreamerDatabase } from "@streamer-ai/database";
import {
  ensureDefaultSubtitleFolder,
  localSubtitles,
  subtitleLookupSettings,
} from "../src/services/local-subtitles.js";
import { LocalMediaLibrary } from "../src/services/local-media-library.js";
import { LocalMediaProvider } from "../src/integrations/local-media-provider.js";
import {
  InMemoryPlaybackTicketStore,
  validatePlaybackSourceUrl,
} from "../src/services/playback-ticket-store.js";
import { createApp } from "../src/app.js";
import { OfflineDownloadManager } from "../src/services/offline-download-manager.js";
import type { WebshareClient } from "../src/media-drivers/webshare-client.js";
import { WebshareDownloadProvider } from "../src/media-drivers/webshare-download-provider.js";
import type { AgentProvider, MetadataProvider } from "@streamer-ai/contracts";
import { LiveContentCoordinator } from "../src/services/live-content-coordinator.js";
import { StreamerCore } from "../src/services/streamer-core.js";
import { NonPersistentMemoryIntegrationStateStore } from "../src/stores/integration-state-store.js";
import { PreferredSourceStore } from "../src/services/preferred-source-store.js";
import { readRuntimeConfig } from "../src/runtime-config.js";

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(
    temporary
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe("local folder connector", () => {
  it.each(["local-files", "downloaded"])(
    "matches adjacent subtitles only for a valid %s video and revokes them with the source",
    async (providerId) => {
      const folder = await mkdtemp(join(tempRoot, "streamer-subs-"));
      temporary.push(folder);
      const db = openStreamerDatabase({ filename: ":memory:" });
      const library = new LocalMediaLibrary(db);
      const filename = "Film.2020.mkv";
      const video = join(folder, filename);
      try {
        await writeFile(video, "video");
        await writeFile(
          join(folder, "Film.2020.cs.srt"),
          "1\n00:00:02,000 --> 00:00:04,000\nSousední titulky\n",
        );
        const root = await library.addRoot(folder);
        await library.waitForScan();
        const variantId =
          providerId === "downloaded"
            ? library.registerDownload(root, video, 5)
            : library.allFiles()[0]!.id;
        const ticket = {
          providerId,
          variantId,
          sourceFilename: filename,
          titleId: "film",
          profileId: "default",
          grantId: "subtitles",
          directUrl: "file:///ignored",
          started: true,
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        };
        expect(
          await localSubtitles(db, library, {
            ...ticket,
            providerId: "webshare",
          }),
        ).toEqual([]);
        expect(
          await localSubtitles(db, library, {
            ...ticket,
            sourceFilename: "../" + filename,
          }),
        ).toEqual([]);
        const matches = await localSubtitles(db, library, ticket);
        expect(matches).toHaveLength(1);
        expect(matches[0]!.track.language).toBe("cs");
        expect((await matches[0]!.load()).content).toContain(
          "Sousední titulky",
        );
        if (providerId === "downloaded") library.unregisterDownload(video);
        else library.removeRoot(root.id);
        expect(await matches[0]!.available()).toBe(false);
        await expect(matches[0]!.load()).rejects.toThrow("unavailable");
      } finally {
        await library.close();
        db.close();
      }
    },
  );

  it("groups a managed download with identical scans only within the same episode and rechecks changes", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-copy-"));
    temporary.push(folder);
    const db = openStreamerDatabase({ filename: ":memory:" });
    const library = new LocalMediaLibrary(db);
    const first = join(folder, "Example.Show.S01E01.a.mkv");
    const other = join(folder, "Example.Show.S01E01.b.mkv");
    const second = join(folder, "Example.Show.S01E02.mkv");
    const target = join(folder, "managed.mkv");
    try {
      await writeFile(first, "one");
      await writeFile(other, "two");
      await writeFile(second, "one");
      const root = await library.addRoot(folder);
      await library.waitForScan();
      const title = db.titles.list()[0]!;
      await writeFile(target, "one");
      library.registerDownload(root, target, 3, title.id, {
        seasonNumber: 1,
        episodeNumber: 1,
      });
      library.enrichLibrary(undefined, "downloaded", title.id);
      const scan = async () => {
        library.startScan();
        await library.waitForScan();
        expect(library.getConfig().scan.state).toBe("complete");
        return db.titles.get(title.id)!.sources!;
      };
      const sources = await scan();
      const saved = sources.find((s) => s.providerId === "downloaded")!;
      const copy = sources.find((s) => s.releaseName.endsWith(".a.mkv"))!;
      const variant = sources.find((s) => s.releaseName.endsWith(".b.mkv"))!;
      expect(sources).toHaveLength(4);
      expect(library.duplicateSourceGroups(sources)).toEqual([
        [saved.id, copy.id],
      ]);
      await writeFile(target, "two");
      // Same-size writes can share a timestamp on Windows CI.
      await utimes(target, 1700000000, 1700000000);
      expect(library.duplicateSourceGroups(await scan())).toEqual([
        [saved.id, variant.id],
      ]);
      await rm(target);
      expect(library.duplicateSourceGroups(await scan())).toEqual([]);
      expect(await readFile(first, "utf8")).toBe("one");
    } finally {
      await library.close();
      db.close();
    }
  });

  it("counts saved videos seen in overlapping scan folders once without indexing them twice", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-downloads-"));
    temporary.push(folder);
    const db = openStreamerDatabase({ filename: ":memory:" });
    const library = new LocalMediaLibrary(db);
    const root = { id: "storage", path: folder };
    const legacy = join(folder, ".streamerai-downloads");
    try {
      await Promise.all(
        Array.from({ length: 56 }, async (_, i) => {
          const dir = join(legacy, String(i));
          await mkdir(dir, { recursive: true });
          const path = join(dir, "movie.mkv");
          await writeFile(path, "video");
          library.registerDownload(root, path, 5);
        }),
      );
      library.registerDownload(root, join(legacy, "missing.mkv"), 5);
      await library.addRoot(folder);
      await library.waitForScan();
      expect(library.getConfig().scan).toMatchObject({
        state: "complete",
        fileCount: 0,
        downloadCount: 56,
      });
      expect(library.uniqueFiles()).toHaveLength(0);

      await writeFile(join(folder, "Other.mp4"), "clip");
      await library.addRoot(legacy);
      await library.waitForScan();
      expect(library.getConfig().scan).toMatchObject({
        fileCount: 1,
        downloadCount: 56,
      });
      library.setExtensions(["mp4"]);
      await library.waitForScan();
      expect(library.getConfig().scan).toMatchObject({
        fileCount: 1,
        downloadCount: 0,
      });
    } finally {
      await library.close();
      db.close();
    }
  });

  it("indexes equal-content local copies once while keeping different files of the same size", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-duplicates-"));
    temporary.push(folder);
    const first = join(folder, "Example.Show.S01E01.A.mkv");
    const copy = join(folder, "Example.Show.S01E01.B.mkv");
    await writeFile(first, "episode-one");
    await writeFile(copy, "episode-one");
    await writeFile(join(folder, "Example.Show.S01E02.mkv"), "episode-two");
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const library = new LocalMediaLibrary(db);
    try {
      await library.addRoot(folder);
      await library.waitForScan();
      const files = library.allFiles();
      expect(files).toHaveLength(3);
      expect(files[0]?.contentHash).toMatch(/^[a-f0-9]{64}$/);
      expect(library.uniqueFiles()).toHaveLength(2);
      const title = db.titles
        .list()
        .find((item) => item.title === "Example Show");
      expect(
        title?.sources?.map((source) => source.episodeNumber).sort(),
      ).toEqual([1, 2]);

      const indexedCopy = title?.sources?.find(
        (source) => source.episodeNumber === 1,
      );
      const remaining =
        indexedCopy?.releaseName === "Example.Show.S01E01.A.mkv" ? copy : first;
      await rm(
        indexedCopy?.releaseName === "Example.Show.S01E01.A.mkv" ? first : copy,
      );
      library.startScan();
      await library.waitForScan();
      expect(
        db.titles
          .get(title!.id)
          ?.sources?.find((source) => source.episodeNumber === 1)?.releaseName,
      ).toBe(remaining.split(/[\\/]/).at(-1));
    } finally {
      await library.close();
      db.close();
    }
  });

  it("keeps distinct local files with the same name and size", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-same-name-"));
    temporary.push(folder);
    const other = join(folder, "other");
    await mkdir(other);
    await writeFile(join(folder, "Example.Show.S01E01.mkv"), "first");
    await writeFile(join(other, "Example.Show.S01E01.mkv"), "other");
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const library = new LocalMediaLibrary(db);
    try {
      await library.addRoot(folder);
      await library.waitForScan();
      expect(library.uniqueFiles()).toHaveLength(2);
      expect(
        db.titles.list().find((item) => item.title === "Example Show")?.sources,
      ).toHaveLength(2);
    } finally {
      await library.close();
      db.close();
    }
  });

  it("keeps Season 0 playable without counting its episodes in series coverage", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-specials-"));
    temporary.push(folder);
    await writeFile(join(folder, "Example.Show.S00E01.mkv"), "bonus");
    await writeFile(join(folder, "Example.Show.S01E01.mkv"), "episode");
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const library = new LocalMediaLibrary(db);
    try {
      await library.addRoot(folder);
      await library.waitForScan();
      const item = db.titles
        .list()
        .find((candidate) => candidate.title === "Example Show");
      expect(item?.sources).toHaveLength(2);
      expect(item?.seriesCoverage).toMatchObject({
        seasonsAvailable: 1,
        seasonsTotal: 1,
        episodesAvailable: 1,
        episodesTotal: 1,
        complete: true,
      });
      await rm(join(folder, "Example.Show.S01E01.mkv"));
      library.startScan();
      await library.waitForScan();
      const bonusOnly = db.titles.get(item!.id);
      expect(bonusOnly?.sources).toHaveLength(1);
      expect(bonusOnly?.availability).toBe("partial");
      expect(bonusOnly?.seriesCoverage).toMatchObject({
        seasonsAvailable: 0,
        seasonsTotal: 0,
        episodesAvailable: 0,
        episodesTotal: 0,
        complete: false,
      });
    } finally {
      await library.close();
      db.close();
    }
  });

  it.each([false, true])(
    "seeds the managed library once and respects existing subtitle folders (custom folders: %s)",
    async (custom) => {
      const folder = await mkdtemp(
        join(tempRoot, "streamer-subtitle-default-"),
      );
      temporary.push(folder);
      const db = openStreamerDatabase({ filename: ":memory:" });
      const library = new LocalMediaLibrary(db);
      try {
        await library.ensureDefaultRoot(folder);
        const saved = {
          enabled: false,
          local: true,
          folders: custom ? [join(folder, "captions")] : [],
        };
        db.settings.set("server.subtitle-lookup", saved);
        await ensureDefaultSubtitleFolder(db, library, folder);
        expect(subtitleLookupSettings(db)).toEqual({
          ...saved,
          folders: custom ? saved.folders : [folder],
        });
        db.settings.set("server.subtitle-lookup", { ...saved, folders: [] });
        await ensureDefaultSubtitleFolder(db, library, folder);
        expect(subtitleLookupSettings(db).folders).toEqual([]);
        expect(library.getConfig().roots[0].path).toBe(folder);
      } finally {
        await library.close();
        db.close();
      }
    },
  );

  it("creates the managed library on first start and respects a later disconnect", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-default-local-"));
    temporary.push(folder);
    const runtimeConfig = readRuntimeConfig({
      NODE_ENV: "development",
      STREAMERAI_DATA_DIR: folder,
    });
    const first = createApp({
      environment: "development",
      runtimeConfig,
      logger: false,
    });
    try {
      const response = await first.inject({
        method: "GET",
        url: "/api/v1/integrations/local-files",
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().roots).toHaveLength(1);
      expect(response.json().roots[0].path).toBe(
        resolve(folder, "StreamerAI", "Local", "Library"),
      );
      const subtitles = await first.inject({
        method: "GET",
        url: "/api/v1/admin/subtitle-lookup",
      });
      expect(subtitles.statusCode).toBe(200);
      expect(subtitles.json().folders).toEqual([response.json().roots[0].path]);
      const catalog = await first.inject({
        method: "GET",
        url: "/api/v1/integrations",
      });
      expect(
        catalog
          .json()
          .items.find((item: { id: string }) => item.id === "local-files"),
      ).toMatchObject({ configured: true, status: "connected" });
      expect(
        (
          await first.inject({
            method: "DELETE",
            url: "/api/v1/integrations/local-files",
          })
        ).statusCode,
      ).toBe(204);
    } finally {
      await first.close();
    }
    const second = createApp({
      environment: "development",
      runtimeConfig,
      logger: false,
    });
    try {
      const response = await second.inject({
        method: "GET",
        url: "/api/v1/integrations/local-files",
      });
      expect(response.json().roots).toEqual([]);
    } finally {
      await second.close();
    }
  });

  it("browses server directories without exposing files or following relative paths", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-browse-"));
    temporary.push(folder);
    await mkdir(join(folder, "Movies"));
    await mkdir(join(folder, ".hidden"));
    await writeFile(join(folder, "file.txt"), "test");
    const app = createApp({ environment: "test", logger: false });
    const browse = (path?: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/admin/local-folders/browse",
        payload: { path },
      });
    try {
      const response = await browse(folder);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        path: folder,
        folders: [join(folder, "Movies")],
      });
      expect((await browse()).json().folders.length).toBeGreaterThan(0);
      expect((await browse("..")).statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("opens the server folder picker and connects the selected folder", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-picked-local-"));
    temporary.push(folder);
    const picker = vi.fn().mockResolvedValue(folder);
    const app = createApp({
      environment: "test",
      logger: false,
      localFolderPicker: picker,
    });
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/integrations/local-files/select-folder",
      });
      expect(response.statusCode).toBe(201);
      expect(response.json().roots[0].path).toBe(resolve(folder));
      expect(picker).toHaveBeenCalledOnce();
      const remote = await app.inject({
        method: "POST",
        url: "/api/v1/integrations/local-files/select-folder",
        remoteAddress: "192.0.2.8",
      });
      expect(remote.statusCode).toBe(403);
      expect(picker).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });

  it("indexes episodes beyond the former 24-source title limit", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-series-"));
    temporary.push(folder);
    for (let episode = 1; episode <= 30; episode += 1)
      await writeFile(
        join(
          folder,
          `Example.Show.S01E${String(episode).padStart(2, "0")}.mkv`,
        ),
        "episode",
      );
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const library = new LocalMediaLibrary(db);
    try {
      await library.addRoot(folder);
      await library.waitForScan();
      const title = db.titles
        .list()
        .find((item) => item.title === "Example Show");
      expect(title?.sources).toHaveLength(30);
      expect(
        title?.sources?.find((source) => source.episodeNumber === 30),
      ).toBeDefined();
      expect(title?.seriesCoverage?.episodesAvailable).toBe(30);
      const opaque = join(folder, "opaque-episode.mkv");
      await writeFile(opaque, "episode");
      await library.linkManagedFile(opaque, title!.id, {
        seasonNumber: 1,
        episodeNumber: 31,
      });
      library.startScan();
      await library.waitForScan();
      expect(
        db.titles
          .get(title!.id)
          ?.sources?.find(
            (source) => source.releaseName === "opaque-episode.mkv",
          ),
      ).toMatchObject({
        providerId: "local-files",
        seasonNumber: 1,
        episodeNumber: 31,
      });
    } finally {
      await library.close();
      db.close();
    }
  });

  it("scans multiple roots, filters formats, enriches Library, and removes stale files", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-"));
    temporary.push(folder);
    const first = join(folder, "first");
    const second = join(folder, "second");
    await mkdir(join(first, "nested"), { recursive: true });
    await mkdir(second);
    await writeFile(join(first, "nested", "Arrival.2016.mkv"), "movie");
    await writeFile(join(first, "nested", "Arrival.2016.avi"), "movie");
    await writeFile(join(second, "Planet.Earth.S01E02.mp4"), "episode");
    const outside = join(folder, "outside.mp4");
    await writeFile(outside, "outside");
    if (process.platform !== "win32")
      await symlink(outside, join(first, "linked.mp4"));
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const library = new LocalMediaLibrary(db);
    try {
      const rootA = await library.addRoot(first);
      await library.addRoot(second);
      await library.waitForScan();
      expect(
        library
          .allFiles()
          .map((file) => file.name)
          .sort(),
      ).toEqual([
        "Arrival.2016.avi",
        "Arrival.2016.mkv",
        "Planet.Earth.S01E02.mp4",
      ]);
      const titles = db.library
        .list("default")
        .map((entry) => db.titles.get(entry.titleId)!);
      expect(titles.map((title) => title.title).sort()).toEqual([
        "Arrival",
        "Planet Earth",
      ]);
      expect(
        titles.find((title) => title.kind === "series")?.sources?.[0],
      ).toMatchObject({
        providerId: "local-files",
        seasonNumber: 1,
        episodeNumber: 2,
      });
      library.setExtensions(["mkv"]);
      await library.waitForScan();
      expect(library.allFiles().map((file) => file.name)).toEqual([
        "Arrival.2016.mkv",
      ]);
      expect(db.library.list("default")).toHaveLength(1);
      library.removeRoot(rootA.id);
      await library.waitForScan();
      expect(db.library.list("default")).toHaveLength(0);
    } finally {
      await library.close();
      db.close();
    }
  });

  it("keeps the absolute local path behind a playback grant", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-"));
    temporary.push(folder);
    const path = resolve(folder, "Dune.2021.mkv");
    await writeFile(path, "movie");
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const library = new LocalMediaLibrary(db);
    const tickets = new InMemoryPlaybackTicketStore();
    try {
      await library.addRoot(folder);
      await library.waitForScan();
      const title = db.titles.list()[0]!;
      const source = title.sources![0]!;
      const provider = new LocalMediaProvider(library, (input) =>
        tickets.issue(input),
      );
      const context = {
        requestId: "test",
        profileId: "default",
        locale: "en",
        deadlineAt: new Date(Date.now() + 10_000).toISOString(),
      };
      const variant = await provider.inspect(
        { providerId: "local-files", candidateId: source.candidateId },
        context,
      );
      const grant = await provider.createPlayback(
        {
          profileId: "default",
          titleId: title.id,
          seasonNumber: null,
          episodeNumber: null,
          variant: {
            providerId: "local-files",
            candidateId: source.candidateId,
            variantId: variant.variantId,
          },
          startPositionSeconds: 0,
        },
        context,
      );
      expect(grant.url).toMatch(/^\/api\/v1\/playback\/grants\//);
      expect(JSON.stringify(grant)).not.toContain(path);
      expect(tickets.get(grant.grantId)?.directUrl).toMatch(/^file:/);
      expect(() =>
        validatePlaybackSourceUrl("file:///tmp/secret", "webshare"),
      ).toThrow();
      await rm(path);
      await expect(
        provider.inspect(
          { providerId: "local-files", candidateId: source.candidateId },
          context,
        ),
      ).rejects.toThrow();
    } finally {
      await library.close();
      db.close();
    }
  });

  it("opens a local-only episode through the regular title and playback flow", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-playback-"));
    temporary.push(folder);
    await writeFile(join(folder, "Example.Show.S01E03.mkv"), "episode");
    await writeFile(join(folder, "Example.Show.S01E03.avi"), "alternate");
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const library = new LocalMediaLibrary(db);
    const tickets = new InMemoryPlaybackTicketStore();
    try {
      await library.addRoot(folder);
      await library.waitForScan();
      const states = new NonPersistentMemoryIntegrationStateStore();
      const now = new Date().toISOString();
      await states.set({
        integrationId: "local-files",
        status: "connected",
        configured: true,
        updatedAt: now,
      });
      const coordinator = new LiveContentCoordinator({
        agent: {} as AgentProvider,
        metadata: { descriptor: () => ({ id: "tmdb" }) } as MetadataProvider,
        media: new LocalMediaProvider(library, (input) => tickets.issue(input)),
        integrationStateStore: states,
        inference: {
          provider: "ollama",
          baseUrl: "http://127.0.0.1:11434",
          model: "test",
          minimumVersion: "0.5.0",
          contextTokens: 4096,
          maxOutputTokens: 512,
          timeoutMs: 60_000,
        },
        localeForProfile: () => "en",
      });
      const core = new StreamerCore(db, () => new Date(), coordinator);
      const title = db.titles.list()[0]!;
      const preferred = title.sources!.find((source) =>
        source.releaseName.endsWith(".avi"),
      )!;
      core.recordPlaybackStart(
        "default",
        title.id,
        { seasonNumber: 1, episodeNumber: 3 },
        { providerId: "local-files", candidateId: preferred.candidateId },
      );
      const detail = await core.titleDetail("default", title.id);
      expect(detail.series?.seasons[0]?.episodes[0]).toMatchObject({
        seasonNumber: 1,
        episodeNumber: 3,
      });
      await expect(
        core.checkPlayback("default", title.id, {
          seasonNumber: 1,
          episodeNumber: 3,
        }),
      ).resolves.toBeDefined();
      const grant = await core.preparePlayback("default", title.id, {
        seasonNumber: 1,
        episodeNumber: 3,
      });
      expect(grant.url).toMatch(/^\/api\/v1\/playback\/grants\//);
      expect(tickets.get(grant.grantId)?.providerId).toBe("local-files");
      expect(tickets.get(grant.grantId)?.candidateId).toBe(
        preferred.candidateId,
      );
    } finally {
      await library.close();
      db.close();
    }
  });

  it("exposes folder and format management through the integration API", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-"));
    temporary.push(folder);
    await writeFile(join(folder, "Solaris.1972.mkv"), "movie");
    const app = createApp({ environment: "test", logger: false });
    try {
      const added = await app.inject({
        method: "POST",
        url: "/api/v1/integrations/local-files/roots",
        payload: { path: folder },
      });
      expect(added.statusCode).toBe(201);
      const rootId = added.json().root.id as string;
      let count = 0;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const config = await app.inject({
          method: "GET",
          url: "/api/v1/integrations/local-files",
        });
        count = config.json().scan.fileCount as number;
        if (config.json().scan.state === "complete") break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(count).toBe(1);
      const catalog = await app.inject({
        method: "GET",
        url: "/api/v1/integrations",
      });
      expect(
        catalog
          .json()
          .items.find((item: { id: string }) => item.id === "local-files"),
      ).toMatchObject({ configured: true, planned: false });
      const formats = await app.inject({
        method: "PUT",
        url: "/api/v1/integrations/local-files/formats",
        payload: { extensions: ["mp4"] },
      });
      expect(formats.statusCode).toBe(200);
      expect(formats.json().extensions).toEqual(["mp4"]);
      const removed = await app.inject({
        method: "DELETE",
        url: `/api/v1/integrations/local-files/roots/${rootId}`,
      });
      expect(removed.statusCode).toBe(200);
      expect(removed.json().roots).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("keeps download storage separate from scan settings and enforces the default", async () => {
    const parent = await mkdtemp(join(tempRoot, "streamer-storage-"));
    temporary.push(parent);
    const folders = ["Films", "Downloads", "External"].map((name) =>
      join(parent, name),
    );
    for (const dir of folders) await mkdir(dir);
    const app = createApp({ environment: "test", logger: false });
    try {
      const storage = "/api/v1/admin/storage";
      const scan = "/api/v1/integrations/local-files";
      const request = async (
        method: "GET" | "POST" | "PUT" | "DELETE",
        url: string,
        payload?: Record<string, unknown>,
      ) => {
        const result = await app.inject({ method, url, payload });
        expect(result.statusCode, result.body).toBeLessThan(300);
        return result.body ? result.json() : null;
      };
      await request("POST", scan + "/roots", { path: folders[0] });
      expect((await request("GET", storage)).roots).toEqual([]);
      await request("POST", storage + "/roots", { path: folders[1] });
      const { roots } = await request("POST", storage + "/roots", {
        path: folders[2],
      });
      expect(roots[1]).toMatchObject({
        writable: true,
        freeBytes: expect.any(Number),
      });
      const settings = {
        defaultId: roots[1].id,
        maxConcurrent: 1,
        limitBytes: 1024,
      };
      await request("PUT", storage, settings);
      expect(
        (await request("GET", "/api/v1/download-destinations")).roots[0].id,
      ).toBe(roots[1].id);
      expect((await request("GET", scan)).roots).toHaveLength(1);
      expect(
        await request("PUT", scan + "/auto-scan", { hours: 6 }),
      ).toMatchObject({ scanIntervalHours: 6 });
      await request("DELETE", scan);
      expect((await request("GET", storage)).roots).toHaveLength(2);
      expect(
        (await request("DELETE", storage + "/roots/" + roots[1].id)).roots[0]
          .id,
      ).toBe(roots[0].id);
      expect(
        (
          await app.inject({
            method: "PUT",
            url: storage,
            payload: { maxConcurrent: 0, limitBytes: null },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        await request("PUT", storage, { maxConcurrent: 3, limitBytes: null }),
      ).toMatchObject({ maxConcurrent: 3, limitBytes: null });
    } finally {
      await app.close();
    }
  });

  it("migrates a saved episode in place and plays it with the scanner disconnected", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-migrate-"));
    temporary.push(folder);
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const library = new LocalMediaLibrary(db);
    const tickets = new InMemoryPlaybackTicketStore();
    try {
      await writeFile(join(folder, "Show.S01E01.mkv"), "pilot");
      const root = await library.addRoot(folder);
      await library.waitForScan();
      const title = db.titles.list()[0]!;
      const dir = join(folder, ".streamerai-downloads", "legacy");
      await mkdir(dir, { recursive: true });
      const target = join(dir, "opaque.mkv");
      await writeFile(target, "test");
      const episode = { seasonNumber: 1, episodeNumber: 3 };
      await library.linkManagedFile(target, title.id, episode);
      library.startScan();
      await library.waitForScan();
      const original = db.titles
        .get(title.id)!
        .sources!.find((source) => source.episodeNumber === 3)!;
      const job = {
        id: "old",
        profileId: "default",
        rootId: root.id,
        titleId: title.id,
        sourceId: "a".repeat(32),
        bytes: 4,
        totalBytes: 4,
        error: null,
        state: "complete",
      };
      db.settings.set("local-files.saved-downloads", [
        { job, target, candidateId: original.candidateId },
      ]);
      const downloads = new OfflineDownloadManager(db, library, []);
      library.startScan();
      await library.waitForScan();
      expect(library.getConfig().scan).toMatchObject({
        fileCount: 1,
        downloadCount: 1,
      });
      library.disconnect();
      await library.waitForScan();
      expect(library.getConfig().scan).toMatchObject({
        fileCount: 0,
        downloadCount: 0,
      });
      expect(db.titles.get(title.id)?.sources).toMatchObject([
        { ...episode, providerId: "downloaded", id: original.id },
      ]);
      const media = new LocalMediaProvider(
        library,
        (input) => tickets.issue(input),
        undefined,
        "downloaded",
      );
      expect(
        await media.search(
          {
            titleId: title.id,
            title: "Show",
            kind: "series",
            year: null,
            originalTitle: null,
            ...episode,
            externalRefs: [],
            limit: 10,
          },
          {} as never,
        ),
      ).toMatchObject([{ ...episode, ref: { providerId: "downloaded" } }]);
      const coordinator = new LiveContentCoordinator({
        agent: {} as AgentProvider,
        metadata: { descriptor: () => ({ id: "tmdb" }) } as MetadataProvider,
        media,
        hasDownloads: () => library.hasDownloads(),
        integrationStateStore: new NonPersistentMemoryIntegrationStateStore(),
        inference: {
          provider: "ollama",
          baseUrl: "http://127.0.0.1:11434",
          model: "test",
          minimumVersion: "0.5.0",
          contextTokens: 4096,
          maxOutputTokens: 512,
          timeoutMs: 60000,
        },
        localeForProfile: () => "en",
      });
      const grant = await new StreamerCore(
        db,
        () => new Date(),
        coordinator,
      ).preparePlayback("default", title.id, episode);
      expect(tickets.get(grant.grantId)?.providerId).toBe("downloaded");
      expect(await readFile(target, "utf8")).toBe("test");
      expect(() => downloads.removeDestination(root.id)).toThrow(
        /still has downloads/,
      );
      expect(await downloads.removeSaved("old", "default")).toBe(true);
      expect(library.hasDownloads()).toBe(false);
    } finally {
      await library.close();
      db.close();
    }
  });

  it("queues, cancels and limits transfers without rescanning or requiring a scan root", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-queue-"));
    temporary.push(folder);
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const local = new LocalMediaLibrary(db);
    const scan = vi.spyOn(local, "startScan");
    const client = {
      forProfile: () => ({
        fileInfo: async () => ({
          name: "Film.mkv",
          size: 5,
          downloadable: true,
        }),
        createVideoLink: async () => "https://download.webshare.cz/file",
      }),
    } as unknown as WebshareClient;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchSource = vi.fn(async () => {
      await pending;
      return new Response("movie", { headers: { "content-length": "5" } });
    });
    const downloads = new OfflineDownloadManager(
      db,
      local,
      [new WebshareDownloadProvider(client)],
      fetchSource,
    );
    try {
      await downloads.storage.add(folder);
      downloads.storage.configure({ maxConcurrent: 1, limitBytes: 8 });
      const rootId = downloads.storage.roots[0]!.id;
      const start = (candidateId: string) =>
        downloads.startDirect({ profileId: "default", rootId, candidateId });
      await start("first");
      const second = await start("second");
      expect(second.queued).toBe(true);
      expect(downloads.cancel(second.id, "default")).toBe(true);
      expect((await start("third")).queued).toBe(true);
      await vi.waitFor(() => expect(fetchSource).toHaveBeenCalledOnce());
      release();
      await vi.waitFor(() =>
        expect(downloads.list("default").map((j) => j.state)).toEqual([
          "complete",
          "cancelled",
          "failed",
        ]),
      );
      expect((await downloads.storageStatus()).usedBytes).toBe(5);
      expect(downloads.list("default").at(-1)?.error).toMatch(/limit/);
      expect(scan).not.toHaveBeenCalled();
      expect(await readdir(join(folder, ".temporary"))).toEqual([]);
      expect(local.uniqueFiles()).toEqual([]);
      expect(local.uniqueFiles("downloaded")).toHaveLength(1);
    } finally {
      release();
      await downloads.close();
      await local.close();
      db.close();
    }
  });

  it("downloads a verified Webshare source into the chosen root and indexes it", async () => {
    const folder = await mkdtemp(join(tempRoot, "streamer-local-"));
    temporary.push(folder);
    const db = openStreamerDatabase({ filename: ":memory:" });
    db.profiles.create({ id: "default", name: "Viewer", locale: "en" });
    const local = new LocalMediaLibrary(db);
    try {
      const root = await local.addRoot(folder);
      await local.waitForScan();
      const checkedAt = new Date().toISOString();
      const sourceId = "a".repeat(32);
      db.titles.upsert({
        id: "movie-1",
        kind: "movie",
        title: "Moon",
        originalTitle: null,
        year: 2009,
        synopsis: "",
        posterUrl: null,
        backdropUrl: null,
        accentColor: "#55565b",
        genres: [],
        ratings: [],
        availability: "available",
        availabilityProvider: "webshare",
        availabilityCheckedAt: checkedAt,
        formats: [
          {
            label: "MKV",
            container: "mkv",
            resolution: null,
            videoCodec: null,
            audioLanguages: [],
            subtitleLanguages: [],
          },
        ],
        sources: [
          {
            id: sourceId,
            providerId: "webshare",
            candidateId: "remote-file",
            releaseName: "unrelated-release-928.mkv",
            sizeBytes: 5,
            format: {
              label: "MKV",
              container: "mkv",
              resolution: null,
              videoCodec: null,
              audioLanguages: [],
              subtitleLanguages: [],
            },
            seasonNumber: null,
            episodeNumber: null,
            checkedAt,
          },
        ],
        seriesCoverage: null,
        metadataProvider: "tmdb",
        metadataValidatedAt: checkedAt,
      });
      const fetchSource = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(Buffer.from("movie"), {
            status: 200,
            headers: { "content-length": "5" },
          }),
        )
        .mockResolvedValueOnce(
          new Response(Buffer.from("other"), {
            status: 200,
            headers: { "content-length": "5" },
          }),
        )
        .mockResolvedValueOnce(
          new Response(Buffer.from("bad"), {
            status: 200,
            headers: { "content-length": "5" },
          }),
        );
      const client = {
        forProfile: vi.fn().mockReturnValue({
          createVideoLink: vi
            .fn()
            .mockResolvedValue("https://download.webshare.cz/file"),
        }),
      } as unknown as WebshareClient;
      const downloads = new OfflineDownloadManager(
        db,
        local,
        [new WebshareDownloadProvider(client)],
        fetchSource,
      );
      const scanned = join(folder, "Moon.2009.mkv");
      await writeFile(scanned, "movie");
      local.startScan();
      await local.waitForScan();
      const scannedSource = db.titles
        .get("movie-1")!
        .sources!.find((source) => source.providerId === "local-files")!;
      expect(
        local.getFile(scannedSource.candidateId)?.contentHash,
      ).toBeUndefined();
      const job = downloads.start({
        profileId: "default",
        titleId: "movie-1",
        sourceId,
        rootId: root.id,
      });
      for (
        let attempt = 0;
        attempt < 50 && downloads.list("default")[0]?.state === "downloading";
        attempt += 1
      )
        await new Promise((resolve) => setTimeout(resolve, 10));
      expect(downloads.list("default")[0]?.error).toBeNull();
      expect(downloads.list("default")[0]).toMatchObject({
        id: job.id,
        state: "complete",
        bytes: 5,
      });
      await local.waitForScan();
      expect(local.allFiles().map((file) => file.name)).toEqual([
        "unrelated-release-928.mkv",
        "Moon.2009.mkv",
      ]);
      expect(
        db.titles
          .get("movie-1")
          ?.sources?.some((source) => source.providerId === "downloaded"),
      ).toBe(true);
      expect(db.titles.get("movie-1")?.sources?.[0]?.providerId).toBe(
        "downloaded",
      );
      expect(db.titles.get("movie-1")?.availabilityProvider).toBe("downloaded");
      expect(
        db.titles
          .list()
          .filter((item) =>
            item.sources?.some((source) => source.providerId === "downloaded"),
          ),
      ).toHaveLength(1);
      expect(fetchSource).toHaveBeenCalledWith(
        "https://download.webshare.cz/file",
        expect.objectContaining({ redirect: "error" }),
      );
      const localSource = db.titles.get("movie-1")?.sources?.[0];
      expect(
        local.duplicateSourceGroups(db.titles.get("movie-1")!.sources!),
      ).toEqual([[localSource!.id, scannedSource.id]]);
      const link = { localSourceId: localSource!.id, originSourceId: sourceId };
      expect(
        downloads.sourceLinks("default", "movie-1", [localSource!]),
      ).toEqual([{ ...link, downloadId: job.id }]);
      expect(downloads.sourceLinks("other", "movie-1", [localSource!])).toEqual(
        [link],
      );
      expect(
        downloads.sourceLinks("default", "other-movie", [localSource!]),
      ).toEqual([]);
      expect(new PreferredSourceStore(db).get("default", "movie-1")).toBe(
        localSource?.id,
      );
      const path = local.allFiles()[0]!.path;
      expect(await readFile(path, "utf8")).toBe("movie");
      const restarted = new OfflineDownloadManager(
        db,
        local,
        [new WebshareDownloadProvider(client)],
        fetchSource,
      );
      expect(restarted.list("default")).toMatchObject([
        { state: "complete", sourceId },
      ]);
      expect(
        restarted.sourceLinks("default", "movie-1", [localSource!]),
      ).toEqual([{ ...link, downloadId: job.id }]);
      expect(() =>
        restarted.start({
          profileId: "default",
          titleId: "movie-1",
          sourceId,
          rootId: root.id,
        }),
      ).toThrow(/already saved offline/);
      restarted.start({
        profileId: "default",
        titleId: "movie-1",
        sourceId,
        rootId: root.id,
        replaceExisting: true,
      });
      for (
        let attempt = 0;
        attempt < 50 &&
        restarted.list("default").at(-1)?.state === "downloading";
        attempt += 1
      )
        await new Promise((resolve) => setTimeout(resolve, 10));
      expect(restarted.list("default").at(-1)?.state).toBe("complete");
      expect(await readFile(path, "utf8")).toBe("other");
      restarted.start({
        profileId: "default",
        titleId: "movie-1",
        sourceId,
        rootId: root.id,
        replaceExisting: true,
      });
      for (
        let attempt = 0;
        attempt < 50 &&
        restarted.list("default").at(-1)?.state === "downloading";
        attempt += 1
      )
        await new Promise((resolve) => setTimeout(resolve, 10));
      expect(restarted.list("default").at(-1)?.state).toBe("failed");
      expect(await readFile(path, "utf8")).toBe("other");
      expect(
        (await readdir(join(folder, "Movies", job.id))).every(
          (name) => !name.includes(".part"),
        ),
      ).toBe(true);
      local.removeRoot(root.id);
      await local.waitForScan();
      expect(db.titles.get("movie-1")?.sources?.[0]?.providerId).toBe(
        "downloaded",
      );
      expect(
        await local.resolveFile(localSource!.candidateId, "downloaded"),
      ).toMatchObject({ path });
      const saved = restarted
        .list("default")
        .find((item) => item.state === "complete")!;
      expect(await restarted.removeSaved(saved.id, "default")).toBe(true);
      expect(
        restarted.sourceLinks("default", "movie-1", [localSource!]),
      ).toEqual([]);
      expect(db.titles.get("movie-1")?.sources?.[0]?.providerId).toBe(
        "webshare",
      );
      expect(db.titles.get("movie-1")?.availabilityProvider).toBe("webshare");
    } finally {
      await local.close();
      db.close();
    }
  });
});
