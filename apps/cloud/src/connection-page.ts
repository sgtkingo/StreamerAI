export const connectionPage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to StreamerAI</title><link rel="stylesheet" href="/assets/auth.css"><script src="/assets/connect.js" defer></script></head>
<body><main><div class="brand">STREAMER AI</div><h1>Connect to your home server</h1>
<form id="connection-code"><label for="code">Six-digit server code</label>
<input id="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" required>
<button type="submit">Find server</button></form>
<p id="message" role="status"></p><div id="actions" hidden>
<p><a id="open-app">Open StreamerAI app</a></p><p><a id="open-browser">Continue in this browser</a></p>
</div></main></body></html>`;

export const connectionScript = `
const form = document.getElementById("connection-code");
const message = document.getElementById("message");
const actions = document.getElementById("actions");
const key = location.hash.slice(1);
if (key) history.replaceState(null, "", location.pathname);

async function findServer(input) {
  form.hidden = true;
  actions.hidden = true;
  message.textContent = "Finding your home server…";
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
    const { origin, serverId } = await response.json();
    const destination = new URL(origin);
    if (destination.protocol !== "https:" || destination.origin !== origin || !/^[0-9a-f-]{36}$/.test(serverId))
      throw new Error("Invalid server information.");
    const invitation = input.key || "manual";
    destination.hash = new URLSearchParams({ connect: invitation, serverId }).toString();
    const app = new URL("streamerai://connect");
    app.search = new URLSearchParams({ url: origin, serverId, invitation }).toString();
    document.getElementById("open-app").href = app.href;
    document.getElementById("open-browser").href = destination.href;
    actions.hidden = false;
    message.textContent = "Choose where to open your home server.";
  } catch (error) {
    message.textContent = error instanceof TypeError || error.name === "TimeoutError"
      ? "Cloud pairing is unavailable. Try again when you are online."
      : error.message;
    form.hidden = false;
  }
}
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void findServer({ code: document.getElementById("code").value });
});
if (/^[0-9a-f]{64}$/.test(key)) void findServer({ key });
`;
