import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_PLAYBACK_PREFERENCES } from "@streamer-ai/contracts";
import type { CatalogTitle } from "@streamer-ai/contracts";
import { describe, expect, it, vi } from "vitest";
import { TitleCard } from "./TitleCard";

const format = {
  label: "1080p",
  container: "mkv",
  resolution: "1080p",
  videoCodec: "H.264",
  audioLanguages: ["en"],
  subtitleLanguages: [],
};
const sources = ["first", "second"].map((candidateId, index) => ({
  id: String(index + 1).repeat(32),
  providerId: "webshare",
  candidateId,
  releaseName: `Example.2026.${index ? "720p" : "1080p"}.mkv`,
  sizeBytes: 100 + index,
  format: {
    ...format,
    resolution: index ? "720p" : "1080p",
    subtitleLanguages: index ? ["cs"] : [],
  },
  seasonNumber: null,
  episodeNumber: null,
  checkedAt: "2026-09-29T20:00:00.000Z",
}));
const movie: CatalogTitle = {
  id: "sai:tmdb:movie:42",
  kind: "movie",
  title: "Example",
  originalTitle: null,
  year: 2026,
  synopsis: "A movie.",
  posterUrl: null,
  backdropUrl: null,
  accentColor: "#334455",
  genres: [],
  ratings: [],
  matchPercent: null,
  availability: "available",
  availabilityProvider: "webshare",
  availabilityCheckedAt: "2026-09-29T20:00:00.000Z",
  formats: [format],
  sources,
  seriesCoverage: null,
  metadataProvider: "tmdb",
  metadataValidatedAt: "2026-09-29T20:00:00.000Z",
  inLibrary: false,
  progressPercent: null,
};

