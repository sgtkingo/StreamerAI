# Remote access through Cloudflare Tunnel

The household owner can configure one Cloudflare Access hostname in
**Administration → Services → Cloudflare Tunnel**. Complete local household
setup with paired device access first. StreamerAI verifies the Access assertion
for API requests to the registered hostname and still requires its own paired
device for household data.

## Set up the public HTTPS address

The guide above the form goes from **DNS → Tunnel → Access app → Route →
StreamerAI → Devices**.

1. **DNS.** Add your domain to Cloudflare and wait for it to become **Active**.
   If switching nameservers, compare the imported records with your existing
   DNS first. Choose a subdomain such as `cinema.example.com` for StreamerAI.
   Cloudflare will add its DNS record when you publish the route.
   [Cloudflare DNS setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/)
2. **Tunnel.** In **Zero Trust → Networking → Tunnels**, create a
   named **Cloudflared** tunnel. Follow the install instructions for the server
   OS. On 64-bit Windows, install the 64-bit MSI and run Cloudflare's displayed
   command in Command Prompt as administrator. With Docker Compose, run
   `cloudflared` on the same network as StreamerAI. Keep the tunnel token with
   the connector installation and wait for Cloudflare to confirm the connection.
   [Cloudflare Tunnel installation](https://developers.cloudflare.com/tunnel/get-started/)
3. **Access app.** Configure the client session before creating the application.
   Under **Access controls → Access settings → Cloudflare One Client
   authentication**, enable authentication using the client session and save a
   **Session duration** such as 8 hours.
   [Cloudflare client sessions](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/configure/client-sessions/)

   Go to **Access controls → Applications →
   Create new application → Self-hosted and private**. Add a **Public DNS**
   destination for a hostname such as `cinema.example.com` and leave the path
   blank. Create an **Allow** policy with **Include → Emails** and list the
   intended users. Under **Authentication**, turn on **Authenticate with
   Cloudflare One Client** and create the application. Reopen it and copy the
   64-character **Application Audience (AUD) tag** from **Additional settings**.
   Find your team domain under **Access settings → Manage your App Launcher**.
   [Cloudflare Access application setup](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)
4. **Route.** In the tunnel, select **Routes → Add route →
   Published application**. Use the same hostname and leave the path blank.
   Set **Service URL** to `http://127.0.0.1:8444` for native Windows or Linux
   on the same machine, or `http://web:8080` for Docker Compose on a shared
   network. In **Additional application settings → Access**, enable
   **Protect with Access**, enter the short team name (for
   `team.cloudflareaccess.com`, enter `team`), and paste the application's AUD
   tag. Keep the default HTTP Host Header. Select **Add route** to create the
   tunnel CNAME. In the domain's **Cache Rules**, match **Hostname** to the
   subdomain and select **Bypass cache**. The connector uses an outbound
   connection, so you can set it up without port forwarding.
   [Cloudflare route protection](https://developers.cloudflare.com/tunnel/reference/origin-parameters/#access-settings) ·
   [Cache Rules settings](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/#cache-eligibility)
5. **StreamerAI.** Open administration through the local server
   address and go to **Services → Cloudflare Tunnel**. Enter the public HTTPS
   address (for example `https://cinema.example.com`), the full Access team
   domain (for example `team.cloudflareaccess.com`), and the same AUD tag used
   on the route. Select **Save tunnel settings**.
6. **Devices.** Go to **Team & Resources → Devices → Device
   profiles → Management** and select **Manage** under **Device enrollment
   permissions**. Create an **Allow** policy with **Include → Emails** or add an
   existing policy that matches the people who may enroll devices. Set an
   available sign-in method such as One-time PIN. Save the policy and select
   **Save** on the enrollment permissions page. These permissions are configured
   separately from the Access application.
   [Cloudflare device enrollment permissions](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/device-enrollment/)

   On the remote device, choose the organization mode
   in **Cloudflare One Client**, enter the short team name and complete the
   sign-in opened by the app. Select **Connect** if needed and wait for
   **Connected**. Enter the plain HTTPS address in the StreamerAI client or
   use the optional connection link shown in administration, which also
   includes the expected server identity. Pair the device and verify that
   you can open the household in the client from another network.
   [Cloudflare One Client installation and sign-in](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/manual-deployment/)

## Troubleshoot a connection

| What you see | What to check |
| --- | --- |
| `allow_authenticate_via_warp` when creating the Access app | Save the account's Cloudflare One Client session duration under **Access app** and retry. |
| `Enrollment request is invalid` | Verify enrollment permissions under **Devices**, then start a fresh sign-in from Cloudflare One Client so it can issue a new browser enrollment request. |
| The browser works but the StreamerAI client cannot connect | Check that Cloudflare One Client is connected to the correct organization and that client authentication is enabled on the Access application. Sign in again if the session expired. Once Access succeeds, complete StreamerAI device pairing. |
| `502 Bad Gateway` | Check that StreamerAI is running and that `cloudflared` can reach the Service URL under **Route**. For a loopback URL the connector must be on the server. |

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
