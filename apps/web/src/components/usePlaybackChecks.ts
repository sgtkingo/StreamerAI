import { useState } from "react";
import type { CatalogTitle, EpisodeSelection } from "@streamer-ai/contracts";

export type PlaybackCheckState =
  | { status: "ready"; audioLanguages?: string[]; subtitleLanguages?: string[] }
  | { status: "failed"; message: string };

function checkKey(title: CatalogTitle, episode?: EpisodeSelection): string {
  if (title.kind !== "series") return title.id;
  const selected = episode ??
    title.resumeEpisode ?? { seasonNumber: 1, episodeNumber: 1 };
  return `${title.id}:s${selected.seasonNumber}e${selected.episodeNumber}`;
}

/** Keep the outcome of an actual playback attempt until the page is left. */
export function usePlaybackChecks() {
  const [states, setStates] = useState<Map<string, PlaybackCheckState>>(
    () => new Map(),
  );
  const setStatus = (
    title: CatalogTitle,
    state: PlaybackCheckState,
    episode?: EpisodeSelection,
  ) =>
    setStates((previous) =>
      new Map(previous).set(checkKey(title, episode), state),
    );

  return {
    markReady: (title: CatalogTitle, episode?: EpisodeSelection) =>
      setStatus(title, { status: "ready" }, episode),
    markFailed: (
      title: CatalogTitle,
      message: string,
      episode?: EpisodeSelection,
    ) => setStatus(title, { status: "failed", message }, episode),
    stateFor: (title: CatalogTitle, episode?: EpisodeSelection) =>
      states.get(checkKey(title, episode)),
  };
}
