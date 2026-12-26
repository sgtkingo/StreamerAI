import { t } from "./i18n.js";
import {
  ServerConnectionError,
  type ServerAnnouncement,
} from "@streamer-ai/discovery";
import { connectionError } from "./connection-error.js";
import type { parseConnectionInput } from "./security.js";
import type { inspectWarp } from "./warp-setup.js";
import type { WarpPhase } from "./types.js";

const cloudflareDocs =
  "https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/";
const linuxGuide = cloudflareDocs + "download/linux-package-repository/";
const manualGuide = cloudflareDocs + "deployment/manual-deployment/";

type Destination = ReturnType<typeof parseConnectionInput>;
type Device = Awaited<ReturnType<typeof inspectWarp>>;
export type StepInfo = {
  phase: WarpPhase;
  warning?: string;
  refreshMs?: number;
  enterTeam?: boolean;
};
type Setup = {
  inspect: typeof inspectWarp;
  ask: (
    message: string,
    detail: string,
    buttons: string[],
    step: StepInfo,
  ) => Promise<number>;
  pending?: (phase: WarpPhase, title: string) => void;
  openClient?: () => Promise<void>;
  signal?: AbortSignal;
  install: () => Promise<void>;
  open: (url: string) => Promise<void>;
  copy: (command: string) => void;
  enroll: (team: string) => Promise<void>;
  connect: (team: string) => Promise<void>;
  verify: () => Promise<ServerAnnouncement>;
};

type Step = {
  phase: WarpPhase;
  title: string;
  detail: string;
  actions?: { label: string; run: () => Promise<string> }[];
};

function nextStep(
  device: Device,
  team: string | undefined,
  setup: Setup,
): Step {
  const { status, registration, manager, platform } = device;
  if (status === "missing" && platform === "win32") {
    return {
      phase: "install",
      title: t("Install Cloudflare One"),
      detail: t(
        "StreamerAI will download 69 MB from Cloudflare and verify the installer. Review the Windows setup prompt to continue.",
      ),
      actions: [
        {
          label: t("Download and install"),
          run: async () => {
            await setup.install();
            return t(
              "Complete the Windows installer and open Cloudflare One to review its terms.",
            );
          },
        },
        {
          label: t("Installation guide"),
          run: async () => {
            await setup.open(manualGuide);
            return t(
              "Install Cloudflare One from Cloudflare’s official downloads, then open it to review its terms.",
            );
          },
        },
      ],
    };
  }
  if (status === "missing" && platform === "linux") {
    const command =
      manager === "APT"
        ? "sudo apt-get update && sudo apt-get install cloudflare-warp"
        : manager === "DNF"
          ? "sudo dnf install cloudflare-warp"
          : undefined;
    const actions = [
      {
        label: t("Installation guide"),
        run: async () => {
          await setup.open(linuxGuide);
          return t(
            "Follow Cloudflare’s installation steps and open Cloudflare One to review its terms.",
          );
        },
      },
    ];
    if (command)
      actions.push({
        label: t("Copy command"),
        run: async () => {
          setup.copy(command);
          return t(
            "Command copied. Review and run it in a terminal after configuring the official Cloudflare repository. Open Cloudflare One to review its terms.",
          );
        },
      });
    return {
      phase: "install",
      title: t("Install Cloudflare One for Linux"),
      detail: command
        ? t(
            "Use Cloudflare’s guide to set up its signed {0} repository. If it is already configured, run this command in a terminal:\n\n{1}",
            manager,
            command,
          )
        : t(
            "Check the supported distributions in Cloudflare’s guide and install the cloudflare-warp package.",
          ),
      actions,
    };
  }
  if (team && registration === "none" && status !== "connected") {
    return {
      phase: "signin",
      title: t("Sign in to {0}", team),
      detail: t(
        "Continue only if you recognize this organization. It can manage network traffic on this device. Complete sign-in in your browser.",
      ),
      actions: [
        {
          label: t("Start sign-in"),
          run: async () => {
            await setup.enroll(team);
            return t(
              "Finish signing in through your browser. Allow the browser to open Cloudflare One.",
            );
          },
        },
      ],
    };
  }
  if (team && registration === "match" && status === "disconnected") {
    return {
      phase: "connect",
      title: t("Connect your private network"),
      detail: t(
        "WARP is off. Connect to reach your home server. This organization can manage network traffic on this device.",
      ),
      actions: [
        {
          label: t("Connect WARP"),
          run: async () => {
            await setup.connect(team);
            return t("Wait for Cloudflare One to show Connected.");
          },
        },
      ],
    };
  }
  if (status === "connected" && (!team || registration === "match")) {
    return {
      phase: "verify",
      title: t("WARP is connected"),
      detail: t("Check the server address and identity to continue pairing."),
    };
  }
  if (status === "connecting" || status === "disconnecting") {
    return {
      phase: "connect",
      title: t("WARP is {0}", t(status)),
      detail: t(
        "Wait for Cloudflare One to show Connected, then check the server.",
      ),
    };
  }
  return {
    phase: "signin",
    title: t("Set up Cloudflare One (WARP)"),
    detail:
      registration === "other"
        ? t(
            "This device has a different registration. StreamerAI will keep it. Check with your administrator before changing accounts in Cloudflare One.",
          )
        : (team
            ? t("Open Cloudflare One and confirm your organization.")
            : t(
                "Ask the server owner for the team name and enter it in Cloudflare One.",
              )) +
          " " +
          t("Complete sign-in, turn on WARP and wait for Connected."),
    actions: [
      {
        label: t("Setup guide"),
        run: async () => {
          await setup.open(manualGuide);
          return t(
            "Follow Cloudflare’s instructions, then return to StreamerAI.",
          );
        },
      },
    ],
  };
}

