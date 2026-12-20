import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError, type StreamerApi } from "../api/client";
import { CloudflareTunnelSetup } from "./CloudflareTunnelSetup";
import { ConnectionSettings } from "./ConnectionSettings";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

it("copies only the displayed digits and clears feedback when the code changes", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await showInvitation();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Copy server code" }));
  });
  expect(writeText).toHaveBeenCalledExactlyOnceWith("123456");
  expect(screen.getByText("Code copied")).toBeVisible();
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Generate a new code" }),
    );
  });
  expect(screen.queryByText("Code copied")).toBeNull();
  expect(screen.getByText("654321")).toBeVisible();
});

it("retries loading server settings and keeps discovery available without cloud pairing", async () => {
  const settings = {
    cloudAvailable: false,
    lanAvailable: true,
    lanVisible: true,
  };
  const api = {
    getServerConnectionSettings: vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(settings),
    setLanDiscovery: vi
      .fn()
      .mockResolvedValue({ ...settings, lanVisible: false }),
  };
  render(
    <ConnectionSettings api={api as unknown as StreamerApi} pairedAccess />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  const toggle = await screen.findByRole("switch", { checked: true });
  expect(
    screen.queryByRole("button", { name: "Show QR and server code" }),
  ).toBeNull();
  fireEvent.click(toggle);
  expect(await screen.findByRole("switch", { checked: false })).toBeEnabled();
  expect(api.setLanDiscovery).toHaveBeenCalledExactlyOnceWith(false);
});

it("enables the WARP prompt and retires the displayed code", async () => {
  const advertisedOrigin = "https://private.example.test:8445";
  const status = {
    available: true,
    canManage: true,
    requiresWarp: false,
    advertisedOrigin,
  };
  const settings = {
    cloudAvailable: true,
    cloudLinked: true,
    lanAvailable: true,
    lanVisible: true,
  };
  const api = {
    getCloudflareTunnel: vi.fn().mockResolvedValue(status),
    setWarpInvites: vi
      .fn()
      .mockResolvedValue({ ...status, requiresWarp: true }),
    getServerConnectionSettings: vi
      .fn()
      .mockResolvedValueOnce({
        ...settings,
        invitationOrigin: advertisedOrigin,
      })
      .mockResolvedValue({
        ...settings,
        requiresWarp: true,
        invitationOrigin: advertisedOrigin,
      }),
    publishConnectionInvite: vi.fn().mockResolvedValue({
      id: "first",
      code: "012345",
      expiresInMs: 300000,
      connectUrl: "https://cloud.example.test/connect",
      qrCodeDataUrl: "data:image/png;base64,AAAA",
    }),
  };
  render(
    <ConnectionSettings api={api as unknown as StreamerApi} pairedAccess />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Show QR and server code" }),
  );
  expect(await screen.findByText("012345")).toBeVisible();
  const toggle = screen.getByRole("switch", {
    name: "Use WARP for auto-connect",
  });
  fireEvent.click(toggle);
  expect(
    await screen.findByText("Cloudflare One (WARP) required"),
  ).toBeVisible();
  expect(api.setWarpInvites).toHaveBeenCalledWith(true);
  expect(toggle).toBeChecked();
  expect(screen.queryByText("012345")).toBeNull();
  expect(
    screen.getByRole("region", { name: "Pair a device" }),
  ).toHaveTextContent(advertisedOrigin);
});

it("loads, validates, saves and clears the optional team for WARP invitations", async () => {
  const status = {
    available: true,
    canManage: true,
    requiresWarp: true,
    advertisedOrigin: "https://private.example.test:8445",
  };
  const api = {
    getCloudflareTunnel: vi
      .fn()
      .mockResolvedValue({ ...status, warpTeam: "old-team" }),
    setWarpInvites: vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ...status, warpTeam: "home-1" })
      .mockResolvedValueOnce(status),
    getServerConnectionSettings: vi.fn().mockResolvedValue({
      cloudAvailable: true,
      cloudLinked: true,
      requiresWarp: true,
      warpTeam: "old-team",
      invitationOrigin: status.advertisedOrigin,
    }),
  };
  render(
    <ConnectionSettings api={api as unknown as StreamerApi} pairedAccess />,
  );
  const field = await screen.findByLabelText(/Team name for invitations/);
  const save = screen.getByRole("button", { name: "Save team" });
  expect(field).toHaveValue("old-team");
  expect(screen.getByText("old-team")).toBeVisible();
  expect(save).toBeDisabled();
  for (const invalid of ["-bad", "team.", "bad-", "a".repeat(64), "bad name"]) {
    fireEvent.change(field, { target: { value: invalid } });
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(save).toBeDisabled();
  }
  fireEvent.change(field, { target: { value: " HOME-1 " } });
  await act(async () => fireEvent.click(save));
  expect(screen.getByRole("alert")).toBeVisible();
  expect(field).toHaveValue("home-1");
  expect(api.getServerConnectionSettings).toHaveBeenCalledOnce();
  await act(async () => fireEvent.click(save));
  expect(api.setWarpInvites).toHaveBeenLastCalledWith(true, "home-1");
  expect(save).toBeDisabled();
  fireEvent.change(field, { target: { value: "" } });
  await act(async () => fireEvent.click(save));
  expect(api.setWarpInvites).toHaveBeenLastCalledWith(true, null);
  expect(save).toBeDisabled();
});

