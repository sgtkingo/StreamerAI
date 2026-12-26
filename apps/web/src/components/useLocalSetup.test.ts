import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { StreamerApi } from "../api/client";
import { useLocalSetup } from "./useLocalSetup";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("retries lost telemetry after the tab becomes visible and clears only polling errors", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const getBuiltinInference = vi
    .fn()
    .mockResolvedValueOnce({ running: null })
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue({ running: "qwen3-8b" });
  const api = {
    getBuiltinInference,
    startAutoAgent: vi.fn().mockRejectedValue(Error("failed")),
  } as unknown as StreamerApi;
  const { result, unmount } = renderHook(() =>
    useLocalSetup(api, "default", vi.fn()),
  );
  const tick = async () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(12000);
    });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(result.current.status?.running).toBeNull();
  await tick();
  expect(result.current.error).toBeTruthy();
  hidden.mockReturnValue(true);
  await tick();
  expect(getBuiltinInference).toHaveBeenCalledTimes(2);
  hidden.mockReturnValue(false);
  await tick();
  expect(getBuiltinInference).toHaveBeenLastCalledWith(true);
  expect(result.current.status?.running).toBe("qwen3-8b");
  expect(result.current.error).toBe("");
  await act(async () => {
    await result.current.start();
  });
  await tick();
  expect(result.current.error).toBeTruthy();
  unmount();
  await tick();
  expect(getBuiltinInference).toHaveBeenCalledTimes(4);
});
