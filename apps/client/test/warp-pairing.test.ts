import { expect, it, vi } from "vitest";
import { ServerConnectionError } from "@streamer-ai/discovery";
import {
  parseConnectionInput,
  resolveCloudConnection,
} from "../src/security.js";
import { pairWithWarp, type StepInfo } from "../src/warp-pairing.js";
import { WarpPanel } from "../src/warp-panel.js";
import {
  connectWarp,
  enrollWarp,
  inspectWarp,
  linuxPackageManager,
  parseWarpStatus,
  readWarpRegistration,
  warpCommands,
  watchWarp,
} from "../src/warp-setup.js";

const url = "https://private.example:8445";
const server = {
  protocol: "streamerai-discovery",
  version: 1,
  serverId: "private-server",
  householdId: null,
  name: "Cinema",
  url,
} as const;
const target = {
  url,
  expectedServerId: server.serverId,
  warpTeam: "cinema-home",
  requiresWarp: true,
  invitation: "a".repeat(64),
};
const team = target.warpTeam;

it("carries a validated WARP team and QR lifetime across both cloud entry points", async () => {
  const expiresAt = 1234567890123;
  const lookup = async () =>
    Response.json({
      origin: url,
      serverId: server.serverId,
      requiresWarp: true,
      warpTeam: team,
      expiresAt,
    });
  const qr =
    "https://cloud.streamer-ai.workers.dev/connect#" + target.invitation;
  expect(
    parseConnectionInput(await resolveCloudConnection(qr, lookup)),
  ).toEqual({ ...target, expiresAt });
  expect(
    parseConnectionInput(await resolveCloudConnection("000123", lookup)),
  ).toEqual({ ...target, invitation: "manual" });
  expect(
    parseConnectionInput(
      `streamerai://connect?url=${url}&warpTeam=ignored&expiresAt=1`,
    ),
  ).toEqual({ url });
});

it("rejects insecure WARP links and malformed or ambiguous teams before setup", async () => {
  expect(() =>
    parseConnectionInput(`streamerai://connect?url=${url}&warp=0&warp=1`),
  ).toThrow("Ambiguous");
  const link = `streamerai://connect?url=${url}&warp=1&warpTeam=`;
  for (const team of [
    "",
    "-new",
    "bad.",
    "a".repeat(64),
    "a%0Ab",
    "a&warpTeam=b",
  ]) {
    expect(() => parseConnectionInput(link + team)).toThrow("organization");
  }
  expect(() =>
    parseConnectionInput("streamerai://connect?url=http://home.local&warp=1"),
  ).toThrow("secure");
  await expect(
    resolveCloudConnection("123456", async () =>
      Response.json({
        origin: url,
        serverId: "home",
        requiresWarp: true,
        warpTeam: ["team"],
      }),
    ),
  ).rejects.toThrow("organization");
});

it("only starts registration after an explicit missing-registration response", async () => {
  const run = vi
    .fn()
    .mockRejectedValueOnce({ stderr: "Error: Missing registration." })
    .mockResolvedValueOnce("");
  await enrollWarp(team, run);
  expect(run.mock.calls).toEqual([
    [["--json", "registration", "show"]],
    [["registration", "new", team], 120000],
  ]);
  const invalid = vi.fn();
  await expect(enrollWarp("--override", invalid)).rejects.toThrow();
  expect(invalid).not.toHaveBeenCalled();
});

it("rechecks the current organization before connecting and never replaces an existing registration", async () => {
  const run = vi
    .fn()
    .mockResolvedValue(
      JSON.stringify({ account: { organization: "CINEMA-HOME" } }),
    );
  expect(await readWarpRegistration(team, run)).toBe("match");
  await expect(enrollWarp(team, run)).rejects.toThrow();
  await connectWarp(team, run);
  expect(run).toHaveBeenLastCalledWith(["connect"]);
  run.mockClear();
  for (const output of [
    "invalid",
    "{}",
    '{"account":{"type":"consumer"}}',
    '{"account":{"organization":"another-team"}}',
  ]) {
    run.mockResolvedValue(output);
    await expect(enrollWarp(team, run)).rejects.toThrow();
    await expect(connectWarp(team, run)).rejects.toThrow();
  }
  run.mockRejectedValue({ stderr: "Cannot connect to service" });
  await expect(enrollWarp(team, run)).rejects.toThrow();
  expect(
    run.mock.calls.every(
      ([args]) => args.join(" ") === "--json registration show",
    ),
  ).toBe(true);
  expect(parseWarpStatus('{"status":"Disconnected","reason":"user"}')).toBe(
    "disconnected",
  );
  expect(parseWarpStatus("bad")).toBe("unknown");
});

