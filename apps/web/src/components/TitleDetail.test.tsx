import { act, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  CatalogTitle,
  TitleDetail as Detail,
  SourceAiPickResponse,
} from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { TitleDetail } from "./TitleDetail";
import { sourceMenuChoices } from "./source-menu";
import { ToastProvider } from "./ToastProvider";

const offlineApi = {
  getDownloadDestinations: vi.fn().mockResolvedValue({
    roots: [],
    extensions: [],
    availableExtensions: [],
    scan: { state: "idle", fileCount: 0, error: null, completedAt: null },
  }),
  getOfflineDownloads: vi.fn().mockResolvedValue({ items: [] }),
};

const title = {
  id: "sai:tmdb:series:42",
  kind: "series",
  title: "Sample Show",
  originalTitle: null,
  year: 2021,
  synopsis: "A mystery unfolds.",
  accentColor: "#664466",
  genres: ["Mystery"],
  ratings: [],
  matchPercent: null,
  availability: "partial",
  availabilityProvider: "webshare",
  availabilityCheckedAt: "2026-09-29T20:00:00.000Z",
  formats: [
    {
      label: "1080p",
      container: "mkv",
      resolution: "1080p",
      videoCodec: "H.264",
      audioLanguages: ["en"],
      subtitleLanguages: [],
    },
  ],
  seriesCoverage: {
    seasonsAvailable: 1,
    seasonsTotal: 1,
    episodesAvailable: 1,
    episodesTotal: 2,
    complete: false,
    nextEpisodeLabel: "S01 E01",
  },
  metadataProvider: "tmdb",
  metadataValidatedAt: "2026-09-29T20:00:00.000Z",
  backdropUrl: null,
  posterUrl: null,
  inLibrary: false,
  progressPercent: null,
} satisfies CatalogTitle;

async function openAiSourceMenu(pick: () => Promise<SourceAiPickResponse>) {
  const sources = ["a", "b"].map((letter) => ({
    id: letter.repeat(32),
    providerId: "webshare",
    candidateId: letter,
    releaseName: `Sample.Movie.${letter}.mkv`,
    sizeBytes: 100,
    format: title.formats[0]!,
    seasonNumber: null,
    episodeNumber: null,
    checkedAt: "2026-09-29T20:00:00.000Z",
  }));
  const movie: CatalogTitle = {
    ...title,
    kind: "movie",
    title: "Sample Movie",
    availability: "available",
    seriesCoverage: null,
    sources,
  };
  const detail = { title: movie, related: [], series: null };
  const api = {
    ...offlineApi,
    getTitleDetail: vi.fn().mockResolvedValue(detail),
    forceTitleSearch: vi.fn().mockResolvedValue({ detail, foundSources: 2 }),
    pickSourceWithAi: vi.fn(pick),
    checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
  } as unknown as StreamerApi;
  const onPlay = vi.fn().mockResolvedValue(undefined);
  render(
    <ToastProvider>
      <TitleDetail
        api={api}
        profileId="default"
        title={movie}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={onPlay}
        onAdded={vi.fn()}
      />
    </ToastProvider>,
  );
  const user = userEvent.setup();
  await screen.findByRole("dialog", { name: "Details for Sample Movie" });
  const open = async () => {
    await user.click(
      screen.getByRole("button", { name: "Search again for Sample Movie" }),
    );
    const menu = screen.getByRole("group", { name: "Search results" });
    await within(menu).findByText("Sample.Movie.a.mkv");
    return menu;
  };
  return { user, api, sources, movie, menu: await open(), onPlay, open };
}

it("saves languages for the entire series and returns to profile defaults", async () => {
  const user = userEvent.setup();
  const save = vi
    .fn()
    .mockImplementation(async (_profile, _title, value) => value);
  const api = {
    ...offlineApi,
    getTitleDetail: vi
      .fn()
      .mockResolvedValue({ title, related: [], series: null }),
    setTitleLanguages: save,
    checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
  } as unknown as StreamerApi;
  render(
    <ToastProvider>
      <TitleDetail
        api={api}
        profileId="alex"
        title={title}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={vi.fn()}
        onAdded={vi.fn()}
      />
    </ToastProvider>,
  );
  const toggle = await screen.findByRole("button", {
    name: /Audio & subtitles.*Profile defaults/,
  });
  const close = screen.getByRole("button", { name: "Close details" });
  expect(close.parentElement).toContainElement(toggle);
  await user.click(toggle);
  await user.selectOptions(screen.getByLabelText("Audio language"), "en");
  await user.keyboard("{Escape}");
  expect(toggle).toHaveFocus();
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  await user.click(toggle);
  expect(screen.getByLabelText("Audio language")).toHaveValue("");
  await user.click(screen.getByRole("heading", { name: title.title }));
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(save).not.toHaveBeenCalled();
  await user.click(toggle);
  expect(screen.getByText(/all episodes of this series/)).toBeVisible();
  await user.selectOptions(screen.getByLabelText("Audio language"), "ja");
  await user.selectOptions(screen.getByLabelText("Subtitles"), "cs");
  await user.click(screen.getByRole("button", { name: "Save languages" }));
  expect(save).toHaveBeenCalledWith("alex", title.id, {
    audio: "ja",
    subtitles: "cs",
  });
  expect(toggle).toHaveTextContent(/日本語.*Čeština/);
  expect(toggle).toHaveTextContent("JA · CS");
  expect(toggle).toHaveFocus();
  await user.click(toggle);
  await user.click(
    screen.getByRole("button", { name: "Use profile defaults" }),
  );
  expect(save).toHaveBeenLastCalledWith("alex", title.id, {
    audio: null,
    subtitles: null,
  });
  expect(toggle).toHaveTextContent("Profile defaults");
});

