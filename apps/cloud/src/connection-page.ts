import { mobileWarpTargets } from "@streamer-ai/contracts";

export const connectionPage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to StreamerAI</title><link rel="stylesheet" href="/assets/connect.css"><script src="/assets/connect.js" defer></script></head>
<body><main>
<div class="brand">STREAMER<span>AI</span></div>
<section>
<svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
<rect x="3" y="6" width="30" height="21" rx="3"/><path d="M17 27v6m-7 0h11"/>
<rect x="24" y="15" width="13" height="21" rx="3" fill="#17171a"/><path d="M30 32h1"/></svg>
<h1 id="heading" tabindex="-1">Connect to your home server</h1>
<form id="connection-code">
<p>On the server, open <strong>Administration → Connection</strong> and choose <strong>Show QR and server code</strong>.</p>
<label for="code">Six-digit server code</label>
<input id="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" placeholder="000000" aria-describedby="message" required>
<button class="primary" type="submit">Find server</button>
</form>
<p id="message" role="status"></p>
<div id="actions" hidden>
<strong id="destination"></strong>
<div id="warp-required" hidden>
<strong>Cloudflare One (WARP) required</strong>
<p>Only join <strong id="warp-team">your organization</strong> if you recognize it. It can manage network traffic on this device.</p>
<div id="warp-mobile" hidden>
<a id="warp-open" rel="noreferrer" hidden>Open Cloudflare One Agent</a>
<a id="warp-store" target="_blank" rel="noopener noreferrer"></a>
<p id="warp-instructions"></p>
</div>
<p id="warp-desktop">Sign in to Cloudflare One and connect before continuing.</p>
<a id="warp-guide" href="https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/manual-deployment/" target="_blank" rel="noopener noreferrer">Cloudflare One setup guide ↗</a>
</div>
<p id="next"></p>
<a class="primary" id="open-app">Open StreamerAI app</a>
<a id="open-browser">Continue in this browser</a>
<button id="back" type="button">Use another code</button>
</div>
<noscript>Enable JavaScript to look up a server code.</noscript>
</section>
</main></body></html>`;

export const connectionStyles = `
:root{color-scheme:dark;font:15px/1.55 system-ui,sans-serif;background:#0b0b0d;color:#fafafa}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;min-height:100svh;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 0,#40191f66,transparent 58%)}
main{width:min(100%,476px);min-width:0;padding:24px 16px}
.brand{color:#ff2934;text-align:center;font-size:16px;letter-spacing:.13em;font-weight:850;margin:0 0 26px}
.brand span{color:white}svg{color:#ff4655}
section{padding:clamp(22px,6vw,36px);background:#17171a;border:1px solid #343438;border-radius:20px;box-shadow:0 20px 60px #0004}
h1{font-size:clamp(26px,6vw,32px);line-height:1.14;letter-spacing:-.035em;margin:16px 0;outline:none}
p{margin:12px 0 24px;color:#b5b5c1}
strong{color:#f1f1f4;font-weight:600}
label{display:block;font-weight:600;font-size:14px}
input,button,a{display:block;width:100%;border-radius:10px;font:inherit;text-align:center;border:1px solid #3b3b40}
input{margin:9px 0 20px;background:#0c0c0e;font:600 clamp(26px,8vw,40px) monospace;letter-spacing:.25em;padding:14px 0 14px .25em}
input::placeholder{color:#65656f}
button,a{padding:13px 10px;margin-top:12px;background:#27272c;color:white;text-decoration:none;cursor:pointer;font-weight:600}
.primary{color:#111114;background:#fafafa}
#back{background:none;border-color:transparent;color:#cacacf;font-size:14px}
button:hover,a:hover{border-color:#ff727c}
:focus-visible{outline:2px solid #ff727c;outline-offset:3px}
#destination{display:block;overflow-wrap:anywhere;color:#97e7c2}
#warp-required{padding:14px;border:1px solid #735336;border-radius:10px;background:#312419;color:#f6cb97;margin:14px 0 12px}
#warp-required p{margin:8px 0;color:#f6d5b3;font-size:14px}
#warp-open{background:#ffbb77;color:#2d1907;border-color:transparent}
#warp-store{background:transparent;border-color:#956841}
#warp-guide{display:inline-block;width:auto;text-align:left;background:none;border:0;padding:6px 0;margin-top:0;text-decoration:underline;text-underline-offset:3px;font-size:14px}
#warp-team{overflow-wrap:anywhere}
#message{margin:18px 0 0;color:#ffb5b9}
#message:empty{display:none}
`;

export const connectionScript = `
const form = document.getElementById("connection-code");
const message = document.getElementById("message");
const actions = document.getElementById("actions");
const code = document.getElementById("code");
const heading = document.getElementById("heading");
const title = heading.textContent;
const openApp = document.getElementById("open-app");
const openBrowser = document.getElementById("open-browser");
const warpOpen = document.getElementById("warp-open");
const warpStore = document.getElementById("warp-store");
const mobile = ${JSON.stringify(mobileWarpTargets)}.find(target =>
  new RegExp(target.pattern, "i").test(navigator.userAgent) &&
  (!target.touch || navigator.maxTouchPoints > 1)
);
if (mobile?.ios) {
  openApp.hidden = true;
  openBrowser.classList.add("primary");
}
function setupWarp(team) {
  document.getElementById("warp-team").textContent = team || "your organization";
  if (!mobile) return;
  document.getElementById("warp-mobile").hidden = false;
  document.getElementById("warp-desktop").hidden = true;
  warpStore.href = mobile.store;
  warpStore.textContent = mobile.label;
  warpOpen.hidden = !team;
  if (team) warpOpen.href = mobile.open.replace("{team}", team);
  else warpOpen.removeAttribute("href");
  document.getElementById("warp-instructions").textContent = (team
    ? "If the app doesn’t open, launch it manually and enter the team above. "
    : "Ask the server owner for the team name and enter it in Cloudflare One Agent. ") +
    "Sign in, approve the VPN profile, connect and return here.";
}
let qrExpiresAt = 0;
const key = location.hash.slice(1);
if (key) history.replaceState(null, "", location.pathname);

async function findServer(input) {
  form.hidden = true;
  actions.hidden = true;
  heading.textContent = "Finding your home server…";
  heading.focus();
  message.textContent = "";
  try {
    const response = await fetch("/v1/connection-invites/resolve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(10000)
    });
    if (response.status === 404) throw new Error("This invitation has expired or is no longer available. Ask the server owner for a new code.");
    if (response.status === 429) throw new Error("Too many attempts. Wait a few minutes and try again.");
    if (!response.ok) throw new Error("Cloud pairing is unavailable. Try again when you are online.");
    const { origin, serverId, requiresWarp, warpTeam, expiresAt } = await response.json();
    const destination = new URL(origin);
    if (destination.protocol !== "https:" || destination.origin !== origin || !/^[0-9a-f-]{36}$/.test(serverId))
      throw new Error("Invalid server information.");
    const invitation = input.key || "manual";
    destination.hash = new URLSearchParams({ connect: invitation, serverId }).toString();
    const app = new URL("streamerai://connect");
    app.search = new URLSearchParams({ url: origin, serverId, invitation }).toString();
    document.getElementById("warp-required").hidden = requiresWarp !== true;
    if (requiresWarp === true) {
      app.searchParams.set("warp","1");
      if (warpTeam != null) {
        if (typeof warpTeam !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(warpTeam))
          throw new Error("Invalid Cloudflare organization.");
        app.searchParams.set("warpTeam", warpTeam);
      }
      setupWarp(warpTeam);
      if (input.key && Number.isSafeInteger(expiresAt) && expiresAt > 0) {
        qrExpiresAt = expiresAt;
        app.searchParams.set("expiresAt", String(expiresAt));
      }
    }
    if (!openApp.hidden) openApp.href = app.href;
    openBrowser.href = destination.href;
    actions.hidden = false;
    heading.textContent = "Is this your server?";
    document.getElementById("destination").textContent = origin;
    document.getElementById("next").textContent = input.key
      ? "Only continue if you recognize this address. The QR invitation gives this device access."
      : "Open the server, then give the confirmation code on this device to the server owner.";
    code.value = "";
    heading.focus();
  } catch (error) {
    message.textContent = error instanceof TypeError || error.name === "TimeoutError"
      ? "Cloud pairing is unavailable. Try again when you are online."
      : error.message;
    heading.textContent = title;
    form.hidden = false;
    code.focus();
    code.select();
  }
}
function resetInvitation() {
  qrExpiresAt = 0;
  actions.hidden = true;
  warpOpen.removeAttribute("href");
  warpOpen.hidden = true;
  warpStore.removeAttribute("href");
  document.getElementById("warp-team").textContent = "";
  document.getElementById("destination").textContent = "";
  openApp.removeAttribute("href");
  openBrowser.removeAttribute("href");
  heading.textContent = title;
  form.hidden = false;
  code.focus();
}
document.getElementById("back").addEventListener("click", resetInvitation);
function checkExpiry(event) {
  if (!document.hidden && qrExpiresAt && Date.now() >= qrExpiresAt) {
    if (event.type === "click") event.preventDefault();
    resetInvitation();
    message.textContent = "This QR invitation expired. Scan a new QR or enter the latest server code.";
  }
}
document.addEventListener("visibilitychange", checkExpiry);
window.addEventListener("pageshow", checkExpiry);
openApp.addEventListener("click", checkExpiry);
openBrowser.addEventListener("click", checkExpiry);
code.addEventListener("input", () => {
  code.value = code.value.replace(/[^0-9]/g, "");
  message.textContent = "";
});
code.addEventListener("paste", (event) => {
  const digits = event.clipboardData.getData("text").replace(/[ -]/g, "");
  if (/^[0-9]{6}$/.test(digits)) {
    event.preventDefault();
    code.value = digits;
    message.textContent = "";
  }
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!form.hidden && form.reportValidity()) void findServer({ code: code.value });
});
if (/^[0-9a-f]{64}$/.test(key)) void findServer({ key });
`;