type Device = Awaited<ReturnType<typeof inspectWarp>>;
const ready: Device = {
  status: "connected",
  registration: "match",
  platform: "win32",
  manager: undefined,
};
const missing: Device = {
  ...ready,
  status: "missing",
  registration: "unknown",
};
function wizard(...answers: number[]) {
  return {
    ask: vi.fn(
      async (
        _title: string,
        _detail: string,
        _buttons: string[],
        _step: StepInfo,
      ) => answers.shift() ?? 0,
    ),
    inspect: vi.fn<typeof inspectWarp>().mockResolvedValue(ready),
    install: vi.fn(async () => {}),
    copy: vi.fn(),
    open: vi.fn(async () => {}),
    enroll: vi.fn(async (_team: string) => {}),
    connect: vi.fn(async (_team: string) => {}),
    verify: vi.fn(async () => server),
  };
}

it("runs Windows setup only with consent at every step and verifies the server after connecting", async () => {
  const setup = wizard(2, 1, 2, 1, 2, 1);
  setup.inspect
    .mockResolvedValueOnce(missing)
    .mockResolvedValueOnce({
      ...ready,
      status: "disconnected",
      registration: "none",
    })
    .mockResolvedValueOnce({ ...ready, status: "disconnected" });
  expect(await pairWithWarp(target, setup)).toEqual({
    server,
    invitation: target.invitation,
  });
  expect(setup.install).toHaveBeenCalledOnce();
  expect(setup.enroll).toHaveBeenCalledWith(team);
  expect(setup.connect).toHaveBeenCalledWith(team);
  expect(setup.verify).toHaveBeenCalledOnce();
  expect(
    setup.ask.mock.calls.map(([, , buttons]) => buttons[2]).filter(Boolean),
  ).toEqual(["Download and install", "Start sign-in", "Connect WARP"]);
  expect(JSON.stringify(setup.ask.mock.calls)).not.toContain(target.invitation);
});

it.each([
  [
    "ID=ubuntu",
    "APT",
    "sudo apt-get update && sudo apt-get install cloudflare-warp",
  ],
  [
    'NAME="Fedora Linux"\nID="fedora"',
    "DNF",
    "sudo dnf install cloudflare-warp",
  ],
] as const)(
  "offers official Linux instructions and a fixed copyable command on %s",
  async (release, manager, command) => {
    const setup = wizard(2, 1, 3, 0);
    expect(linuxPackageManager(release)).toBe(manager);
    setup.inspect.mockResolvedValue({ ...missing, platform: "linux", manager });
    expect(await pairWithWarp(target, setup)).toBeNull();
    expect(setup.open).toHaveBeenCalledWith(
      "https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/download/linux-package-repository/",
    );
    expect(setup.copy).toHaveBeenCalledWith(command);
    expect(setup.install).not.toHaveBeenCalled();
    expect(setup.verify).not.toHaveBeenCalled();
  },
);

it("never guesses a package manager on an unsupported Linux distribution", async () => {
  expect(linuxPackageManager("ID=unknown\nID_LIKE=debian")).toBeUndefined();
  const setup = wizard(0);
  setup.inspect.mockResolvedValue({ ...missing, platform: "linux" });
  expect(await pairWithWarp(target, setup)).toBeNull();
  expect(setup.ask.mock.calls[0]?.[2]).toEqual([
    "Cancel",
    "Check server",
    "Installation guide",
  ]);
  expect(setup.open).not.toHaveBeenCalled();
});

it("keeps a manual path for legacy invitations, unknown status, and a different organization", async () => {
  for (const registration of ["unknown", "other"] as const) {
    const setup = wizard(1);
    setup.inspect.mockResolvedValue({
      ...ready,
      registration,
      status: "disconnected",
    });
    const warpTeam = registration === "unknown" ? undefined : team;
    expect(await pairWithWarp({ ...target, warpTeam }, setup)).toMatchObject({
      server,
    });
    expect(setup.ask.mock.calls[0]?.[2]).toEqual([
      "Cancel",
      "Check server",
      "Setup guide",
    ]);
    expect(setup.enroll).not.toHaveBeenCalled();
    expect(setup.connect).not.toHaveBeenCalled();
  }
});

