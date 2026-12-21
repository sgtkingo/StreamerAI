import { openStreamerDatabase } from "@streamer-ai/database";
import { expect, it } from "vitest";
import { StreamerCore } from "../src/services/streamer-core.js";

it("keeps the most recent unfinished episode and its position per profile", async () => {
  let time = Date.parse("2026-10-04T08:00:00Z");
  const now = () => new Date(time);
  const database = openStreamerDatabase({ filename: ":memory:", clock: now });
  try {
    const core = new StreamerCore(database, now);
    database.profiles.create({
      id: "other",
      name: "Other",
      locale: "en",
      preferences: {},
    });
    const series = database.titles
      .list()
      .find((item) => item.kind === "series")!;
    const first = { seasonNumber: 1, episodeNumber: 5 };
    const latest = { seasonNumber: 2, episodeNumber: 3 };
    core.recordPlaybackStart("default", series.id, first);
    core.recordPlaybackProgress("default", series.id, 40, 1200, 3000, first);
    time += 60_000;
    core.recordPlaybackStart("default", series.id, latest);
    core.recordPlaybackProgress("default", series.id, 1, 30, 3000, latest);
    time += 60_000;
    core.recordPlaybackStart("other", series.id, first);
    core.recordPlaybackProgress("other", series.id, 25, 750, 3000, first);

    const reopened = new StreamerCore(database, now);
    const expected = {
      resumeEpisode: latest,
      resumePositionSeconds: 30,
      progressPercent: 1,
    };
    expect(reopened.library("default").items[0]?.title).toMatchObject(expected);
    expect(
      (await reopened.titleDetail("default", series.id)).title,
    ).toMatchObject(expected);
    expect(
      reopened
        .home("default")
        .sections.find((section) => section.id === "continue-watching")
        ?.items[0],
    ).toMatchObject(expected);
    expect(reopened.library("other").items[0]?.title).toMatchObject({
      resumeEpisode: first,
      resumePositionSeconds: 750,
      progressPercent: 25,
    });
    reopened.recordPlaybackProgress("other", series.id, 95, 2850, 3000, first);
    expect(reopened.library("other").items[0]?.title.resumeEpisode).toBeNull();

    const movie = database.titles.list().find((item) => item.kind === "movie")!;
    reopened.recordPlaybackProgress("default", movie.id, 1, 60, 6000);
    expect(
      (await reopened.titleDetail("default", movie.id)).title
        .resumePositionSeconds,
    ).toBeNull();
  } finally {
    database.close();
  }
});
