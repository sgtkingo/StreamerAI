import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import { connectionInterrupted } from "../connection-recovery";
import { ConnectionRecovery } from "./ConnectionRecovery";

const identity = () =>
  Response.json({ protocol: "streamerai-discovery", version: 1 });
const interrupted = () =>
  window.dispatchEvent(new Event(connectionInterrupted));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("server connection recovery", () => {
  it("retries a tunnel outage without resubmitting the failed request", async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("Cloudflare error 1033", { status: 530 }),
      )
      .mockResolvedValueOnce(
        new Response("Cloudflare error 1033", { status: 530 }),
      )
      .mockResolvedValueOnce(identity());
    vi.stubGlobal("fetch", fetch);
    const onRecovered = vi.fn();
    render(<ConnectionRecovery onRecovered={onRecovered} />);

    expect(fetch).not.toHaveBeenCalled();
    await act(async () => {
      await expect(apiClient.lockProfile!("viewer")).rejects.toThrow();
    });
    expect(screen.getByText("Reconnecting to your home server")).toBeVisible();
    expect(
      screen
        .getByLabelText("Server connection")
        .querySelector('[data-icon="offline"]'),
    ).toHaveAttribute("aria-hidden", "true");
    act(interrupted);
    expect(fetch).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(onRecovered).toHaveBeenCalledOnce();
    expect(screen.getByText("Connection restored")).toBeVisible();
    expect(
      screen
        .getByLabelText("Server connection")
        .querySelector('[data-icon="success"]'),
    ).toHaveAttribute("aria-hidden", "true");
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/profiles/viewer/lock",
      "/api/v1/installation/discovery",
      "/api/v1/installation/discovery",
    ]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      fetch.mockResolvedValueOnce(identity());
      interrupted();
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(onRecovered).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("Server connection")).toBeNull();
  });

  it("explains a denied gateway request and retries on demand without leaving a timer after recovery", async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(identity());
    vi.stubGlobal("fetch", fetch);
    const onRecovered = vi.fn();
    render(<ConnectionRecovery onRecovered={onRecovered} />);

    await act(async () => {
      await expect(apiClient.getInstallationStatus!()).rejects.toThrow();
    });
    expect(
      screen.getByText(/Cloudflare One Client is connected/),
    ).toBeVisible();
    expect(
      screen
        .getByLabelText("Server connection")
        .querySelector('[data-icon="lock"]'),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(onRecovered).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("keeps application errors separate from tunnel outages", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: { code: "PROVIDER_UNAVAILABLE" } },
          { status: 503 },
        ),
      );
    vi.stubGlobal("fetch", fetch);
    render(<ConnectionRecovery onRecovered={vi.fn()} />);
    await act(async () => {
      await expect(apiClient.getInstallationStatus!()).rejects.toThrow();
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("Server connection")).toBeNull();
  });
});
