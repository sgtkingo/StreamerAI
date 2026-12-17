# Private remote access with Cloudflare One (WARP)

Open **Administration → Device access → Connection → Cloudflare One (WARP)** from a paired
owner device. The guide shows the advertised HTTPS address and a connection
link containing the server ID.

The server checks local cloudflared readiness on loopback ports 20241 through
20245 and verifies the HTTPS gateway against the installation ID. It checks
local IPv4 interfaces with the advertised hostname and certificate, so private
DNS is not required on the server. Checks refresh every 30 seconds while
the page is visible. Connectors on other hosts, in other containers or on
custom ports may be invisible. Multiple connectors can serve different
tunnels. Verify the private route from an enrolled device as well.

**This device** shows the Windows or Linux desktop client status. In a browser,
**Check WARP** sends a test request to Cloudflare and only describes that
request. The server itself does not need a Cloudflare One client.
Complete the checks below before sharing the link.

When the private address is ready, enable **Use WARP for auto-connect**.
The server shares its private HTTPS address. To prefill sign-in, enter the
short Zero Trust team name (for example, `home-cinema`) and choose **Save
team**. If the server can read a local Cloudflare One registration, it
suggests the short name for review. In the Windows or Linux desktop client,
choose **Use team from this device** to share a local registration with the
form when it is empty. A tunnel alone does not provide the team name.
Only a saved name is included in invitations. Anyone who can resolve the QR or code can see this name. Leave it
blank for manual entry. Never enter a token or password. Changing the team
or the switch ends the current invitation. Disabling WARP clears the name.
Generate a fresh QR and code after the change.

For self-hosted StreamerAI Cloud deployments, apply the D1 migrations through
`0015_connection_warp_team.sql` before updating the Worker. Older clients
can continue using the WARP prompt without the team name.

The switch is off by default. It controls invitations independently of
the WARP connection on the device used to administer the server. Keep
network access restrictions in Cloudflare and on the server.

## 1. Prepare private HTTPS

Use a dedicated IP reachable from the connector. Replace the example
`10.20.30.40`, `cinema.example.com` and port `8445` throughout. Use a name
you control and a trusted certificate covering that name. Arrange renewal,
for example with [DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge).
Keep the listener on the private interface and restrict other paths to it
with the host firewall. Leave this hostname out of public DNS.

Set the following in the StreamerAI server environment. Keep
`STREAMERAI_WEB_ORIGIN` on your existing local HTTPS origin if you have one.

```dotenv
STREAMERAI_ACCESS_MODE=paired
STREAMERAI_WEB_ORIGIN=https://localhost:8443
STREAMERAI_ADVERTISE_URL=https://cinema.example.com:8445
```

Restart the server after changing the environment. The advertised URL is
also used by LAN discovery. Make sure local clients can resolve and reach it,
or keep the original local address handy for manual connections.

For a native installation, a separate Caddy listener on the same host can
use the bundled loopback services. The API needs the original Host including
the port. The static gateway on port 8444 expects a hostname without a custom
port. Use your own certificate paths and keep the bundled gateway running.

```caddyfile
https://cinema.example.com:8445 {
	bind 10.20.30.40
	tls /path/to/fullchain.pem /path/to/key.pem
	handle /api/* {
		reverse_proxy 127.0.0.1:4400 {
			flush_interval -1
		}
	}
	handle {
		reverse_proxy 127.0.0.1:8444 {
			header_up Host cinema.example.com
		}
	}
}
```

For Docker Compose, proxy all paths to `web:8080` from the same Docker
network and preserve Host including the port. If the proxy runs on the host,
use `STREAMERAI_WEB_BIND=127.0.0.1` and forward to `127.0.0.1:8080`.
Recreate the affected containers after changing their environment. Check
that direct access to the unencrypted port is restricted.

## 2. Connect the server

Reuse an existing healthy `cloudflared` tunnel or install a connector from
**Networking → Tunnels**. Keep the token on the server. Confirm the
connector can reach the private listener. Use a private network route.

## 3. Restrict access before routing traffic