it("uses the service order in either direction and merges only linked files, regardless of provider", () => {
  const file = (providerId: string, i: number) => ({
    providerId,
    candidateId: String(i),
    id: String(i).repeat(32),
    releaseName: "Same.Name.mkv",
    format: title.formats[0]!,
    sizeBytes: 120,
    seasonNumber: null,
    episodeNumber: null,
    checkedAt: title.metadataValidatedAt,
  });
  const local = file("downloaded", 0);
  const ftp = file("ftp", 1);
  const webshare = file("webshare", 2);
  const other = file("ftp", 3);
  const downloadLinks = [{ localSourceId: local.id, originSourceId: ftp.id }];
  const choices = (sourceProviderOrder: string[]) =>
    sourceMenuChoices([local, ftp, webshare, other], {
      sourceProviderOrder,
      downloadLinks,
    });
  const ordered = choices(["ftp", "webshare", "local-files"]);
  expect(ordered.map((row) => row.source)).toEqual([other, webshare, local]);
  expect(ordered[2]?.origin).toBe(ftp);
  expect(ordered[2]?.downloadId).toBeUndefined();
  expect(
    choices(["local-files", "webshare", "ftp"]).map((row) => row.source),
  ).toEqual([local, webshare, other]);
  expect(sourceMenuChoices([ftp], { downloadLinks })[0]?.source).toBe(ftp);
  const scan = { ...file("local-files", 4), releaseName: "Scanned.mkv" };
  const secondDownload = file("downloaded", 5);
  const grouped = sourceMenuChoices(
    [scan, secondDownload, local, ftp, webshare, other],
    {
      localSourceGroups: [[scan.id, secondDownload.id, local.id]],
      downloadLinks: [
        { localSourceId: secondDownload.id, originSourceId: webshare.id },
        { ...downloadLinks[0]!, downloadId: "owned" },
      ],
    },
  );
  expect(grouped.map((row) => row.source)).toEqual([local, other]);
  expect(grouped[0]).toMatchObject({ downloadId: "owned", origin: ftp });
  expect(grouped[0]?.aliases).toContain(scan.id);
  expect(
    sourceMenuChoices([scan, ftp], {
      localSourceGroups: [[scan.id, local.id]],
      downloadLinks,
    }).map((row) => row.source),
  ).toEqual([scan, ftp]);
});

