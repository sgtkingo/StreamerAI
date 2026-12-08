import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import type { CatalogTitle } from "@streamer-ai/contracts";
import { usePlaybackChecks } from "./usePlaybackChecks";

it("keeps playback outcomes isolated by title and episode", () => {
  const title = { id: "series-1", kind: "series" } as CatalogTitle;
  const first = { seasonNumber: 1, episodeNumber: 1 };
  const next = { seasonNumber: 2, episodeNumber: 3 };
  const { result } = renderHook(usePlaybackChecks);
  expect(result.current.stateFor(title, first)).toBeUndefined();
  act(() => result.current.markFailed(title, "Unavailable", first));
  act(() => result.current.markReady(title, next));
  expect(result.current.stateFor(title, first)).toEqual({
    status: "failed",
    message: "Unavailable",
  });
  expect(result.current.stateFor(title, next)).toEqual({ status: "ready" });
  act(() => result.current.markReady(title, first));
  expect(result.current.stateFor(title, first)).toEqual({ status: "ready" });
});