Set [device enrollment permissions](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/device-enrollment/)
for approved identities. Enable the Gateway proxy for TCP and UDP.
Configure [Gateway network policies](https://developers.cloudflare.com/cloudflare-one/traffic-controls/network-policies/)
with a block for the entire dedicated IP, then place a narrow allow rule above it.
Check for broader rules that might take precedence.

| Order | Action | Identity | Destination | Protocol and port |
| --- | --- | --- | --- | --- |
| 1 | Allow | Approved users or group | `10.20.30.40/32` | TCP 8445 |
| 2 | Block | Everyone | `10.20.30.40/32` | All |

Use a dedicated address so this block does not disrupt unrelated services.

## 4. Route one IP

Create a [Tunnel CIDR route](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/private-net/cloudflared/connect-cidr/)
for `10.20.30.40/32` through the connector. Select **Traffic and DNS** in
the intended device profile. In Split Tunnels Include mode add the /32.
In Exclude mode split any covering exclusion around the /32, preserving
all other exclusions.

## 5. Resolve the name privately

Create a [Gateway DNS Override policy](https://developers.cloudflare.com/cloudflare-one/traffic-controls/dns-policies/#override)
for the approved users. Match the exact **Host** `cinema.example.com` and
return `10.20.30.40`. Omit the scheme and port in this rule.

## 6. Connect and test a device

On a new device, open the invitation or enter the server code. Check the
address and team with the owner before continuing. This organization can
manage traffic on your device. Keep existing work registrations unless
your administrator approves a change.

- **Android** offers Google Play when Cloudflare One Agent is missing.
  Return to StreamerAI after installing it. Open the agent, confirm the
  team, sign in, approve the VPN profile and enable WARP. Return to the app
  to check the server. If the agent cannot open the enrollment link, enter
  the team manually.
- **Windows** offers to download and verify the Cloudflare installer.
  Complete setup and accept Cloudflare's terms in the official client.
- **Linux** offers the [official repository instructions](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/download/linux-package-repository/).
  Configure Cloudflare's signed repository before using the package command.
- **Windows and Linux** use `warp-cli` when available. Confirm each sign-in
  and connection prompt, complete authentication in the browser, then check
  the server. When registration cannot be determined, use the official
  client to sign in manually.
- **Mobile web (iPhone, iPad and Android)** supports QR and six-digit codes.
  Check the server address and team on the hosted page. Tap **Open Cloudflare
  One Agent** to [prefill the team](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/manual-deployment/#enroll-using-a-url).
  If needed, use the App Store or Google Play link, then return to the page.
  Android Chrome can also [fall back to Google Play](https://developer.chrome.com/docs/android/intents)
  if the app cannot open. On iOS use Safari. If your browser blocks the link,
  open the agent manually. If no team was shared, ask the owner for its name.
  Sign in, approve the VPN profile, connect and return to **Continue in this
  browser**. Only the team name is passed to the agent.

Invitations rotate after five minutes. If a QR expires during setup, use a
fresh one or request manual approval. Keep the existing Cloudflare setup.

On a Windows PC running the StreamerAI desktop client, open **Devices**
in the guide and choose **Install Cloudflare One on this PC**. Confirm in
the native dialog and complete Windows setup. The client checks the pinned
installer size and SHA-256 before opening it. Enter the short team name,
choose **Start Cloudflare sign-in** and complete authentication in the
browser. An existing registration is never deleted by StreamerAI.

To set up and check access manually, follow these steps.

1. [Install Cloudflare One Client](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/manual-deployment/).
   Sign in with the organization’s short team name and wait for **Connected**.
2. Off the home network, verify the hostname resolves to the private IP.
   Open `https://cinema.example.com:8445/api/v1/installation/discovery` and
   check that the returned URL matches, including the port.
3. Open the StreamerAI connection link or enter the full HTTPS address.
   At **Connect this device**, select **Show pairing code** and approve
   the matching code on an existing device under **Administration → Devices**.
   The owner can also use the household Master PIN. A new hostname may
   require pairing again.
4. Open a profile, play a video and seek forward. On an external network
   without WARP, verify that a fresh connection to the private site fails.

## Migrate from a public hostname

Keep local administration available. Verify private playback first. Back up
the tunnel configuration and DNS record. Remove only the published route
for the old hostname and its public DNS record. Keep the connector, private
route, Gateway policies and any other applications using the tunnel.
Check public DNS after cache expiry and test WARP again.

StreamerAI ignores old public registrations. Updating the server leaves
Cloudflare DNS and routing unchanged. On devices that saved the old hostname,
choose the private server address and pair again if prompted.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Enrollment request is invalid | Check enrollment permissions and start a fresh sign-in in Cloudflare One Client. |
| Hostname cannot be resolved | Check the team, device profile, DNS override and competing VPN or DNS settings. |
| Connection times out | Check the /32, split tunnels, network policy order, listener port and host firewall. |
| Certificate warning | Check the hostname, certificate chain and expiry. Keep certificate verification enabled. |
| Host or origin rejected | Preserve the full Host on API requests. Compare both HTTPS server settings and the discovery URL. |
| No connection link in Connection | Use a paired owner session on the local server. Check the advertised HTTPS address, restart the server and reload Connection. |