it("retries transport failures but stops on identity failures without opening the server", async () => {
  const setup = wizard(1, 1);
  setup.verify
    .mockRejectedValueOnce(new ServerConnectionError("Blocked", "access"))
    .mockRejectedValueOnce(
      new ServerConnectionError("Wrong server", "identity"),
    );
  await expect(pairWithWarp(target, setup)).rejects.toThrow("Wrong server");
  expect(setup.ask.mock.calls[1]?.[3].warning).toContain("Blocked");
  expect(setup.verify).toHaveBeenCalledTimes(2);
});

it("offers owner approval after QR expiry without forwarding an expired grant", async () => {
  const expired = { ...target, expiresAt: Date.now() - 1 };
  expect(await pairWithWarp(expired, wizard(1, 0))).toBeNull();
  expect(await pairWithWarp(expired, wizard(1, 1))).toEqual({
    server,
    invitation: "manual",
  });
});

it("detects separate outages during playback and stops when the user switches servers", async () => {
  vi.useFakeTimers();
  let active = true;
  const reconnect = vi.fn(async () => {});
  const read = vi.fn().mockResolvedValue("disconnected");
  const timer = watchWarp(
    () => active,
    async () => false,
    reconnect,
    read,
  );
  try {
    await vi.advanceTimersByTimeAsync(30000);
    expect(reconnect).toHaveBeenCalledOnce();
    read.mockResolvedValueOnce("connected");
    await vi.advanceTimersByTimeAsync(20000);
    expect(reconnect).toHaveBeenCalledTimes(2);
    read.mockResolvedValueOnce("connected").mockImplementationOnce(async () => {
      active = false;
      return "disconnected";
    });
    await vi.advanceTimersByTimeAsync(30000);
    expect(reconnect).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(7);
  } finally {
    clearInterval(timer);
    vi.useRealTimers();
  }
});

it("keeps playback in front while the saved server is reachable on the LAN", async () => {
  vi.useFakeTimers();
  const reconnect = vi.fn(async () => {});
  const reachable = vi.fn().mockResolvedValue(true);
  const timer = watchWarp(
    () => true,
    reachable,
    reconnect,
    async () => "disconnected",
  );
  try {
    await vi.advanceTimersByTimeAsync(20000);
    expect(reachable).toHaveBeenCalled();
    expect(reconnect).not.toHaveBeenCalled();
    reachable.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(20000);
    expect(reconnect).toHaveBeenCalledOnce();
  } finally {
    clearInterval(timer);
    vi.useRealTimers();
  }
});

it("verifies saved macOS servers without waiting for a CLI or a click", async () => {
  const setup = wizard();
  setup.inspect.mockResolvedValue({
    ...ready,
    platform: "darwin",
    status: "unknown",
    registration: "unknown",
  });
  expect(
    await pairWithWarp({ ...target, invitation: undefined }, setup, {
      autoConnect: false,
    }),
  ).toMatchObject({ server });
  expect(setup.ask).not.toHaveBeenCalled();
  expect(setup.connect).not.toHaveBeenCalled();
  expect(setup.verify).toHaveBeenCalledOnce();
});

it("waits for the service and registration before using the single reconnect attempt", async () => {
  const setup = wizard(-1, -1);
  setup.inspect
    .mockResolvedValueOnce({
      ...ready,
      status: "unknown",
      registration: "unknown",
    })
    .mockResolvedValueOnce({
      ...ready,
      status: "disconnected",
      registration: "unknown",
    })
    .mockResolvedValueOnce({ ...ready, status: "disconnected" });
  await pairWithWarp({ ...target, invitation: undefined }, setup, {
    autoConnect: true,
  });
  expect(setup.ask.mock.calls.map((call) => call[3].refreshMs)).toEqual([
    2500, 2500,
  ]);
  expect(setup.connect).toHaveBeenCalledExactlyOnceWith(team);
  expect(setup.verify).toHaveBeenCalledOnce();
});