export function retryDelay(attempt: number) {
  return Math.min(2000 * 2 ** Math.max(attempt - 1, 0), 30000);
}

// Only a previously verified selection may reconnect without a user action.
export async function pairWithWarp(
  target: Destination,
  setup: Setup,
  saved?: { autoConnect?: boolean },
) {
  const { url, warpTeam } = target;
  let warning = "";
  const reopening = !!saved && !target.invitation;
  let resuming = reopening;
  let autoConnect = reopening && saved.autoConnect === true;
  let failures = 0;
  let waiting = false;
  for (;;) {
    if (setup.signal?.aborted) return null;
    const device = await setup.inspect(warpTeam);
    if (setup.signal?.aborted) return null;
    const step = nextStep(device, warpTeam, setup);
    if (setup.openClient && device.status !== "missing") {
      const open = setup.openClient;
      step.actions ??= [];
      step.actions.push({
        label: t("Open Cloudflare One"),
        run: async () => {
          await open();
          return t("Finish setup in Cloudflare One, then return here.");
        },
      });
    }
    // macOS has no supported CLI here. Verify the saved server directly,
    // including its identity, even when the tunnel state is unavailable.
    const canVerify =
      (reopening &&
        device.platform !== "win32" &&
        device.platform !== "linux") ||
      (device.status === "connected" &&
        (!warpTeam || device.registration === "match"));
    const transitioning =
      device.status === "connecting" || device.status === "disconnecting";
    if (
      autoConnect &&
      saved?.autoConnect &&
      warpTeam &&
      device.status === "disconnected" &&
      device.registration === "match"
    ) {
      autoConnect = false;
      setup.pending?.("connect", t("Connecting WARP…"));
      try {
        await setup.connect(warpTeam);
        waiting = true;
        warning = "";
        continue;
      } catch {
        if (setup.signal?.aborted) return null;
        warning = t(
          "WARP could not reconnect. Check Cloudflare One or try again.",
        );
      }
    }
    const pollDevice =
      transitioning ||
      (waiting && !warning) ||
      (reopening &&
        (device.status === "unknown" ||
          device.status === "disconnected" ||
          (device.status === "connected" &&
            device.registration === "unknown")));
    const choice =
      resuming && canVerify && (reopening || !warning)
        ? 1
        : await setup.ask(
            step.title,
            step.detail,
            [
              t("Cancel"),
              t("Check server"),
              ...(step.actions ?? []).map((action) => action.label),
            ],
            {
              phase: step.phase,
              warning,
              refreshMs:
                reopening && failures > 0
                  ? retryDelay(failures)
                  : pollDevice
                    ? 2500
                    : undefined,
            },
          );
    if (choice === -1) {
      if (reopening) {
        resuming = true;
        if (canVerify || failures) warning = "";
      }
      continue;
    }
    warning = "";
    resuming = false;
    waiting = false;
    if (choice === 0) return null;
    if (choice === 1) {
      if (!reopening || !canVerify)
        setup.pending?.("verify", t("Verifying your home server…"));
      let server: ServerAnnouncement;
      try {
        server = await setup.verify();
      } catch (reason) {
        if (setup.signal?.aborted) return null;
        const error = connectionError(reason);
        if (
          !(error instanceof ServerConnectionError) ||
          error.kind === "identity"
        )
          throw error;
        failures++;
        warning =
          error.message +
          " " +
          t("Check the team, private DNS and WARP routes.");
        continue;
      }
      let invitation = target.invitation;
      if (target.expiresAt && target.expiresAt <= Date.now()) {
        const request = await setup.ask(
          t("Your QR invitation expired"),
          t(
            "The server at {0} is reachable. Request access and give the confirmation code to its owner, or cancel and scan a new invitation.",
            url,
          ),
          [t("Cancel"), t("Request access")],
          { phase: "verify" },
        );
        if (request !== 1) return null;
        invitation = "manual";
      }
      return { server, invitation };
    }
    autoConnect = false;
    failures = 0;
    const action = step.actions?.[choice - 2];
    if (!action) return null;
    setup.pending?.(
      step.phase,
      action.label === t("Connect WARP")
        ? t("Connecting WARP…")
        : action.label + "…",
    );
    let instruction: string;
    try {
      instruction = await action.run();
    } catch {
      instruction = t(
        "This step could not be completed. Use the official Cloudflare One app to check setup and sign in manually. Existing registrations are kept.",
      );
      warning = instruction;
    }
    if (setup.signal?.aborted) return null;
    const proceed = await setup.ask(
      t("Cloudflare One setup"),
      instruction,
      [t("Cancel"), t("Check again")],
      { phase: step.phase, refreshMs: 2500 },
    );
    if (proceed === 0) return null;
    resuming = true;
    waiting = true;
  }
}
