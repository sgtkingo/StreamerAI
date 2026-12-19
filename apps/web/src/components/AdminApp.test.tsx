import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import {
  DEFAULT_PLAYBACK_PREFERENCES,
  ViewerProfileSchema,
} from "@streamer-ai/contracts";
import type { AuthStatus, StreamerApi } from "../api/client";
import { AdminApp } from "./AdminApp";
import { saveBeforeUpdate } from "./updateSave";

vi.mock("./AccountSettings", () => ({
  AccountSettings: ({ section }: { section: string }) => (
    <h2>{section === "cloud" ? "Cloud management" : "Household account"}</h2>
  ),
}));
vi.mock("./AccountSecurity", () => ({
  AccountSecurity: () => <h2>Household security</h2>,
}));
vi.mock("./IntegrationManager", () => ({ IntegrationManager: () => null }));
vi.mock("./AgentBackendSettings", () => ({ AgentBackendSettings: () => null }));
vi.mock("./SupportPanel", () => ({
  SupportPanel: () => <section id="settings-support">Report form</section>,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});
const profile = ViewerProfileSchema.parse({
  id: "alex",
  name: "Alex",
  locale: "en",
  onboardingComplete: true,
  genres: [],
  prompt: "",
  playback: DEFAULT_PLAYBACK_PREFERENCES,
  pinEnabled: true,
});
const owner = {
  enabled: true,
  claimed: true,
  paired: true,
  role: "owner" as const,
  householdReady: true,
  cloudConfigured: true,
};
const ready: AuthStatus = {
  enabled: true,
  authenticated: true,
  cloudConfigured: true,
  householdReady: true,
  account: { id: "home", name: "Home", email: null, cloudLinked: false },
};
function apiWith(status = ready) {
  return {
    getInstallationStatus: vi.fn().mockResolvedValue(owner),
    getAuthStatus: vi.fn().mockResolvedValue(status),
    getProfiles: vi.fn().mockResolvedValue({ items: [profile], limit: 5 }),
    startLocalSession: vi.fn().mockResolvedValue({}),
    setupMasterPin: vi.fn().mockResolvedValue({ ok: true }),
  } as unknown as StreamerApi;
}

const privateStatus = {
  available: true,
  canManage: true,
  advertisedOrigin: "https://cinema.example.com:8445",
  advertisedConnectionLink:
    "streamerai://connect?url=https%3A%2F%2Fcinema.example.com%3A8445&serverId=home",
};

async function openCloudflareGuide(api: StreamerApi) {
  window.history.replaceState({}, "", "/admin?tab=connection");
  render(<AdminApp api={api} />);
  return within(
    await screen.findByRole("region", { name: "Cloudflare One (WARP)" }),
  );
}

it("saves household harness switches and restores only their defaults", async () => {
  const user = userEvent.setup();
  const api = apiWith();
  const defaults = {
    wikipedia: true,
    parseFilters: true,
    retrySuggestions: true,
    playbackFallback: true,
  };
  api.getHarnessSettings = vi
    .fn()
    .mockResolvedValue({ ...defaults, parseFilters: false });
  api.saveHarnessSettings = vi.fn(async (value) => value);
  window.history.replaceState({}, "", "/admin?tab=services");
  render(<AdminApp api={api} />);
  const panel = within(await screen.findByRole("region", { name: "Harness" }));
  const wiki = await panel.findByRole("checkbox", { name: /Search Wikipedia/ });
  expect(wiki).toBeChecked();
  expect(
    panel.getByRole("checkbox", { name: /Interpret search filters/ }),
  ).not.toBeChecked();
  await user.click(wiki);
  expect(api.saveHarnessSettings).toHaveBeenCalledWith({
    ...defaults,
    parseFilters: false,
    wikipedia: false,
  });
  expect(wiki).not.toBeChecked();
  const reset = panel.getByRole("button", { name: "Restore defaults" });
  vi.mocked(api.saveHarnessSettings).mockRejectedValueOnce(
    new Error("offline"),
  );
  await user.click(reset);
  expect(await panel.findByRole("alert")).toBeVisible();
  expect(wiki).not.toBeChecked();
  await user.click(reset);
  expect(api.saveHarnessSettings).toHaveBeenLastCalledWith(defaults);
  expect(await panel.findByText("Harness defaults restored.")).toBeVisible();
  expect(panel.getAllByRole("checkbox", { checked: true })).toHaveLength(4);
});

it("moves WARP setup to Connection and waits for an explicit install or sign-in action", async () => {
  const user = userEvent.setup();
  const api = apiWith();
  api.getCloudflareTunnel = vi.fn().mockResolvedValue(privateStatus);
  const warp = vi.fn().mockResolvedValue("started");
  vi.stubGlobal("streamerDesktop", { warp });
  window.history.replaceState({}, "", "/admin?tab=services");
  render(<AdminApp api={api} />);
  await user.click(await screen.findByRole("button", { name: "Connection" }));
  expect(window.location.search).toContain("tab=connection");
  const guide = within(
    await screen.findByRole("region", { name: "Cloudflare One (WARP)" }),
  );
  await user.click(guide.getByRole("button", { name: "Devices" }));
  expect(warp).not.toHaveBeenCalled();
  await user.click(
    guide.getByRole("button", { name: "Install Cloudflare One on this PC" }),
  );
  expect(warp).toHaveBeenCalledWith("install", undefined);
  const signIn = guide.getByRole("button", {
    name: "Start Cloudflare sign-in",
  });
  expect(signIn).toBeDisabled();
  await user.type(guide.getByLabelText("Cloudflare team name"), "example-team");
  await user.click(signIn);
  expect(warp).toHaveBeenCalledWith("enroll", "example-team");
});
it("offers Cloudflare One Agent for the saved team on iPadOS desktop Safari", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("navigator", {
    userAgent: "Macintosh Safari",
    maxTouchPoints: 5,
  });
  const api = apiWith();
  api.getCloudflareTunnel = vi.fn().mockResolvedValue({
    ...privateStatus,
    requiresWarp: true,
    warpTeam: "family-1",
  });
  const guide = await openCloudflareGuide(api);
  await user.click(guide.getByRole("button", { name: "Devices" }));
  expect(
    guide.getByRole("link", { name: "Open Cloudflare One Agent" }),
  ).toHaveAttribute(
    "href",
    "cf1app://oneapp.cloudflare.com/team?name=family-1",
  );
  expect(
    guide.getByRole("link", { name: "Download on the App Store" }),
  ).toHaveAttribute("href", "https://apps.apple.com/app/id6443476492");
});