it("resumes when WARP is turned on manually despite auto-connect being disabled", async () => {
  const setup = wizard(-1);
  setup.inspect.mockResolvedValueOnce({ ...ready, status: "disconnected" });
  await pairWithWarp({ ...target, invitation: undefined }, setup, {
    autoConnect: false,
  });
  expect(setup.ask.mock.calls[0]?.[3].refreshMs).toBe(2500);
  expect(setup.connect).not.toHaveBeenCalled();
  expect(setup.verify).toHaveBeenCalledOnce();
});

it("reconnects a saved team once and verifies the server after WARP comes online", async () => {
  const setup = wizard(-1, -1);
  setup.inspect
    .mockResolvedValueOnce({ ...ready, status: "disconnected" })
    .mockResolvedValueOnce({ ...ready, status: "connecting" });
  const saved = { ...target, invitation: undefined };
  expect(await pairWithWarp(saved, setup, { autoConnect: true })).toMatchObject(
    { server },
  );
  expect(setup.connect).toHaveBeenCalledExactlyOnceWith(team);
  expect(setup.verify).toHaveBeenCalledOnce();
  expect(setup.enroll).not.toHaveBeenCalled();
});

it("rechecks a saved server while DNS catches up without toggling WARP again", async () => {
  const setup = wizard(-1);
  setup.inspect.mockResolvedValueOnce({ ...ready, status: "disconnected" });
  setup.verify.mockRejectedValueOnce(new Error("net::ERR_NAME_NOT_RESOLVED"));
  const saved = { ...target, invitation: undefined };
  expect(await pairWithWarp(saved, setup, { autoConnect: true })).toMatchObject(
    { server },
  );
  expect(setup.ask.mock.calls[0]?.[3]).toMatchObject({
    refreshMs: 2000,
    phase: "verify",
  });
  expect(setup.connect).toHaveBeenCalledOnce();
  expect(setup.verify).toHaveBeenCalledTimes(2);
});

it("backs off repeated checks for a saved server, stopping at 30 seconds", async () => {
  const setup = wizard(-1, -1, -1, -1, -1, 0);
  setup.verify.mockRejectedValue(
    new ServerConnectionError("Offline", "unavailable"),
  );
  await pairWithWarp({ ...target, invitation: undefined }, setup, {
    autoConnect: true,
  });
  expect(setup.ask.mock.calls.map((call) => call[3].refreshMs)).toEqual([
    2000, 4000, 8000, 16000, 30000, 30000,
  ]);
  expect(setup.connect).not.toHaveBeenCalled();
});

it("leaves a failed automatic connection in the user's hands", async () => {
  const setup = wizard(0);
  setup.inspect.mockResolvedValue({ ...ready, status: "disconnected" });
  setup.connect.mockRejectedValueOnce(new Error("failure"));
  const saved = { ...target, invitation: undefined };
  expect(await pairWithWarp(saved, setup, { autoConnect: true })).toBeNull();
  expect(setup.ask.mock.calls[0]?.[3].warning).toContain("could not reconnect");
  expect(setup.connect).toHaveBeenCalledOnce();
  expect(setup.verify).not.toHaveBeenCalled();
});

it("detects manual recovery after a failed automatic command without issuing it again", async () => {
  const setup = wizard(-1);
  setup.inspect.mockResolvedValueOnce({ ...ready, status: "disconnected" });
  setup.connect.mockRejectedValueOnce(new Error("failure"));
  const saved = { ...target, invitation: undefined };
  expect(await pairWithWarp(saved, setup, { autoConnect: true })).toMatchObject(
    { server },
  );
  expect(setup.ask.mock.calls[0]?.[3].refreshMs).toBe(2500);
  expect(setup.connect).toHaveBeenCalledOnce();
  expect(setup.verify).toHaveBeenCalledOnce();
});

it("never silently connects for an invitation, disabled preference, different team or missing registration", async () => {
  for (const registration of ["match", "none", "unknown", "other"] as const) {
    const setup = wizard(0, 0);
    setup.inspect.mockResolvedValue({
      ...ready,
      status: "disconnected",
      registration,
    });
    await pairWithWarp(target, setup, { autoConnect: true });
    await pairWithWarp({ ...target, invitation: undefined }, setup, {
      autoConnect: registration !== "match",
    });
    expect(setup.connect).not.toHaveBeenCalled();
    expect(setup.enroll).not.toHaveBeenCalled();
    expect(setup.verify).not.toHaveBeenCalled();
  }
});

