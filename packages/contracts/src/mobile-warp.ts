// Shared by the hosted pairing script and the device setup guide.
// Only substitute a validated team slug. Never include a StreamerAI invitation.
const androidPackage = "com.cloudflare.cloudflareoneagent";
const play = "https://play.google.com/store/apps/details?id=" + androidPackage;
const enrollment = "oneapp.cloudflare.com/team?name={team}";
const direct = "cf1app://" + enrollment;
const apple = {
  store: "https://apps.apple.com/app/id6443476492",
  label: "Download on the App Store",
  ios: true,
  open: direct,
};

// First match wins. iPadOS can present a desktop Safari user agent.
export const mobileWarpTargets: ReadonlyArray<{
  pattern: string;
  touch?: boolean;
  ios?: boolean;
  store: string;
  label: string;
  open: string;
}> = [
  {
    pattern: "Android.*Chrome/",
    store: play,
    label: "Get it on Google Play",
    open:
      "intent://" +
      enrollment +
      "#Intent;scheme=cf1app;package=" +
      androidPackage +
      ";S.browser_fallback_url=" +
      encodeURIComponent(play) +
      ";end",
  },
  {
    pattern: "Android",
    store: play,
    label: "Get it on Google Play",
    open: direct,
  },
  { pattern: "iPhone|iPad|iPod", ...apple },
  { pattern: "Macintosh", touch: true, ...apple },
];