it("refreshes server checks independently and leaves the owner's team draft alone", async () => {
  vi.useFakeTimers();
  const status = {
    available: true,
    canManage: true,
    requiresWarp: true,
    advertisedOrigin: "https://private.example.test:8445",
  };
  const api = {
    getCloudflareTunnel: vi.fn().mockResolvedValue(status),
    getWarpHealth: vi
      .fn()
      .mockResolvedValueOnce({
        connectors: 2,
        ready: 2,
        gatewayVerified: true,
        suggestedTeam: "suggested",
      })
      .mockResolvedValueOnce({
        connectors: 2,
        ready: 1,
        gatewayVerified: true,
        suggestedTeam: "other",
      })
      .mockResolvedValueOnce({
        connectors: 1,
        ready: 0,
        gatewayVerified: false,
      })
      .mockRejectedValue(new Error("unavailable")),
    setWarpInvites: vi
      .fn()
      .mockResolvedValue({ ...status, warpTeam: "chosen" }),
  };
  vi.stubGlobal("streamerDesktop", { warp: vi.fn() });
  await act(async () => {
    render(<CloudflareTunnelSetup api={api as unknown as StreamerApi} />);
  });
  expect(screen.getByText("Local checks passed")).toBeVisible();
  expect(screen.getByText("WARP not checked")).toBeVisible();
  const input = screen.getByLabelText(/Team name for invitations/);
  expect(input).toHaveValue("suggested");
  expect(
    screen.getByText(/We found this team name in Cloudflare One/),
  ).toBeVisible();
  fireEvent.change(input, { target: { value: "chosen" } });
  for (const label of [
    "Some connectors offline",
    "Local connectors offline",
    "Server check unavailable",
  ]) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(screen.getByText(label)).toBeVisible();
    expect(input).toHaveValue("chosen");
  }
  expect(api.setWarpInvites).not.toHaveBeenCalled();
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Save team" })),
  );
  expect(api.setWarpInvites).toHaveBeenCalledExactlyOnceWith(true, "chosen");
  fireEvent.click(screen.getByRole("button", { name: "Devices" }));
  expect(screen.getByLabelText("Cloudflare team name")).toHaveValue("chosen");
});

it("imports a team from the desktop only on request and waits for Save team", async () => {
  const warpTeam = vi.fn().mockResolvedValue("desktop-team");
  vi.stubGlobal("streamerDesktop", { warpTeam });
  const api = {
    getCloudflareTunnel: vi.fn().mockResolvedValue({
      available: true,
      canManage: true,
      requiresWarp: true,
      advertisedOrigin: "https://private.example.test",
    }),
    setWarpInvites: vi.fn(),
  };
  render(<CloudflareTunnelSetup api={api as unknown as StreamerApi} />);
  const button = await screen.findByRole("button", {
    name: "Use team from this device",
  });
  expect(warpTeam).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(await screen.findByDisplayValue("desktop-team")).toBeVisible();
  expect(api.setWarpInvites).not.toHaveBeenCalled();
});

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