it("guides private WARP setup and shares the advertised address without a public Access app", async () => {
  const user = userEvent.setup();
  const clipboard = vi.spyOn(navigator.clipboard, "writeText");
  const api = apiWith();
  api.getCloudflareTunnel = vi.fn().mockResolvedValue(privateStatus);
  const service = await openCloudflareGuide(api);
  expect(service.getByRole("button", { name: "Server" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  await user.click(service.getByRole("button", { name: "Next" }));
  expect(
    service.getByRole("heading", { name: "Connect your server" }),
  ).toHaveFocus();
  await user.click(service.getByRole("button", { name: "Gateway" }));
  expect(service.getByText("TCP 8445")).toBeVisible();
  await user.click(service.getByRole("button", { name: "Route" }));
  expect(service.getByText("10.20.30.40/32")).toBeVisible();
  await user.click(service.getByRole("button", { name: "DNS" }));
  expect(service.getByText("Override")).toBeVisible();
  await user.click(service.getByRole("button", { name: "Devices" }));
  expect(
    service.getByRole("link", {
      name: "Cloudflare device enrollment permissions",
    }),
  ).toBeVisible();
  expect(service.queryByLabelText("Application audience (AUD)")).toBeNull();
  expect(service.getByLabelText("Advertised HTTPS address")).toHaveValue(
    privateStatus.advertisedOrigin,
  );
  expect(service.getByLabelText("StreamerAI connection link")).toHaveValue(
    privateStatus.advertisedConnectionLink,
  );
  await user.click(service.getByRole("button", { name: "Copy address" }));
  expect(clipboard).toHaveBeenCalledWith(privateStatus.advertisedOrigin);
  clipboard.mockRejectedValueOnce(new Error("Clipboard unavailable"));
  await user.click(service.getByRole("button", { name: "Copy link" }));
  expect(clipboard).toHaveBeenCalledWith(
    privateStatus.advertisedConnectionLink,
  );
  expect(service.getByLabelText("StreamerAI connection link")).toHaveFocus();
  expect(service.getByText("Copy the selected value manually.")).toBeVisible();
  clipboard.mockRestore();
});

it("shows only an example setting until the server advertises an HTTPS address", async () => {
  const api = apiWith();
  api.getCloudflareTunnel = vi.fn().mockResolvedValue({
    ...privateStatus,
    advertisedOrigin: null,
    advertisedConnectionLink: null,
  });
  const service = await openCloudflareGuide(api);
  expect(await service.findByLabelText("Example server setting")).toHaveValue(
    "STREAMERAI_ADVERTISE_URL=https://cinema.example.com:8445",
  );
  expect(service.queryByRole("button", { name: "Copy link" })).toBeNull();
  expect(
    service.queryByText("Previous public Cloudflare Access settings"),
  ).toBeNull();
});

it("does not render a public route even if an older server returns it", async () => {
  const api = apiWith();
  api.getCloudflareTunnel = vi.fn().mockResolvedValue({
    ...privateStatus,
    config: { origin: "https://retired.example.com" },
    connectionLink: "streamerai://connect?url=retired",
  });
  const service = await openCloudflareGuide(api);
  expect(await service.findByLabelText("Advertised HTTPS address")).toHaveValue(
    privateStatus.advertisedOrigin,
  );
  expect(
    service.queryByText("Previous public Cloudflare Access settings"),
  ).toBeNull();
  expect(service.queryByLabelText("Public HTTPS address")).toBeNull();
});

it("opens the household setup for a new household and administration after it", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ devices: [] })),
  );
  const api = apiWith();
  api.getInstallationStatus = vi
    .fn()
    .mockResolvedValue({ ...owner, adminOnboardingPending: true });
  api.setAdminOnboarding = vi
    .fn()
    .mockResolvedValue({ adminOnboardingPending: false });
  render(<AdminApp api={api} />);
  expect(
    await screen.findByRole("heading", { name: /Your home server/ }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Finish later" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Go to administration" }),
  );
  expect(
    await screen.findByRole("heading", { level: 1, name: "Household" }),
  ).toBeVisible();
  expect(api.setAdminOnboarding).toHaveBeenCalledWith("complete");
  sessionStorage.clear();
});