describe("TitleCard sources", () => {
  it("uses explicit download capabilities and only falls back to legacy summaries when absent", () => {
    const card = (item: CatalogTitle) => (
      <TitleCard
        item={item}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlay={vi.fn()}
        onAdd={vi.fn()}
      />
    );
    const { rerender } = render(card({ ...movie, sources: [] }));
    const badge = () => screen.queryByRole("img", { name: "Downloadable" });
    expect(badge()).toBeVisible();
    rerender(
      card({ ...movie, sources: [{ ...sources[0], downloadable: false }] }),
    );
    expect(badge()).toBeNull();
    const example = {
      ...sources[0],
      providerId: "example",
      downloadable: true,
    };
    rerender(
      card({ ...movie, availabilityProvider: "example", sources: [example] }),
    );
    expect(badge()).toBeVisible();
    rerender(
      card({ ...movie, sources: [{ ...example, releaseName: "Example.txt" }] }),
    );
    expect(badge()).toBeNull();
  });

  it("toggles the title's priority from the card", async () => {
    const user = userEvent.setup();
    const onPriority = vi.fn().mockResolvedValue("high");
    render(
      <TitleCard
        item={movie}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        playbackCheck={{ status: "ready" }}
        onPlay={vi.fn()}
        onPriority={onPriority}
        onAdd={vi.fn()}
      />,
    );

    const button = screen.getByRole("button", {
      name: "Set high priority for Example",
    });
    await user.click(button);
    expect(onPriority).toHaveBeenCalledWith(movie);
    expect(
      await screen.findByRole("button", {
        name: "Remove high priority from Example",
      }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("stops the searching animation when high priority is turned off", async () => {
    const user = userEvent.setup();
    const series: CatalogTitle = {
      ...movie,
      kind: "series",
      priority: "high",
      seriesSearchActive: true,
      seriesCoverage: {
        seasonsAvailable: 1,
        seasonsTotal: 2,
        episodesAvailable: 1,
        episodesTotal: 3,
        complete: false,
        nextEpisodeLabel: "S01 E01",
      },
    };
    const onPriority = vi.fn().mockResolvedValue("low");
    const { container } = render(
      <TitleCard
        item={series}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        playbackCheck={{ status: "ready" }}
        onPlay={vi.fn()}
        onPriority={onPriority}
        onAdd={vi.fn()}
      />,
    );
    const card = container.querySelector(".title-card")!;
    expect(card).toHaveClass("title-card--searching");
    await user.click(
      screen.getByRole("button", { name: "Remove high priority from Example" }),
    );
    expect(card).toHaveClass("title-card--searching");
    expect(
      await screen.findByRole("button", {
        name: "Set high priority for Example",
      }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("plays an unavailable episode on demand with the gray action", async () => {
    const user = userEvent.setup();
    const episode = { seasonNumber: 1, episodeNumber: 2 };
    const series = { ...movie, kind: "series" as const };
    const onPlay = vi.fn();
    render(
      <TitleCard
        item={series}
        episode={episode}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        playbackCheck={{ status: "failed", message: "Unavailable" }}
        onPlay={onPlay}
        onAdd={vi.fn()}
      />,
    );

    const play = screen.getByRole("button", { name: "Play" });
    expect(play).toHaveClass("button--play-unverified");
    await user.click(play);
    expect(onPlay).toHaveBeenCalledWith(series, episode);
  });

  it("identifies the saved episode even before its sources are rechecked", async () => {
    const resumeEpisode = { seasonNumber: 2, episodeNumber: 3 };
    const series: CatalogTitle = {
      ...movie,
      kind: "series",
      sources: [],
      progressPercent: 1,
      resumePositionSeconds: 30,
      resumeEpisode,
    };
    const onPlay = vi.fn();
    render(
      <TitleCard
        item={series}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlay={onPlay}
        onAdd={vi.fn()}
      />,
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Continue S02E03" }));
    expect(onPlay).toHaveBeenCalledWith(series, resumeEpisode);
  });

  it("opens and plays the episode attached to a search result", async () => {
    const user = userEvent.setup();
    const episode = { seasonNumber: 1, episodeNumber: 5 };
    const series: CatalogTitle = {
      ...movie,
      id: "sai:tmdb:series:42",
      kind: "series",
      title: "Naruto",
      resumeEpisode: { seasonNumber: 2, episodeNumber: 3 },
      resumePositionSeconds: 600,
      progressPercent: 20,
      availability: "partial",
      seriesCoverage: {
        seasonsAvailable: 1,
        seasonsTotal: 1,
        episodesAvailable: 1,
        episodesTotal: 5,
        complete: false,
        nextEpisodeLabel: "S01 E05",
      },
      sources: [
        {
          ...sources[0]!,
          seasonNumber: 1,
          episodeNumber: 5,
        },
      ],
    };
    const onOpen = vi.fn();
    const onPlay = vi.fn();
    render(
      <TitleCard
        item={series}
        episode={episode}
        episodeTitle="The Fifth Episode"
        episodeSynopsis="The fifth episode has its own story."
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        playbackCheck={{ status: "ready" }}
        onOpen={onOpen}
        onPlay={onPlay}
        onAdd={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "The Fifth Episode" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Naruto · S01E05")).toBeInTheDocument();
    expect(
      screen.getByText("The fifth episode has its own story."),
    ).toBeInTheDocument();
    expect(screen.queryByText("A movie.")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("20% watched")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(onPlay).toHaveBeenCalledWith(series, episode);
    await user.click(screen.getByRole("button", { name: "Details" }));
    expect(onOpen).toHaveBeenCalledWith(series, episode);
  });

  it("shows the source count without a source picker", async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn();
    render(
      <TitleCard
        item={movie}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        playbackCheck={{ status: "ready" }}
        onPlay={onPlay}
        onAdd={vi.fn()}
      />,
    );
    expect(screen.getByText("2 sources")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Downloadable" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "More sources for Example" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Play/i }));
    expect(onPlay).toHaveBeenLastCalledWith(movie);
  });

  it("marks a locally available title with a green saved icon", () => {
    render(
      <TitleCard
        item={{
          ...movie,
          sources: [
            ...sources,
            {
              ...sources[0]!,
              id: "c".repeat(32),
              providerId: "local-files",
              candidateId: "local-copy",
            },
          ],
        }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        onPlay={vi.fn()}
        onAdd={vi.fn()}
      />,
    );
    expect(screen.getByRole("img", { name: "Available offline" })).toHaveClass(
      "is-downloaded",
    );
    expect(
      screen
        .getByRole("img", { name: "Available offline" })
        .querySelector(".download-glyph__check"),
    ).not.toBeInTheDocument();
  });

  it("stacks at most three distinct stream providers and fades overflow", () => {
    const providers = ["webshare", "local-files", "ftp", "nas"];
    render(
      <TitleCard
        item={{
          ...movie,
          sources: providers.map((providerId, index) => ({
            ...sources[0]!,
            id: String(index + 1).repeat(32),
            providerId,
          })),
        }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        playbackCheck={{ status: "ready" }}
        onPlay={vi.fn()}
        onAdd={vi.fn()}
      />,
    );

    const origin = screen.getByRole("img", {
      name: "Sources: Webshare, Local files, FTP, and 1 more",
    });
    expect(origin).toHaveClass("source-origin--overflow");
    expect(origin.querySelectorAll("img")).toHaveLength(3);
    expect(origin.querySelectorAll("img")[0]).toHaveAttribute(
      "src",
      "/source-icons/webshare.svg",
    );
    expect(origin.querySelector(".source-origin__item--2")).toBeInTheDocument();
  });

  it("uses the metadata provider when no playable source is known", () => {
    render(
      <TitleCard
        item={{
          ...movie,
          availability: "unavailable",
          sources: [],
        }}
        preferences={DEFAULT_PLAYBACK_PREFERENCES}
        playbackEnabled={false}
        onPlay={vi.fn()}
        onAdd={vi.fn()}
      />,
    );
    const origin = screen.getByRole("img", { name: "Sources: TMDB" });
    expect(origin.querySelector("img")).toHaveAttribute(
      "src",
      "/source-icons/tmdb.svg",
    );
    fireEvent.error(origin.querySelector("img")!);
    expect(origin.querySelector("img")).toBeNull();
    expect(origin.querySelector("svg.source-icon")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(origin).toHaveAccessibleName("Sources: TMDB");
  });
});