describe("AI source pick", () => {
  it("counts a scan, a saved copy and its provider once and sends only the saved file to AI", async () => {
    const { user, api, sources, movie, menu, open } = await openAiSourceMenu(
      async () => ({
        sourceId: null,
        reason: "No pick",
        applied: false,
      }),
    );
    await user.click(
      within(menu).getByRole("button", { name: "Close search results" }),
    );
    const origin = sources[0]!;
    const scan = {
      ...origin,
      id: "c".repeat(32),
      candidateId: "scan",
      providerId: "local-files",
    };
    const saved = {
      ...origin,
      id: "d".repeat(32),
      candidateId: "saved",
      providerId: "downloaded",
    };
    vi.mocked(api.forceTitleSearch).mockResolvedValue({
      detail: {
        title: { ...movie, sources: [scan, origin, saved] },
        related: [],
        series: null,
        localSourceGroups: [[scan.id, saved.id]],
        downloadLinks: [
          {
            localSourceId: saved.id,
            originSourceId: origin.id,
            downloadId: "job",
          },
        ],
      },
      foundSources: 3,
    });
    const merged = await open();
    expect(merged).toHaveTextContent("Found 1 playable source.");
    expect(merged).toHaveTextContent("Downloaded · Webshare");
    expect(merged.querySelectorAll(".title-detail__source-row")).toHaveLength(
      1,
    );
    await user.click(
      within(merged).getByRole("button", { name: "Let AI choose a source" }),
    );
    expect(api.pickSourceWithAi).toHaveBeenCalledWith(
      "default",
      movie.id,
      [saved],
      undefined,
    );
  });

  it("moves the AI pick first, exposes its explanation and allows a manual override", async () => {
    const { user, menu, sources, api, onPlay, open } = await openAiSourceMenu(
      async () => ({
        sourceId: "b".repeat(32),
        reason: "Matches the full title.",
        applied: true,
      }),
    );
    await user.click(
      within(menu).getByRole("button", { name: "Let AI choose a source" }),
    );
    const selected = await within(menu).findByText("AI pick");
    expect(selected.closest(".title-detail__source-row")).toBe(
      menu.querySelector(".title-detail__source-row"),
    );
    expect(
      within(menu).getByLabelText(
        "AI pick explanation: Matches the full title.",
      ),
    ).toBeInTheDocument();
    expect(api.pickSourceWithAi).toHaveBeenCalledWith(
      "default",
      title.id,
      sources,
      undefined,
    );
    await user.click(
      within(menu).getByRole("button", { name: /Source 2.*Sample.Movie.a/ }),
    );
    expect(onPlay.mock.calls[0]![3]).toBe(sources[0]!.id);
    const reopened = await open();
    expect(within(reopened).queryByText("AI pick")).toBeNull();
    expect(
      reopened.querySelector(".title-detail__source-row"),
    ).toHaveTextContent("Sample.Movie.a.mkv");
  });
  it.each(["error", "no-match"])(
    "keeps the existing order on %s",
    async (kind) => {
      const { user, menu } = await openAiSourceMenu(async () => {
        if (kind === "error") throw new Error("AI unavailable");
        return {
          sourceId: null,
          reason: "No suitable source.",
          applied: false,
        };
      });
      await user.click(
        within(menu).getByRole("button", { name: "Let AI choose a source" }),
      );
      await waitFor(() =>
        expect(
          within(menu).getByRole("button", { name: "Let AI choose a source" }),
        ).toBeEnabled(),
      );
      expect(menu.querySelector(".title-detail__source-row")).toHaveTextContent(
        "Sample.Movie.a.mkv",
      );
      expect(within(menu).queryByText("AI pick")).toBeNull();
    },
  );
  it("ignores a late AI response after a manual selection", async () => {
    let complete!: (value: SourceAiPickResponse) => void;
    const { user, menu, open } = await openAiSourceMenu(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    await user.click(
      within(menu).getByRole("button", { name: "Let AI choose a source" }),
    );
    expect(
      within(menu).getByRole("button", { name: "Let AI choose a source" }),
    ).toBeDisabled();
    await user.click(
      within(menu).getByRole("button", { name: /Recommended.*Sample.Movie.a/ }),
    );
    await act(async () =>
      complete({
        sourceId: "b".repeat(32),
        reason: "Late response.",
        applied: true,
      }),
    );
    const reopened = await open();
    expect(within(reopened).queryByText("AI pick")).toBeNull();
    expect(
      reopened.querySelector(".title-detail__source-row"),
    ).toHaveTextContent("Sample.Movie.a.mkv");
  });
});

describe("TitleDetail", () => {
  it("shows a locally saved episode as ready even when its search status is unavailable", async () => {
    const local = {
      id: "c".repeat(32),
      providerId: "local-files" as const,
      candidateId: "local-episode-1",
      releaseName: "Sample.Show.S01E01.mkv",
      sizeBytes: 100,
      format: title.formats[0]!,
      seasonNumber: 1,
      episodeNumber: 1,
      checkedAt: "2026-09-29T20:00:00.000Z",
    };
    const offline: Detail = {
      title: { ...title, sources: [local] },
      related: [],
      series: {
        status: "partial",
        seasons: [
          {
            seasonNumber: 1,
            title: "Season One",
            episodes: [
              {
                seasonNumber: 1,
                episodeNumber: 1,
                title: "Pilot",
                airDate: null,
                availability: "unavailable",
              },
            ],
          },
        ],
      },
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockResolvedValue(offline),
    } as unknown as StreamerApi;
    const user = userEvent.setup();
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={offline.title}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={vi.fn()}
        onAdded={vi.fn()}
      />,
    );
    const episode = (await screen.findByText(/Pilot/)).closest("li")!;
    expect(within(episode).getByText("Ready")).toBeInTheDocument();
    expect(within(episode).queryByText("Unavailable")).toBeNull();
    await user.click(
      within(episode).getByRole("button", {
        name: "Details for Sample Show S01E01",
      }),
    );
    expect(screen.getByRole("button", { name: "Play episode" })).toBeEnabled();
  });

  it("opens the profile's saved season and lets the viewer choose a different one", async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn().mockResolvedValue(undefined);
    const resumeEpisode = { seasonNumber: 2, episodeNumber: 3 };
    const saved = {
      ...title,
      resumeEpisode,
      progressPercent: 1,
      resumePositionSeconds: 30,
    };
    const detail: Detail = {
      title: saved,
      related: [],
      series: {
        status: "complete",
        seasons: [1, 2].map((seasonNumber) => ({
          seasonNumber,
          title: `Season ${seasonNumber}`,
          episodes: [
            {
              seasonNumber,
              episodeNumber: 3,
              title: `Third episode of season ${seasonNumber}`,
              airDate: null,
              availability: "available",
            },
          ],
        })),
      },
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockResolvedValue(detail),
    } as unknown as StreamerApi;
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={title}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={onPlay}
        onAdded={vi.fn()}
      />,
    );
    expect(await screen.findByRole("button", { name: "Season 2" })).toHaveClass(
      "is-active",
    );
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(onPlay).toHaveBeenCalledWith(
      saved,
      resumeEpisode,
      "Third episode of season 2",
    );
    await user.click(screen.getByRole("button", { name: "Season 1" }));
    expect(screen.getByRole("button", { name: "Play" })).toHaveAttribute(
      "data-episode",
      "1:3",
    );
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  });

  it("lists optional specials last and opens a regular season by default", async () => {
    const withSpecials: Detail = {
      title,
      related: [],
      series: {
        status: "complete",
        seasons: [
          {
            seasonNumber: 0,
            title: "Specials",
            episodes: [
              {
                seasonNumber: 0,
                episodeNumber: 1,
                title: "Behind the scenes",
                airDate: null,
                availability: "unavailable",
              },
            ],
          },
          {
            seasonNumber: 1,
            title: "Season One",
            episodes: [
              {
                seasonNumber: 1,
                episodeNumber: 1,
                title: "Pilot",
                airDate: null,
                availability: "available",
              },
            ],
          },
        ],
      },
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockResolvedValue(withSpecials),
    } as unknown as StreamerApi;
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={title}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={vi.fn()}
        onAdded={vi.fn()}
      />,
    );
    const seasons = await screen.findByLabelText("Seasons");
    const buttons = within(seasons).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Season 1",
      "Season 0 · Specials",
    ]);
    expect(buttons[1]).toHaveClass("is-special");
    expect(buttons[1]).not.toHaveClass("is-incomplete");
    expect(screen.getByText(/Pilot/)).toBeInTheDocument();
  });

  it("plays the linked local episode and restores its external row after deleting the saved copy", async () => {
    const user = userEvent.setup();
    let deleted = false;
    const remote = {
      id: "a".repeat(32),
      providerId: "webshare" as const,
      candidateId: "file-1",
      releaseName: "Sample.Show.S01E01.mkv",
      sizeBytes: 100,
      format: title.formats[0]!,
      seasonNumber: 1,
      episodeNumber: 1,
      checkedAt: "2026-09-29T20:00:00.000Z",
    };
    const local = {
      ...remote,
      id: "b".repeat(32),
      providerId: "downloaded",
      candidateId: "local-file",
      format: { ...remote.format, resolution: null, audioLanguages: [] },
    };
    const makeDetail = (): Detail => ({
      sourceProviderOrder: ["local-files", "webshare"],
      downloadLinks: deleted
        ? []
        : [
            {
              localSourceId: local.id,
              originSourceId: remote.id,
              downloadId: "job-1",
            },
          ],
      title: { ...title, sources: deleted ? [remote] : [remote, local] },
      related: [],
      series: {
        status: "complete",
        seasons: [
          {
            seasonNumber: 1,
            title: "Season One",
            episodes: [
              {
                seasonNumber: 1,
                episodeNumber: 1,
                title: "Pilot",
                airDate: null,
                availability: "available",
              },
            ],
          },
        ],
      },
    });
    const job = {
      id: "job-1",
      profileId: "default",
      titleId: title.id,
      sourceId: remote.id,
      rootId: "root-1",
      state: "complete" as const,
      bytes: 100,
      totalBytes: 100,
      error: null,
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockImplementation(async () => makeDetail()),
      forceEpisodeSearch: vi.fn().mockImplementation(async () => ({
        detail: makeDetail(),
        sources: [remote, local],
      })),
      getOfflineDownloads: vi
        .fn()
        .mockImplementation(async () => ({ items: deleted ? [] : [job] })),
      deleteOfflineDownload: vi.fn().mockImplementation(async () => {
        deleted = true;
      }),
    } as unknown as StreamerApi;
    const onPlay = vi.fn().mockResolvedValue(undefined);
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={title}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={onPlay}
        onAdded={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("button", {
        name: "Delete saved offline copy of Sample Show S01E01",
      }),
    ).toBeVisible();
    const open = async () => {
      await user.click(
        screen.getByRole("button", { name: "Search sources for episode 1" }),
      );
      return screen.findByRole("group", {
        name: "Search results for episode 1",
      });
    };
    const menu = await open();
    const row = await within(menu).findByRole("button", {
      name: /Downloaded · Webshare/,
    });
    expect(row).toHaveTextContent(/1080p · EN/);
    expect(menu.querySelectorAll(".title-detail__source-row")).toHaveLength(1);
    await user.click(row);
    expect(onPlay.mock.calls[0]?.[3]).toBe(local.id);
    const reopened = await open();
    await user.click(
      await within(reopened).findByRole("button", {
        name: "Delete saved offline copy of Sample.Show.S01E01.mkv",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Delete file" }));
    expect(api.deleteOfflineDownload).toHaveBeenCalledWith("default", "job-1");
    expect(
      await within(reopened).findByRole("button", {
        name: "Download Sample.Show.S01E01.mkv",
      }),
    ).toBeVisible();
    expect(reopened).not.toHaveTextContent("Downloaded");
    expect(reopened.querySelectorAll(".title-detail__source-row")).toHaveLength(
      1,
    );
    const button = await screen.findByRole("button", {
      name: "Download Sample Show S01E01",
    });
    expect(button).toHaveClass("download-button--idle");
    expect(button.querySelector(".download-glyph__check")).toBeNull();
  });

  it("makes a gray movie Play action check only on demand", async () => {
    const user = userEvent.setup();
    const movie: CatalogTitle = {
      ...title,
      kind: "movie",
      seriesCoverage: null,
      availability: "unavailable",
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockResolvedValue({
        title: movie,
        related: [],
        series: null,
      }),
      checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
      forceTitleSearch: vi.fn(),
    } as unknown as StreamerApi;
    const onPlay = vi.fn().mockResolvedValue(undefined);
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={movie}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={onPlay}
        onAdded={vi.fn()}
      />,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Details for Sample Show",
    });
    expect(api.checkPlayback).not.toHaveBeenCalled();
    const play = within(dialog).getByRole("button", { name: "Play" });
    expect(play).toHaveClass("button--play-unverified");
    await user.click(play);
    expect(onPlay).toHaveBeenCalledWith(movie, undefined, undefined);
    expect(api.checkPlayback).not.toHaveBeenCalled();
    expect(api.forceTitleSearch).not.toHaveBeenCalled();
    expect(
      await within(dialog).findByRole("button", { name: "Play" }),
    ).toBeEnabled();
  });

  it("plays an unavailable episode without a separate preflight request", async () => {
    const user = userEvent.setup();
    const unavailable: Detail = {
      title,
      related: [],
      series: {
        status: "unavailable",
        seasons: [
          {
            seasonNumber: 1,
            title: "Season One",
            episodes: [
              {
                seasonNumber: 1,
                episodeNumber: 2,
                title: "Next",
                airDate: "2021-01-08",
                availability: "unavailable",
              },
            ],
          },
        ],
      },
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockResolvedValue(unavailable),
      checkPlayback: vi.fn(),
      forceEpisodeSearch: vi.fn(),
    } as unknown as StreamerApi;
    const onPlay = vi.fn().mockResolvedValue(undefined);
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={title}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={onPlay}
        onAdded={vi.fn()}
      />,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Details for Sample Show",
    });
    const play = within(dialog).getByRole("button", { name: "Play" });
    expect(play).toHaveClass("button--play-unverified");
    await user.click(play);
    expect(onPlay).toHaveBeenCalledWith(
      title,
      { seasonNumber: 1, episodeNumber: 2 },
      "Next",
    );
    expect(api.forceEpisodeSearch).not.toHaveBeenCalled();
    expect(api.checkPlayback).not.toHaveBeenCalled();
    expect(await within(dialog).findByText("Ready")).toBeInTheDocument();
  });

  it("opens an episode detail with its database synopsis and navigates back", async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn().mockResolvedValue(undefined);
    const detail: Detail = {
      title,
      related: [],
      series: {
        status: "complete",
        seasons: [
          {
            seasonNumber: 1,
            title: "Season One",
            episodes: [
              {
                seasonNumber: 1,
                episodeNumber: 1,
                title: "Pilot",
                synopsis: "The story begins.",
                airDate: null,
                availability: "available",
              },
            ],
          },
          {
            seasonNumber: 2,
            title: "Season Two",
            episodes: [
              {
                seasonNumber: 2,
                episodeNumber: 3,
                title: "The Return",
                synopsis: "The hero returns home.",
                airDate: "2021-02-01",
                availability: "available",
              },
            ],
          },
        ],
      },
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockResolvedValue(detail),
    } as unknown as StreamerApi;
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={title}
        initialEpisode={{ seasonNumber: 2, episodeNumber: 3 }}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={onPlay}
        onAdded={vi.fn()}
      />,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Details for Sample Show S02E03",
    });
    expect(
      await within(dialog).findByRole("heading", { name: "The Return" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("The hero returns home."),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("button", { name: "Play episode" }),
    );
    expect(onPlay).toHaveBeenCalledWith(
      title,
      { seasonNumber: 2, episodeNumber: 3 },
      "The Return",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Back to season 2" }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Season 2" }),
    ).toHaveClass("is-active");
    expect(
      within(dialog).getByRole("button", {
        name: "Details for Sample Show S02E03",
      }),
    ).toHaveFocus();
    await user.click(
      within(dialog).getByRole("button", {
        name: "Details for Sample Show S02E03",
      }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Back to season 2" }),
    ).toHaveFocus();
    await user.click(
      within(dialog).getByRole("button", { name: "More episodes" }),
    );
    expect(
      within(dialog).getByRole("heading", { name: "Seasons & episodes" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Season 1" }),
    ).toHaveClass("is-active");
    expect(
      within(dialog).getByRole("button", { name: "Season 1" }),
    ).toHaveFocus();
    const downloadButton = within(dialog).getByRole("button", {
      name: "Download Sample Show S01E01",
    });
    const actions = downloadButton.parentElement;
    expect(actions).toHaveClass("title-detail__episode-actions");
    expect(
      within(dialog).getByRole("button", { name: "Play" }).parentElement,
    ).toBe(actions);
    expect(
      within(dialog).getByRole("button", {
        name: /Details for Sample Show S01E01/,
      }).parentElement,
    ).toBe(actions);
    expect(
      within(dialog).getByRole("button", {
        name: "Search sources for episode 1",
      }).parentElement,
    ).toBe(actions);
  });

  it("lets a verified episode play while later episodes are still searching", async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn().mockResolvedValue(undefined);
    const detail = {
      title,
      related: [],
      series: {
        status: "searching",
        seasons: [
          {
            seasonNumber: 1,
            title: "Season One",
            episodes: [
              {
                seasonNumber: 1,
                episodeNumber: 1,
                title: "Pilot",
                airDate: "2021-01-01",
                availability: "available",
              },
              {
                seasonNumber: 1,
                episodeNumber: 2,
                title: "Next",
                airDate: "2021-01-08",
                availability: "searching",
              },
            ],
          },
        ],
      },
    } as Detail;
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockResolvedValue(detail),
    } as unknown as StreamerApi;
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={title}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={onPlay}
        onAdded={vi.fn()}
      />,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Details for Sample Show",
    });
    expect(await within(dialog).findByText(/Pilot/)).toBeInTheDocument();
    expect(
      within(within(dialog).getByRole("list", { name: "Genres" })).getByText(
        "Mystery",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getAllByRole("status", { name: "Composing" }).length,
    ).toBeGreaterThan(0);
    const readyEpisode = within(dialog).getByText(/Pilot/).closest("li")!;
    const pendingEpisode = within(dialog).getByText(/Next/).closest("li")!;
    expect(
      within(readyEpisode).getByRole("button", { name: /play/i }),
    ).toBeEnabled();
    expect(
      within(pendingEpisode).getByRole("button", { name: /play/i }),
    ).toHaveClass("button--play-unverified");
    await user.click(
      within(readyEpisode).getByRole("button", { name: /play/i }),
    );
    expect(onPlay).toHaveBeenCalledWith(
      title,
      {
        seasonNumber: 1,
        episodeNumber: 1,
      },
      "Pilot",
    );
  });

  it("shows a separate forced search control for each series episode", async () => {
    const user = userEvent.setup();
    const sources = ["source-a", "source-b"].map((candidateId, index) => ({
      id: String(index + 1).repeat(32),
      providerId: index ? "local-files" : "webshare",
      candidateId,
      releaseName: `Sample.Show.S01E01.${index ? "720p" : "1080p"}.mkv`,
      sizeBytes: 100 + index,
      format: { ...title.formats[0]!, resolution: index ? "720p" : "1080p" },
      seasonNumber: 1,
      episodeNumber: 1,
      checkedAt: "2026-09-29T20:00:00.000Z",
      qualityVotes: index === 0 ? { positive: 9, negative: 0 } : undefined,
    }));
    const seriesTitle: CatalogTitle = { ...title, sources };
    const detail: Detail = {
      title: seriesTitle,
      sourceProviderOrder: ["local-files", "webshare"],
      related: [],
      series: {
        status: "complete",
        seasons: [
          {
            seasonNumber: 1,
            title: "Season One",
            episodes: [
              {
                seasonNumber: 1,
                episodeNumber: 1,
                title: "Pilot",
                airDate: "2021-01-01",
                availability: "available",
              },
            ],
          },
        ],
      },
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockResolvedValue(detail),
      forceEpisodeSearch: vi.fn().mockResolvedValue({ detail, sources }),
      getSourceFeedback: vi
        .fn()
        .mockResolvedValue({ enabled: true, items: [] }),
      saveSourceFeedback: vi
        .fn()
        .mockResolvedValue({ enabled: true, items: [] }),
    } as unknown as StreamerApi;
    const onPlay = vi.fn().mockResolvedValue(undefined);
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={seriesTitle}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={onPlay}
        onAdded={vi.fn()}
      />,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Details for Sample Show",
    });
    const episode = within(dialog).getByText(/Pilot/).closest("li")!;
    expect(
      within(episode).getByRole("button", { name: /play/i }),
    ).toBeEnabled();
    expect(
      within(episode).getByRole("button", {
        name: "Search sources for episode 1",
      }),
    ).toBeEnabled();
    await user.click(
      within(episode).getByRole("button", {
        name: "Search sources for episode 1",
      }),
    );
    const menu = await within(episode).findByRole("group", {
      name: "Search results for episode 1",
    });
    expect(
      await within(menu).findByRole("img", {
        name: "Webshare votes: likes 9, dislikes 0",
      }),
    ).toHaveTextContent("↑ 9 ↓ 0");
    const localSource = await within(menu).findByRole("button", {
      name: /Source 1/,
    });
    expect(menu.querySelector(".title-detail__source-row")).toContainElement(
      localSource,
    );
    expect(
      within(menu).getByRole("button", { name: /Recommended/ }),
    ).toHaveTextContent("Webshare");
    expect(within(localSource).getByText("Local files")).toBeInTheDocument();
    expect(within(localSource).queryByRole("img")).not.toBeInTheDocument();
    expect(localSource.querySelector("img")).toHaveAttribute(
      "src",
      "/source-icons/local-files.svg",
    );
    const thumbs = within(menu).getAllByRole("button", {
      name: "Correct title or episode",
    });
    await user.click(thumbs[0]!);
    expect(api.saveSourceFeedback).toHaveBeenCalledWith(
      "default",
      title.id,
      sources[1]!.id,
      "up",
    );
    expect(onPlay).not.toHaveBeenCalled();
    expect(menu).toBeInTheDocument();
  });

  it("shows movie genres already present in validated metadata", async () => {
    const movie: CatalogTitle = {
      ...title,
      kind: "movie",
      title: "Sample Movie",
      genres: ["Drama", "Comedy"],
      availability: "available",
      seriesCoverage: null,
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi.fn().mockResolvedValue({
        title: movie,
        related: [],
        series: null,
      } satisfies Detail),
    } as unknown as StreamerApi;
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={movie}
        playbackEnabled={false}
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={vi.fn()}
        onAdded={vi.fn()}
      />,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Details for Sample Movie",
    });
    const genres = within(dialog).getByRole("list", { name: "Genres" });
    expect(within(genres).getAllByRole("listitem")).toHaveLength(2);
    expect(within(genres).getByText("Drama")).toBeInTheDocument();
    expect(within(genres).getByText("Comedy")).toBeInTheDocument();
    expect(api.getTitleDetail).toHaveBeenCalledWith("default", movie.id);
  });

  it("plays only the movie source selected in the three-dot menu", async () => {
    const user = userEvent.setup();
    const sources = ["source-a", "source-b"].map((candidateId, index) => ({
      id: String(index + 1).repeat(32),
      providerId: index ? "ftp" : "webshare",
      candidateId,
      releaseName: `Sample.Movie.${index ? "720p" : "1080p"}.mkv`,
      sizeBytes: 100 + index,
      format: { ...title.formats[0]!, resolution: index ? "720p" : "1080p" },
      seasonNumber: null,
      episodeNumber: null,
      checkedAt: "2026-09-29T20:00:00.000Z",
    }));
    const movie: CatalogTitle = {
      ...title,
      kind: "movie",
      title: "Sample Movie",
      availability: "available",
      seriesCoverage: null,
      sources,
    };
    const api = {
      ...offlineApi,
      getPreferredSource: vi
        .fn()
        .mockResolvedValue({ sourceId: sources[1]!.id }),
      getTitleDetail: vi
        .fn()
        .mockResolvedValue({ title: movie, related: [], series: null }),
      forceTitleSearch: vi.fn().mockResolvedValue({
        detail: { title: movie, related: [], series: null },
        foundSources: 2,
      }),
      checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
    } as unknown as StreamerApi;
    const onPlay = vi.fn().mockResolvedValue(undefined);
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={movie}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={onPlay}
        onAdded={vi.fn()}
      />,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Details for Sample Movie",
    });
    await user.click(
      within(dialog).getByRole("button", {
        name: "Search again for Sample Movie",
      }),
    );
    const menu = within(dialog).getByRole("group", { name: "Search results" });
    await within(menu).findByRole("button", { name: /Preferred/ });
    expect(
      within(menu).getAllByRole("button", { name: /^(Preferred|Source 2)/ }),
    ).toHaveLength(2);
    expect(
      within(menu).getByRole("button", {
        name: "Download Sample.Movie.1080p.mkv",
      }),
    ).toBeInTheDocument();
    const alternate = within(menu).getByRole("button", { name: /Preferred/ });
    expect(within(alternate).getByText("FTP")).toBeInTheDocument();
    expect(alternate.querySelector("img")).toHaveAttribute(
      "src",
      "/source-icons/ftp.svg",
    );
    await user.click(alternate);
    expect(onPlay).toHaveBeenCalledWith(
      movie,
      undefined,
      undefined,
      sources[1]!.id,
    );
  });

  it("downloads into a connected local folder and deletes its saved copy", async () => {
    const user = userEvent.setup();
    const source = {
      id: "a".repeat(32),
      providerId: "webshare",
      candidateId: "file-1",
      releaseName: "Sample.Movie.mkv",
      sizeBytes: 100,
      format: title.formats[0]!,
      seasonNumber: null,
      episodeNumber: null,
      checkedAt: "2026-09-29T20:00:00.000Z",
    };
    const movie: CatalogTitle = {
      ...title,
      kind: "movie",
      title: "Sample Movie",
      availability: "available",
      seriesCoverage: null,
      sources: [source],
    };
    const api = {
      getTitleDetail: vi
        .fn()
        .mockResolvedValue({ title: movie, related: [], series: null }),
      checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
      getDownloadDestinations: vi.fn().mockResolvedValue({
        roots: [{ id: "root-1", path: "D:\\Movies" }],
        extensions: ["mkv"],
        availableExtensions: ["mkv"],
        scan: {
          state: "complete",
          fileCount: 0,
          error: null,
          completedAt: null,
        },
      }),
      getOfflineDownloads: vi.fn().mockResolvedValue({ items: [] }),
      startOfflineDownload: vi.fn().mockResolvedValue({
        id: "download-1",
        profileId: "default",
        titleId: movie.id,
        sourceId: source.id,
        rootId: "root-1",
        state: "complete",
        bytes: 100,
        totalBytes: 100,
        error: null,
      }),
      deleteOfflineDownload: vi.fn().mockResolvedValue(undefined),
    } as unknown as StreamerApi;
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={movie}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={vi.fn()}
        onAdded={vi.fn()}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: "Download Sample Movie" }),
    );
    expect(api.startOfflineDownload).toHaveBeenCalledWith(
      "default",
      movie.id,
      source.id,
      "root-1",
    );
    const savedButton = await screen.findByRole("button", {
      name: "Delete saved offline copy of Sample Movie",
    });
    expect(savedButton).toHaveClass("download-button--complete");
    await user.click(savedButton);
    expect(
      screen.getByRole("dialog", { name: "Delete offline copy" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete file" }));
    expect(api.deleteOfflineDownload).toHaveBeenCalledWith(
      "default",
      "download-1",
    );
    expect(api.startOfflineDownload).toHaveBeenCalledOnce();
    expect(
      await screen.findByRole("button", { name: "Download Sample Movie" }),
    ).toHaveClass("download-button--idle");
  });

  it("shows the title detail download control as green when a local copy is indexed", async () => {
    const localSource = {
      id: "f".repeat(32),
      providerId: "local-files",
      candidateId: "local-copy",
      releaseName: "Sample.Movie.mkv",
      sizeBytes: 100,
      format: title.formats[0]!,
      seasonNumber: null,
      episodeNumber: null,
      checkedAt: "2026-09-29T20:00:00.000Z",
    };
    const movie: CatalogTitle = {
      ...title,
      kind: "movie",
      title: "Sample Movie",
      seriesCoverage: null,
      sources: [localSource],
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi
        .fn()
        .mockResolvedValue({ title: movie, related: [], series: null }),
      checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
    } as unknown as StreamerApi;
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={movie}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={vi.fn()}
        onAdded={vi.fn()}
      />,
    );
    expect(
      await screen.findByRole("button", {
        name: "Download Sample Movie again",
      }),
    ).toHaveClass("download-button--complete");
  });

  it("keeps the download button visible before a folder is connected", async () => {
    const user = userEvent.setup();
    const movie: CatalogTitle = {
      ...title,
      kind: "movie",
      title: "Sample Movie",
      seriesCoverage: null,
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi
        .fn()
        .mockResolvedValue({ title: movie, related: [], series: null }),
      checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
      startOfflineDownload: vi.fn(),
    } as unknown as StreamerApi;
    render(
      <ToastProvider>
        <TitleDetail
          api={api}
          profileId="default"
          title={movie}
          playbackEnabled
          onClose={vi.fn()}
          onOpenRelated={vi.fn()}
          onPlay={vi.fn()}
          onAdded={vi.fn()}
        />
      </ToastProvider>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Download Sample Movie" }),
    );
    expect(await screen.findByText(/Storage & Downloads/)).toBeInTheDocument();
    expect(api.startOfflineDownload).not.toHaveBeenCalled();
  });

  it("resets the button and shows the standard error message for a failed download", async () => {
    const user = userEvent.setup();
    const source = {
      id: "a".repeat(32),
      providerId: "webshare",
      candidateId: "file-1",
      releaseName: "Sample.Movie.mkv",
      sizeBytes: 100,
      format: title.formats[0]!,
      seasonNumber: null,
      episodeNumber: null,
      checkedAt: "2026-09-29T20:00:00.000Z",
    };
    const movie: CatalogTitle = {
      ...title,
      kind: "movie",
      title: "Sample Movie",
      seriesCoverage: null,
      sources: [source],
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi
        .fn()
        .mockResolvedValue({ title: movie, related: [], series: null }),
      checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
      getDownloadDestinations: vi.fn().mockResolvedValue({
        roots: [{ id: "root-1", path: "D:\\Movies" }],
        extensions: ["mkv"],
        availableExtensions: ["mkv"],
        scan: {
          state: "complete",
          fileCount: 0,
          error: null,
          completedAt: null,
        },
      }),
      getOfflineDownloads: vi.fn().mockResolvedValue({
        items: [
          {
            id: "failed-1",
            profileId: "default",
            titleId: movie.id,
            sourceId: source.id,
            rootId: "root-1",
            state: "failed",
            bytes: 3,
            totalBytes: 100,
            error: "Network unavailable",
          },
        ],
      }),
      startOfflineDownload: vi.fn().mockResolvedValue({
        id: "failed-2",
        profileId: "default",
        titleId: movie.id,
        sourceId: source.id,
        rootId: "root-1",
        state: "failed",
        bytes: 3,
        totalBytes: 100,
        error: "Network unavailable",
      }),
    } as unknown as StreamerApi;
    render(
      <ToastProvider>
        <TitleDetail
          api={api}
          profileId="default"
          title={movie}
          playbackEnabled
          onClose={vi.fn()}
          onOpenRelated={vi.fn()}
          onPlay={vi.fn()}
          onAdded={vi.fn()}
        />
      </ToastProvider>,
    );
    await screen.findByRole("button", { name: "Download Sample Movie" });
    expect(screen.queryByText("Network unavailable")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Download Sample Movie" }),
    );
    expect(await screen.findByText("Network unavailable")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download Sample Movie" }),
    ).toHaveClass("download-button--idle");
  });

  it("turns the download control into a progress ring that can cancel", async () => {
    const user = userEvent.setup();
    const source = {
      id: "b".repeat(32),
      providerId: "webshare",
      candidateId: "file-2",
      releaseName: "Sample.Movie.mkv",
      sizeBytes: 100,
      format: title.formats[0]!,
      seasonNumber: null,
      episodeNumber: null,
      checkedAt: "2026-09-29T20:00:00.000Z",
    };
    const movie: CatalogTitle = {
      ...title,
      kind: "movie",
      title: "Sample Movie",
      seriesCoverage: null,
      sources: [source],
    };
    const api = {
      ...offlineApi,
      getTitleDetail: vi
        .fn()
        .mockResolvedValue({ title: movie, related: [], series: null }),
      checkPlayback: vi.fn().mockResolvedValue({ ok: true }),
      getDownloadDestinations: vi.fn().mockResolvedValue({
        roots: [{ id: "root-1", path: "D:\\Movies" }],
        extensions: ["mkv"],
        availableExtensions: ["mkv"],
        scan: {
          state: "complete",
          fileCount: 0,
          error: null,
          completedAt: null,
        },
      }),
      startOfflineDownload: vi.fn().mockResolvedValue({
        id: "job-1",
        profileId: "default",
        titleId: movie.id,
        sourceId: source.id,
        rootId: "root-1",
        state: "downloading",
        bytes: 25,
        totalBytes: 100,
        error: null,
      }),
      cancelOfflineDownload: vi.fn().mockResolvedValue(undefined),
    } as unknown as StreamerApi;
    render(
      <TitleDetail
        api={api}
        profileId="default"
        title={movie}
        playbackEnabled
        onClose={vi.fn()}
        onOpenRelated={vi.fn()}
        onPlay={vi.fn()}
        onAdded={vi.fn()}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: "Download Sample Movie" }),
    );
    const cancel = await screen.findByRole("button", {
      name: "Cancel Sample Movie",
    });
    expect(cancel).toHaveClass("download-button--downloading");
    expect(cancel.querySelector(".download-button__ring")).toBeInTheDocument();
    await user.click(cancel);
    expect(api.cancelOfflineDownload).toHaveBeenCalledWith("default", "job-1");
  });
});