it("autosaves the household name without reopening administration before an update", async () => {
  const api = apiWith();
  api.renameHousehold = vi
    .fn()
    .mockResolvedValue({ householdId: "home", name: "Saved on update" });
  render(<AdminApp api={api} />);
  fireEvent.change(await screen.findByLabelText("Household name"), {
    target: { value: "Saved on update" },
  });
  await act(async () => saveBeforeUpdate());
  expect(api.renameHousehold).toHaveBeenCalledWith("Saved on update");
  expect(api.getInstallationStatus).toHaveBeenCalledOnce();
  expect(
    screen.getByRole("button", { name: "Save household name" }),
  ).toBeDisabled();
});

it("approves a device on Connection and links both device access pages", async () => {
  window.history.replaceState({}, "", "/admin?tab=connection");
  let approved = false;
  const api = apiWith();
  api.getServerConnectionSettings = vi.fn().mockResolvedValue({
    cloudAvailable: true,
    cloudLinked: true,
    lanAvailable: true,
    lanVisible: true,
    invitationOrigin: "https://home.example.test",
  });
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (path.endsWith("/installation/status")) return Response.json(owner);
    if (path.endsWith("/installation/devices"))
      return Response.json({
        devices: [],
        pending: approved ? [] : [{ id: "p1", name: "Living room TV" }],
      });
    if (path.endsWith("/installation/decision")) {
      expect(JSON.parse(String(options?.body))).toEqual({
        requestId: "p1",
        code: "012345",
        approve: true,
      });
      approved = true;
      return Response.json({ status: "approved" });
    }
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetcher);
  render(<AdminApp api={api} />);
  const input = await screen.findByLabelText(
    "Code shown on the requesting device",
  );
  expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  fireEvent.change(input, { target: { value: "012345" } });
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(await screen.findByText("Living room TV was approved.")).toBeVisible();
  expect(window.location.search).toBe("?tab=connection");
  fireEvent.click(screen.getByRole("button", { name: "Manage devices" }));
  expect(window.location.search).toBe("?tab=devices");
  fireEvent.click(screen.getByRole("button", { name: "Pair a device" }));
  expect(window.location.search).toBe("?tab=connection");
});

