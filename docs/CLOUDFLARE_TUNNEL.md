# Remote access through Cloudflare Tunnel

The household owner can configure one Cloudflare Access hostname in
**Administration → Services → Cloudflare Tunnel**. Complete local household
setup with paired device access first. StreamerAI verifies the Access assertion
for API requests to the registered hostname and still requires its own paired
device for household data.

1. In Cloudflare, create a self-hosted **Access application** that covers the
   entire custom HTTPS hostname, including API paths. Allow only the intended
   users and enable **Authenticate with Cloudflare One Client** (WARP). Copy
   the Access team domain and the application's AUD tag.
2. Set up a named, remotely managed Cloudflare Tunnel and run `cloudflared` as
   an OS service on the home server. Use the install command from Cloudflare
   on the server. Keep the tunnel token with `cloudflared`.
3. Configure the published application route for the same hostname. For native
   Windows or Linux installations, use `http://127.0.0.1:8444` from the same
   machine. With Docker Compose, run `cloudflared` on the same Docker network
   and use `http://web:8080`. Preserve the original HTTP Host header, enable
   **Protect with Access**, and configure Cloudflare to bypass caching for the
   hostname. The native origin port binds to loopback. Keep that port closed
   to incoming network traffic.
4. Open StreamerAI through its local address. Enter the HTTPS address, team
   domain and AUD tag in **Administration → Services → Cloudflare Tunnel**.
   The form saves the hostname and validation settings. It also generates a
   connection link containing the expected server identity.
5. On the remote device, sign in with your organization's Cloudflare One
   Client and connect it. Paste the HTTPS address or generated connection link
   into the StreamerAI client, then pair the device the usual way. When
   authentication expires, reconnect Cloudflare One Client before retrying.
   A browser's Access cookies are separate from the desktop and Android clients.

Removing the address in local administration disables StreamerAI access
through that hostname. Remove the published route from Cloudflare when
decommissioning the tunnel.

## Private route for media playback

Cloudflare applies its video and large-transfer terms to public hostname
routes on Free, Pro and Business plans. Cloudflare says the restriction does
not apply to [private network routes](https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/#large-file-and-streaming-traffic-through-tunnel).
For regular remote playback, use a private Tunnel route with Cloudflare One
Client:

1. Provide StreamerAI through a private HTTPS reverse proxy with a certificate
   trusted by your client devices. Preserve the request's Host header.
2. Set `STREAMERAI_ADVERTISE_URL` to that private HTTPS origin on the StreamerAI
   server. Keep `STREAMERAI_WEB_ORIGIN` on HTTPS as well. Leave paired device
   access enabled.
3. Configure the private route and DNS in Cloudflare so the proxy is reachable
   only by your enrolled devices. Enter the private HTTPS address in the
   StreamerAI client after connecting Cloudflare One Client.

The private route uses StreamerAI's existing HTTPS connection and pairing
flow. The **Cloudflare Tunnel** form above is for the public hostname route
protected by Cloudflare Access.

See the official guides for [Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/),
[origin protection](https://developers.cloudflare.com/tunnel/reference/origin-parameters/#access),
and [Cloudflare One Client authentication](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/).
