import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WarpConnectionStatus } from "./WarpConnectionStatus";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps the PC connection separate from the server address and refreshes it", async () => {
  vi.useFakeTimers();
  const warpStatus = vi
    .fn()
    .mockResolvedValueOnce("disconnected")
    .mockResolvedValueOnce("connected")
    .mockRejectedValue(new Error("offline"));
  vi.stubGlobal("streamerDesktop", { warpStatus });
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  await act(async () => {
    render(<WarpConnectionStatus addressStatus="HTTPS address set" />);
  });
  expect(screen.getByText("WARP disconnected")).toHaveClass(
    "admin-status--warning",
  );
  expect(screen.getByText(/HTTPS address set/)).toBeVisible();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20000);
  });
  expect(screen.getByText("WARP connected")).toHaveClass(
    "admin-status--success",
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
  });
  expect(screen.getByText("WARP status unknown")).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  ["warp=on", "WARP detected"],
  ["warp=off", "WARP not detected"],
  ["invalid response", "WARP status unknown"],
])(
  "checks a browser route only on demand and expires the result (%s)",
  async (trace, label) => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response("fl=test\r\n" + trace + "\r\n"));
    vi.stubGlobal("fetch", fetcher);
    render(<WarpConnectionStatus addressStatus="HTTPS address set" />);
    expect(screen.getByText("WARP not checked")).toBeVisible();
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Check WARP" }));
    });
    expect(fetcher).toHaveBeenCalledWith(
      "https://www.cloudflare.com/cdn-cgi/trace",
      expect.objectContaining({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
      }),
    );
    expect(screen.getByText(label)).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(screen.getByText("WARP not checked")).toBeVisible();
    expect(fetcher).toHaveBeenCalledOnce();
  },
);