it("removes the one-time pairing URL after approval even if the device list cannot refresh", async () => {
  window.history.replaceState({}, "", "/admin/pair?code=123456");
  let decided = false;
  const fetcher = vi.fn(async (path: string) => {
    if (path.endsWith("/installation/status")) return Response.json(owner);
    if (path.endsWith("/installation/decision")) {
      decided = true;
      return Response.json({ status: "approved" });
    }
    if (path.endsWith("/installation/devices"))
      return decided
        ? Response.json({ error: {} }, { status: 503 })
        : Response.json({
            devices: [],
            pending: [{ id: "p1", name: "Living room TV", code: "123456" }],
          });
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetcher);
  render(<AdminApp api={apiWith()} />);
  expect(await screen.findByDisplayValue("123456")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(window.location.pathname).toBe("/admin"));
  expect(window.location.search).toBe("?tab=devices");
  expect(await screen.findByRole("alert")).toBeVisible();
});

it("does not discard a pairing link when approving a different request or when the decision fails", async () => {
  window.history.replaceState({}, "", "/admin/pair?code=123456");
  let requests = [
    { id: "p1", name: "First TV", code: "123456" },
    { id: "p2", name: "Second TV", code: "654321" },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith("/installation/status")) return Response.json(owner);
      if (path.endsWith("/installation/devices"))
        return Response.json({ devices: [], pending: requests });
      if (path.endsWith("/installation/decision")) {
        const input = JSON.parse(String(init?.body)) as { requestId: string };
        if (input.requestId === "p1")
          return Response.json(
            { error: { code: "CODE_MISMATCH" } },
            { status: 403 },
          );
        requests = requests.filter((item) => item.id !== input.requestId);
        return Response.json({ status: "approved" });
      }
      throw new Error("Unexpected request");
    }),
  );
  render(<AdminApp api={apiWith()} />);
  const second = await screen.findByText("Second TV");
  const card = second.closest<HTMLElement>(".admin-pairing-request")!;
  fireEvent.change(
    within(card).getByLabelText("Code shown on the requesting device"),
    { target: { value: "654321" } },
  );
  fireEvent.click(within(card).getByRole("button", { name: "Approve" }));
  await waitFor(() =>
    expect(screen.queryByText("Second TV")).not.toBeInTheDocument(),
  );
  expect(window.location.pathname + window.location.search).toBe(
    "/admin/pair?code=123456",
  );
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  await screen.findByRole("alert");
  expect(window.location.pathname + window.location.search).toBe(
    "/admin/pair?code=123456",
  );
});

it("retires an old pairing link once the server confirms no matching request exists", async () => {
  window.history.replaceState({}, "", "/admin/pair?code=123456");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) =>
      path.endsWith("/installation/status")
        ? Response.json(owner)
        : Response.json({ devices: [], pending: [] }),
    ),
  );
  render(<AdminApp api={apiWith()} />);
  expect(
    await screen.findByText(
      "This pairing request is no longer waiting for approval.",
    ),
  ).toBeVisible();
  expect(window.location.pathname + window.location.search).toBe(
    "/admin?tab=devices",
  );
});

it("preserves a service link through owner login and clears it on navigation", async () => {
  const api = apiWith();
  vi.mocked(api.getInstallationStatus!).mockResolvedValueOnce({
    ...owner,
    paired: false,
    role: null,
  });
  api.authorizeInstallation = vi.fn().mockResolvedValue({});
  api.getPlugins = vi.fn().mockResolvedValue({
    repositories: [],
    available: [],
    installed: [],
  });
  api.managePlugin = vi.fn();
  const link = "/admin?tab=services&plugin=sample&repo=official&version=1.0.0";
  window.history.replaceState({}, "", link);
  render(<AdminApp api={api} />);
  const pin = await screen.findByLabelText("Household Master PIN");
  expect(api.getPlugins).not.toHaveBeenCalled();
  fireEvent.change(pin, { target: { value: "01234567" } });
  fireEvent.click(screen.getByRole("button", { name: "Open administration" }));
  expect(
    await screen.findByRole("tab", { name: "Marketplace", selected: true }),
  ).toBeVisible();
  expect(await screen.findByText(/This release is missing/)).toBeVisible();
  expect(window.location.pathname + window.location.search).toBe(link);
  expect(api.managePlugin).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cloud" }));
  expect(window.location.search).toBe("?tab=cloud");
});