it("rejects stale setup answers and cancels outstanding checks", async () => {
  const panel = new WarpPanel(url, team, true, vi.fn());
  const prompt = panel.ask("Connect", "", ["Cancel", "Verify", "Connect"], {
    phase: "connect",
  });
  const id = panel.screen!.id;
  panel.respond({ id: id - 1, choice: 2, autoConnect: false });
  panel.respond({ id, choice: 12, autoConnect: false });
  expect(panel.autoConnect).toBe(true);
  panel.respond({ id, autoConnect: false });
  expect(panel.autoConnect).toBe(false);
  panel.respond({ id, choice: 1, autoConnect: false });
  expect(await prompt).toBe(1);
  expect(panel.autoConnect).toBe(false);
  const next = panel.ask("Wait", "", ["Cancel", "Refresh"], {
    phase: "connect",
    refreshMs: 2500,
  });
  panel.respond({ id, choice: 1, autoConnect: true });
  panel.cancel();
  expect(await next).toBe(0);
  expect(panel.controller.signal.aborted).toBe(true);
});

it("marks timed-out actions unavailable until the new inspection completes", async () => {
  vi.useFakeTimers();
  const panel = new WarpPanel(url, team, true, vi.fn(), true);
  try {
    const buttons = ["Cancel", "Verify"];
    const check = panel.ask("Wait", "", buttons, {
      phase: "verify",
      refreshMs: 2000,
    });
    const id = panel.screen!.id;
    await vi.advanceTimersByTimeAsync(2000);
    expect(await check).toBe(-1);
    expect(panel.screen).toMatchObject({ refreshing: true, live: true });
    const next = panel.ask("Wait", "", buttons, { phase: "verify" });
    expect(panel.screen?.refreshing).toBeFalsy();
    panel.respond({ id, choice: 1, autoConnect: true });
    panel.respond({ id: panel.screen!.id, choice: 0, autoConnect: true });
    expect(await next).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it.each(["enroll", "connect"] as const)(
  "cancels the in-flight %s command from the panel",
  async (action) => {
    const panel = new WarpPanel(url, team, true, vi.fn());
    const signal = panel.controller.signal;
    const execute = vi.fn(
      async (args: string[], _timeout?: number, abort?: AbortSignal) => {
        if (args.includes("show")) {
          if (action === "enroll") throw { stderr: "Missing registration" };
          return JSON.stringify({ account: { organization: team } });
        }
        return new Promise<string>((_, reject) => {
          abort?.addEventListener("abort", () => reject(abort.reason), {
            once: true,
          });
        });
      },
    );
    const setup = wizard(2);
    setup.inspect.mockResolvedValue({
      ...ready,
      status: "disconnected",
      registration: action === "enroll" ? "none" : "match",
    });
    const commands = warpCommands(signal, execute);
    const result = pairWithWarp(target, {
      ...setup,
      signal,
      pending: panel.pending,
      connect: commands.connect,
      enroll: commands.enroll,
    });
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(execute.mock.calls[1]?.[2]).toBe(signal);
    panel.respond({ id: panel.screen!.id, choice: 0, autoConnect: true });
    expect(await result).toBeNull();
    expect(signal.aborted).toBe(true);
    expect(setup.verify).not.toHaveBeenCalled();
    expect(setup.ask).toHaveBeenCalledOnce();
  },
);

it("keeps install failures private and offers official manual setup after a failed download", async () => {
  const setup = wizard(2, 1, 3, 0);
  setup.inspect.mockResolvedValue(missing);
  setup.install.mockRejectedValue(new Error("Private diagnostic detail"));
  expect(await pairWithWarp(target, setup)).toBeNull();
  expect(JSON.stringify(setup.ask.mock.calls)).not.toContain(
    "Private diagnostic detail",
  );
  expect(setup.open).toHaveBeenCalledWith(
    "https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/manual-deployment/",
  );
  expect(setup.enroll).not.toHaveBeenCalled();
  expect(setup.verify).not.toHaveBeenCalled();
});
