import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError, type StreamerApi } from "../api/client";
import { ConnectionSettings } from "./ConnectionSettings";

afterEach(() => vi.useRealTimers());

async function showInvitation() {
  vi.useFakeTimers();
  const getServerConnectionSettings = vi.fn().mockResolvedValue({
    cloudAvailable: true,
    cloudLinked: true,
    invitationOrigin: "https://home.example.test",
    inviteId: "first",
    lanAvailable: true,
    lanVisible: true,
  });
  const value = {
    qrCodeDataUrl: "data:image/png;base64,AAAA",
    connectUrl: "https://cloud.example.test/connect",
    expiresInMs: 300_000,
  };
  const publishConnectionInvite = vi
    .fn()
    .mockResolvedValueOnce({ ...value, id: "first", code: "123456" })
    .mockResolvedValue({ ...value, id: "second", code: "654321" });
  const stopConnectionInvite = vi.fn().mockResolvedValue(undefined);
  const api = {
    getServerConnectionSettings,
    publishConnectionInvite,
    stopConnectionInvite,
  } as unknown as StreamerApi;
  await act(async () => {
    render(<ConnectionSettings api={api} pairedAccess />);
  });
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Show QR and server code" }),
    );
  });
  expect(screen.getByText("123456")).toBeVisible();
  return {
    getServerConnectionSettings,
    publishConnectionInvite,
    stopConnectionInvite,
  };
}

it("rotates the displayed invitation after five minutes and stops when the owner stops sharing", async () => {
  const { publishConnectionInvite, stopConnectionInvite } =
    await showInvitation();
  await act(async () => vi.advanceTimersByTimeAsync(300_000));
  expect(screen.getByText("654321")).toBeVisible();
  expect(publishConnectionInvite.mock.calls).toEqual([[undefined], ["first"]]);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Stop sharing" }));
  });
  expect(stopConnectionInvite).toHaveBeenCalledExactlyOnceWith("second");
  await act(async () => vi.advanceTimersByTimeAsync(300_000));
  expect(publishConnectionInvite).toHaveBeenCalledTimes(2);
});

it("hides a consumed invitation and stops its renewal timer", async () => {
  const { getServerConnectionSettings, publishConnectionInvite } =
    await showInvitation();
  getServerConnectionSettings.mockResolvedValue({ inviteId: null });
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(screen.queryByText("123456")).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(300_000));
  expect(publishConnectionInvite).toHaveBeenCalledOnce();
});

it("hides expired codes during an outage and retries automatic renewal", async () => {
  const { publishConnectionInvite } = await showInvitation();
  publishConnectionInvite.mockRejectedValueOnce(
    new ApiError("Cloud offline", 503),
  );
  await act(async () => vi.advanceTimersByTimeAsync(300_000));
  expect(screen.queryByText("123456")).toBeNull();
  expect(screen.getByRole("alert")).toBeVisible();
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(screen.getByText("654321")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("allows retrying cancellation without showing the old QR", async () => {
  const { stopConnectionInvite } = await showInvitation();
  stopConnectionInvite.mockRejectedValueOnce(new Error("offline"));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Stop sharing" }));
  });
  expect(screen.queryByText("123456")).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Retry cancellation" }));
  });
  expect(stopConnectionInvite.mock.calls).toEqual([["first"], ["first"]]);
  expect(screen.queryByRole("alert")).toBeNull();
});