it("drops the pairing route when the owner navigates to another section", async () => {
  window.history.replaceState({}, "", "/admin/pair?code=123456");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) =>
      path.endsWith("/installation/status")
        ? Response.json(owner)
        : Response.json({
            devices: [],
            pending: [{ id: "p1", name: "TV", code: "123456" }],
          }),
    ),
  );
  render(<AdminApp api={apiWith()} />);
  await screen.findByDisplayValue("123456");
  fireEvent.click(screen.getByRole("button", { name: "Cloud" }));
  expect(window.location.pathname + window.location.search).toBe(
    "/admin?tab=cloud",
  );
});

it("shows cloud management on its own page", async () => {
  render(<AdminApp api={apiWith()} />);
  expect(
    await screen.findByRole("heading", { name: "Household account" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "Cloud management" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cloud" }));
  expect(
    screen.getByRole("heading", { name: "Cloud management" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "Household account" }),
  ).not.toBeInTheDocument();
});

it("returns an expired browser to household authorization without reopening setup", async () => {
  const api = apiWith();
  render(<AdminApp api={api} />);
  await screen.findByRole("heading", { name: "Household account" });
  vi.mocked(api.getInstallationStatus!).mockResolvedValue({
    ...owner,
    paired: false,
    role: null,
  });
  fireEvent(window, new Event("streamer:auth-required"));
  expect(
    await screen.findByText(
      "Enter this household's Master PIN to administer this server.",
    ),
  ).toBeVisible();
  expect(api.getProfiles).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByRole("heading", { name: "Set up your household" }),
  ).not.toBeInTheDocument();
});

it("opens the report form from the administration header", async () => {
  render(<AdminApp api={apiWith()} />);
  const report = await screen.findByRole("button", { name: "Report a bug" });
  expect(report.closest("header")).toContainElement(
    screen.getByRole("link", { name: /Open player/ }),
  );
  fireEvent.click(report);
  expect(screen.getByText("Report form")).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "Frequently asked questions" }),
  ).toBeVisible();
});

it("groups household backups and their schedule on the Backups page", async () => {
  const api = apiWith();
  api.getBackupSchedule = vi.fn().mockResolvedValue({
    enabled: true,
    intervalMinutes: 1440,
    cloudEnabled: true,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) =>
      Response.json(
        path.includes("installation/status")
          ? owner
          : { cloudConfigured: false },
      ),
    ),
  );
  render(<AdminApp api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: "Backups" }));
  expect(
    await screen.findByRole("heading", { name: "Household backups" }),
  ).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "Automatic backup schedule" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Security" }));
  expect(
    screen.getByRole("heading", { name: "Household security" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "Automatic backup schedule" }),
  ).not.toBeInTheDocument();
});

