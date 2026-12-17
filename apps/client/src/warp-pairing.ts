import {
  ServerConnectionError,
  type ServerAnnouncement,
} from "@streamer-ai/discovery";
import { connectionError } from "./connection-error.js";
import type { parseConnectionInput } from "./security.js";
import type { inspectWarp } from "./warp-setup.js";

const cloudflareDocs =
  "https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/";
const linuxGuide = cloudflareDocs + "download/linux-package-repository/";
const manualGuide = cloudflareDocs + "deployment/manual-deployment/";

type Destination = ReturnType<typeof parseConnectionInput>;
type Device = Awaited<ReturnType<typeof inspectWarp>>;
type Setup = {
  inspect: typeof inspectWarp;
  ask: (message: string, detail: string, buttons: string[]) => Promise<number>;
  install: () => Promise<void>;
  open: (url: string) => Promise<void>;
  copy: (command: string) => void;
  enroll: (team: string) => Promise<void>;
  connect: (team: string) => Promise<void>;
  verify: () => Promise<ServerAnnouncement>;
};

type Step = {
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
      title: "Install Cloudflare One on this PC?",
      detail:
        "StreamerAI will download 69 MB from Cloudflare and verify the installer. Review the Windows setup prompt to continue.",
      actions: [
        {
          label: "Open installer",
          run: async () => {
            await setup.install();
            return "Complete the Windows installer and open Cloudflare One to review its terms.";
          },
        },
        {
          label: "Installation guide",
          run: async () => {
            await setup.open(manualGuide);
            return "Install Cloudflare One from Cloudflare’s official downloads, then open it to review its terms.";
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
        label: "Installation guide",
        run: async () => {
          await setup.open(linuxGuide);
          return "Follow Cloudflare’s installation steps and open Cloudflare One to review its terms.";
        },
      },
    ];
    if (command)
      actions.push({
        label: "Copy command",
        run: async () => {
          setup.copy(command);
          return "Command copied. Review and run it in a terminal after configuring the official Cloudflare repository. Open Cloudflare One to review its terms.";
        },
      });
    return {
      title: "Install Cloudflare One for Linux",
      detail: command
        ? `Use Cloudflare’s guide to set up its signed ${manager} repository. If it is already configured, run this command in a terminal:\n\n${command}`
        : "Check the supported distributions in Cloudflare’s guide and install the cloudflare-warp package.",
      actions,
    };
  }
  if (team && registration === "none" && status !== "connected") {
    return {
      title: `Sign in to Cloudflare One for ${team}?`,
      detail:
        "Continue only if you recognize this organization. It can manage network traffic on this device. Complete sign-in in your browser.",
      actions: [
        {
          label: "Start sign-in",
          run: async () => {
            await setup.enroll(team);
            return "Finish signing in through your browser. Allow the browser to open Cloudflare One.";
          },
        },
      ],
    };
  }
  if (team && registration === "match" && status === "disconnected") {
    return {
      title: `Connect WARP for ${team}?`,
      detail:
        "This organization can manage traffic on your device while connected.",
      actions: [
        {
          label: "Connect WARP",
          run: async () => {
            await setup.connect(team);
            return "Wait for Cloudflare One to show Connected.";
          },
        },
      ],
    };
  }
  if (status === "connected" && (!team || registration === "match")) {
    return {
      title: "WARP is connected",
      detail: "Check the server address and identity to continue pairing.",
    };
  }
  if (status === "connecting" || status === "disconnecting") {
    return {
      title: `WARP is ${status}`,
      detail:
        "Wait for Cloudflare One to show Connected, then check the server.",
    };
  }
  return {
    title: "Set up Cloudflare One (WARP)",
    detail:
      registration === "other"
        ? "This device has a different registration. StreamerAI will keep it. Check with your administrator before changing accounts in Cloudflare One."
        : (team
            ? "Open Cloudflare One and confirm your organization."
            : "Ask the server owner for the team name and enter it in Cloudflare One.") +
          " Complete sign-in, turn on WARP and wait for Connected.",
    actions: [
      {
        label: "Setup guide",
        run: async () => {
          await setup.open(manualGuide);
          return "Follow Cloudflare’s instructions, then return to StreamerAI.";
        },
      },
    ],
  };
}

// The native setup dialogs never display the QR grant or raw CLI output.
// Keep setup separate from verification: neither enrollment nor WARP status
// proves that the intended private server is actually reachable.
export async function pairWithWarp(target: Destination, setup: Setup) {
  const { url, warpTeam } = target;
  const destination = warpTeam ? `${url}\nCloudflare team: ${warpTeam}` : url;
  let warning = "";
  let resuming = false;
  for (;;) {
    const device = await setup.inspect(warpTeam);
    const step = nextStep(device, warpTeam, setup);
    const connected =
      device.status === "connected" &&
      (!warpTeam || device.registration === "match");
    const choice =
      resuming && connected
        ? 1
        : await setup.ask(
            step.title,
            [destination, warning, step.detail].filter(Boolean).join("\n\n"),
            [
              "Cancel",
              "Check server",
              ...(step.actions ?? []).map((action) => action.label),
            ],
          );
    resuming = false;
    if (choice === 0) return null;
    if (choice === 1) {
      let server: ServerAnnouncement;
      try {
        server = await setup.verify();
      } catch (reason) {
        const error = connectionError(reason);
        if (
          !(error instanceof ServerConnectionError) ||
          error.kind === "identity"
        )
          throw error;
        warning =
          error.message + " Check the team, private DNS and WARP routes.";
        continue;
      }
      let invitation = target.invitation;
      if (target.expiresAt && target.expiresAt <= Date.now()) {
        const request = await setup.ask(
          "Your QR invitation expired",
          `The server at ${url} is reachable. Request access and give the confirmation code to its owner, or cancel and scan a new invitation.`,
          ["Cancel", "Request access"],
        );
        if (request !== 1) return null;
        invitation = "manual";
      }
      return { server, invitation };
    }
    const action = step.actions?.[choice - 2];
    if (!action) return null;
    let instruction: string;
    try {
      instruction = await action.run();
    } catch {
      instruction =
        "This step could not be completed. Use the official Cloudflare One app to check setup and sign in manually. Existing registrations are kept.";
    }
    warning = "";
    const proceed = await setup.ask("Cloudflare One setup", instruction, [
      "Cancel",
      "Check again",
    ]);
    if (proceed !== 1) return null;
    resuming = true;
  }
}
