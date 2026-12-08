import { afterEach, describe, expect, it, vi } from "vitest";
import { openStreamerDatabase } from "@streamer-ai/database";
import type { StreamerContentProvider } from "../src/services/content-provider.js";
import { PreviewContentProvider } from "../src/services/content-provider.js";
import { StreamerCore } from "../src/services/streamer-core.js";

const databases: ReturnType<typeof openStreamerDatabase>[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

function setup() {
  const now = () => new Date("2026-09-27T12:00:00.000Z");
  const database = openStreamerDatabase({ filename: ":memory:", clock: now });
  databases.push(database);
  const preview = new PreviewContentProvider();
  const series = preview
    .bootstrapTitles()
    .find((item) => item.title === "Dark")!;
  const movie = preview
    .bootstrapTitles()
    .find((item) => item.title === "Before Sunrise")!;
  const getSeriesDetail = vi
    .fn()
    .mockResolvedValue({ status: "partial", seasons: [] });
  const checkPlayback = vi.fn();
  const forceSearchTitle = vi.fn();
  const provider: StreamerContentProvider = {
    id: "availability-test",
    mode: "live",
    bootstrapTitles: () => [series, movie],
    buildHome: (input) => preview.buildHome(input),
    discover: vi.fn(),
    getSeriesDetail,
    checkPlayback,
    forceSearchTitle,
  };
  return {
    core: new StreamerCore(database, now, provider),
    series,
    movie,
    getSeriesDetail,
    checkPlayback,
    forceSearchTitle,
  };
}

describe("on-demand availability", () => {
  it("uses local snapshots for Home, Library, movie detail and Favorite", async () => {
    const {
      core,
      series,
      movie,
      getSeriesDetail,
      checkPlayback,
      forceSearchTitle,
    } = setup();
    core.home("default");
    core.library("default");
    await core.titleDetail("default", movie.id);
    expect(core.toggleTitlePriority("default", series.id)).toBe("high");
    expect(core.toggleTitlePriority("default", movie.id)).toBe("high");
    expect(core.toggleTitlePriority("default", series.id)).toBe("low");
    expect(getSeriesDetail).not.toHaveBeenCalled();
    expect(checkPlayback).not.toHaveBeenCalled();
    expect(forceSearchTitle).not.toHaveBeenCalled();
  });

  it("passes the exact last played episode when warming a series", async () => {
    const { core, series, getSeriesDetail } = setup();
    await core.titleDetail("default", series.id, false, true);
    expect(getSeriesDetail).toHaveBeenLastCalledWith(
      "default",
      expect.objectContaining({ id: series.id }),
      false,
      true,
      undefined,
    );
    const watched = { seasonNumber: 1, episodeNumber: 10 };
    core.recordPlaybackStart("default", series.id, watched);
    expect(getSeriesDetail).toHaveBeenLastCalledWith(
      "default",
      expect.objectContaining({ id: series.id }),
      false,
      true,
      watched,
    );
    await core.titleDetail("default", series.id, false, true);
    expect(getSeriesDetail).toHaveBeenLastCalledWith(
      "default",
      expect.objectContaining({ id: series.id }),
      false,
      true,
      watched,
    );
  });
});