it("creates a household in administration and asks for its PIN once", async () => {
  let started = false,
    created = false,
    setupAuthorized = false;
  const api = apiWith();
  api.getInstallationStatus = vi.fn().mockImplementation(async () => ({
    ...owner,
    claimed: created,
    paired: created,
    role: created ? "owner" : null,
    householdReady: created,
    setupAvailable: !created,
    setupAuthorized: !created && setupAuthorized,
  }));
  api.beginHouseholdSetup = vi.fn().mockImplementation(async () => {
    setupAuthorized = true;
    return { setupAuthorized: true };
  });
  vi.mocked(api.getAuthStatus!).mockImplementation(async () => ({
    ...ready,
    householdReady: created,
    householdSetupStarted: started,
    masterPinSetupRequired: !created,
  }));
  api.startLocalSession = vi.fn().mockImplementation(async () => {
    started = true;
    return {};
  });
  api.setupMasterPin = vi.fn().mockImplementation(async () => {
    created = true;
    return { ok: true };
  });
  render(
    <StrictMode>
      <AdminApp api={api} />
    </StrictMode>,
  );
  expect(
    await screen.findByRole("heading", { name: "Set up your household" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Import a backup" })).toBeVisible();
  expect(screen.queryByLabelText("One-time setup key")).not.toBeInTheDocument();
  expect(api.beginHouseholdSetup).toHaveBeenCalledOnce();
  expect(api.setupMasterPin).not.toHaveBeenCalled();
  fireEvent.click(
    await screen.findByRole("button", { name: "Create a household" }),
  );
  const pin = await screen.findByLabelText("Master PIN (8 digits)");
  fireEvent.change(pin, { target: { value: "01234567" } });
  fireEvent.change(screen.getByLabelText("Confirm Master PIN"), {
    target: { value: "01234567" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Master PIN" }));
  expect(
    await screen.findByRole("heading", { name: "Household account" }),
  ).toBeVisible();
  expect(api.setupMasterPin).toHaveBeenCalledOnce();
  expect(api.setupMasterPin).toHaveBeenCalledWith("01234567", "01234567");
});

it("loads an existing cloud household for import and asks for its existing PIN", async () => {
  const api = apiWith({
    ...ready,
    householdReady: false,
    householdRestoreRequired: true,
    masterPinSetupRequired: false,
  });
  const backup = { format: "streamerai-master-pin-household", version: 1 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path.endsWith("installation/status")) return Response.json(owner);
      if (path.endsWith("/cloud"))
        return Response.json({ revision: 4, envelope: backup });
      return Response.json({ cloudConfigured: true });
    }),
  );
  render(<AdminApp api={api} />);
  expect(
    await screen.findByRole("heading", {
      name: "Restore your cloud household",
    }),
  ).toBeVisible();
  const input = await screen.findByLabelText("Master PIN for this backup");
  expect(
    input.closest(".digit-slots")?.querySelectorAll(".digit-slots__cell"),
  ).toHaveLength(8);
  expect(screen.queryByLabelText("Confirm Master PIN")).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText("Encrypted household file"),
  ).not.toBeInTheDocument();
  expect(api.setupMasterPin).not.toHaveBeenCalled();
});

it("asks for the existing household PIN after cloud sign-in and exposes recovery", async () => {
  const api = apiWith({
    ...ready,
    householdReady: false,
    householdSetupStarted: false,
    householdPinRequired: true,
    account: { id: "home", name: "Home", email: null, cloudLinked: true },
  });
  api.verifyMasterPin = vi.fn().mockResolvedValue(undefined);
  render(<AdminApp api={api} />);
  const input = await screen.findByLabelText("Current Master PIN");
  expect(screen.getByRole("link", { name: "Forgot PIN?" })).toHaveAttribute(
    "href",
    "/admin/recover",
  );
  expect(api.setupMasterPin).not.toHaveBeenCalled();
  expect(
    input.closest(".digit-slots")?.querySelectorAll(".digit-slots__cell"),
  ).toHaveLength(8);
});

it("requires owner authorization before showing administration", async () => {
  const api = apiWith();
  let authorized = false;
  api.getInstallationStatus = vi.fn().mockImplementation(async () => ({
    ...owner,
    paired: authorized,
    role: authorized ? "owner" : null,
  }));
  api.authorizeInstallation = vi.fn().mockImplementation(async () => {
    authorized = true;
    return { ok: true };
  });
  render(<AdminApp api={api} />);
  const pin = await screen.findByLabelText("Household Master PIN");
  expect(api.getProfiles).not.toHaveBeenCalled();
  fireEvent.change(pin, { target: { value: "01234567" } });
  fireEvent.click(screen.getByRole("button", { name: "Open administration" }));
  expect(
    await screen.findByRole("heading", { name: "Household account" }),
  ).toBeVisible();
  expect(api.authorizeInstallation).toHaveBeenCalledWith({
    masterPin: "01234567",
    deviceName: "Home browser",
    admin: true,
  });
});

it("resets a profile PIN locally and saves the backup schedule", async () => {
  const api = apiWith();
  api.resetProfilePin = vi.fn().mockResolvedValue({ ok: true });
  api.getBackupSchedule = vi.fn().mockResolvedValue({
    enabled: true,
    intervalMinutes: 1440,
    cloudEnabled: false,
  });
  api.saveBackupSchedule = vi.fn().mockImplementation(async (value) => value);
  render(<AdminApp api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Profiles$/ }));
  expect(screen.queryByLabelText("New profile name")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Add profile" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reset profile PIN" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(api.resetProfilePin).toHaveBeenCalledWith("alex"));
  fireEvent.click(await screen.findByRole("button", { name: /^Backups$/ }));
  const interval = await screen.findByLabelText("Backup interval (minutes)");
  await waitFor(() => expect(interval).toBeEnabled());
  fireEvent.change(interval, { target: { value: "60" } });
  fireEvent.click(screen.getByRole("button", { name: "Save backup schedule" }));
  await waitFor(() =>
    expect(api.saveBackupSchedule).toHaveBeenCalledWith({
      enabled: true,
      intervalMinutes: 60,
      cloudEnabled: false,
    }),
  );
});

it("selects a cloud household before asking for its existing backup PIN", async () => {
  let selected = false;
  const api = apiWith();
  api.getAuthStatus = vi.fn().mockImplementation(async () => ({
    ...ready,
    householdReady: false,
    householdSelectionRequired: !selected,
    householdRestoreRequired: selected,
  }));
  api.getCloudHouseholds = vi.fn().mockResolvedValue({
    households: [
      { id: "home-one", name: "City home", hasBackup: true },
      { id: "home-two", name: "Weekend home", hasBackup: true },
    ],
    canCreate: true,
  });
  api.selectCloudHousehold = vi.fn().mockImplementation(async () => {
    selected = true;
    return { ok: true };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) =>
      path.endsWith("installation/status")
        ? Response.json(owner)
        : path.endsWith("/cloud")
          ? Response.json({ revision: 2, envelope: { version: 1 } })
          : Response.json({ cloudConfigured: true }),
    ),
  );
  render(<AdminApp api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: "Weekend home" }));
  await screen.findByLabelText("Master PIN for this backup");
  expect(api.selectCloudHousehold).toHaveBeenCalledWith({
    householdId: "home-two",
  });
  expect(api.setupMasterPin).not.toHaveBeenCalled();
});

it("saves the name of this household even before any profile is created", async () => {
  const api = apiWith();
  api.getInstallationStatus = vi
    .fn()
    .mockResolvedValue({ ...owner, householdName: "Home" });
  api.getProfiles = vi.fn().mockResolvedValue({ items: [], limit: 5 });
  api.renameHousehold = vi
    .fn()
    .mockResolvedValue({ householdId: "home", name: "Weekend home" });
  render(<AdminApp api={api} />);
  fireEvent.change(await screen.findByLabelText("Household name"), {
    target: { value: "Weekend home" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save household name" }));
  await waitFor(() =>
    expect(api.renameHousehold).toHaveBeenCalledWith("Weekend home"),
  );
  expect(
    await screen.findByRole("heading", { name: "Household account" }),
  ).toBeVisible();
});

it("resets a forgotten Master PIN locally only after fresh cloud owner approval", async () => {
  window.history.replaceState({}, "", "/admin/recover");
  const api = apiWith();
  api.getInstallationStatus = vi.fn().mockResolvedValue({
    ...owner,
    cloudLinked: true,
    cloudRecoveryAuthorized: true,
  });
  api.resetMasterPin = vi
    .fn()
    .mockRejectedValue(new Error("Approval expired. Sign in again."));
  render(<AdminApp api={api} />);
  fireEvent.change(await screen.findByLabelText("Master PIN (8 digits)"), {
    target: { value: "01234567" },
  });
  fireEvent.change(screen.getByLabelText("Confirm Master PIN"), {
    target: { value: "01234567" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Master PIN" }));
  await screen.findByRole("alert");
  expect(api.resetMasterPin).toHaveBeenCalledWith("01234567", "01234567");
  expect(api.setupMasterPin).not.toHaveBeenCalled();
});
