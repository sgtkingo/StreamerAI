import { useRef, useState, type ReactNode } from "react";
import { AdminIcon } from "./AdminUI";

function GuideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children} <AdminIcon name="arrow" />
    </a>
  );
}

function WarpDeviceSetup() {
  const warp = (
    window as Window & {
      streamerDesktop?: {
        warp?: (action: "install" | "enroll", team?: string) => Promise<string>;
      };
    }
  ).streamerDesktop?.warp;
  const [team, setTeam] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const valid = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team);
  async function start(action: "install" | "enroll") {
    if (!warp || pending) return;
    setPending(true);
    setMessage(
      action === "install"
        ? "Waiting for confirmation and verifying the download…"
        : "Waiting for Cloudflare One…",
    );
    try {
      const result = await warp(action, action === "enroll" ? team : undefined);
      setMessage(
        result === "cancelled"
          ? "Cancelled."
          : result === "started"
            ? action === "install"
              ? "Complete the Windows installer, then sign in below."
              : "Finish sign-in in the browser, then connect Cloudflare One."
            : action === "install"
              ? "Could not open a verified installer. Use the official download link."
              : "Check the team name and use Cloudflare One to sign in. Existing registrations are kept.",
      );
    } catch {
      setMessage("Open Cloudflare One and sign in manually.");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="warp-device">
      <h4>Set up this device</h4>
      {warp && (
        <button
          className="button button--secondary"
          type="button"
          disabled={pending}
          onClick={() => void start("install")}
        >
          Install Cloudflare One on this PC
        </button>
      )}
      <GuideLink href="https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/download/">
        Official downloads for all devices
      </GuideLink>
      {warp && (
        <>
          <label className="field">
            <span>Cloudflare team name</span>
            <input
              value={team}
              placeholder="your-team"
              maxLength={63}
              onChange={(e) => setTeam(e.target.value.trim().toLowerCase())}
            />
          </label>
          <button
            type="button"
            className="button button--secondary"
            disabled={!valid || pending}
            onClick={() => void start("enroll")}
          >
            Start Cloudflare sign-in
          </button>
          <span role="status">{message}</span>
        </>
      )}
    </div>
  );
}
const steps = [
  {
    label: "Server",
    title: "Prepare a private HTTPS address",
    content: (
      <>
        <ol>
          <li>
            Choose a dedicated private IP, a hostname you control and a port.
            These examples use <code>10.20.30.40</code> and{" "}
            <code>https://cinema.example.com:8445</code>.
          </li>
          <li>
            Bind an HTTPS reverse proxy to the private IP. Use a certificate
            trusted by your devices. Preserve the hostname and port when
            forwarding API requests.
          </li>
          <li>
            Set <code>STREAMERAI_ADVERTISE_URL</code> to the exact HTTPS
            address. Keep <code>STREAMERAI_WEB_ORIGIN</code> on HTTPS and enable
            device pairing. Restart the server and reload this page.
          </li>
        </ol>
        <GuideLink href="https://letsencrypt.org/docs/challenge-types/#dns-01-challenge">
          Verify a certificate with DNS
        </GuideLink>
      </>
    ),
  },
  {
    label: "Tunnel",
    title: "Connect your server",
    content: (
      <>
        <ol>
          <li>
            In <strong>Networking → Tunnels</strong>, reuse a healthy
            cloudflared tunnel or create one for the server.
          </li>
          <li>
            Install the connector using Cloudflare’s instructions. Keep its
            token on the server. Confirm the connector can reach the private
            HTTPS address.
          </li>
          <li>
            Use a private network route. Leave the hostname out of public DNS.
            You can skip the public Access application and its AUD tag.
          </li>
        </ol>
        <GuideLink href="https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/private-net/cloudflared/connect-cidr/">
          Private network setup
        </GuideLink>
      </>
    ),
  },
  {
    label: "Gateway",
    title: "Restrict access before adding the route",
    content: (
      <>
        <ol>
          <li>
            Limit device enrollment to the people who need access. Enable the
            Gateway proxy for TCP and UDP.
          </li>
          <li>
            In Gateway network policies, block all traffic to the dedicated
            server IP. Add an <strong>Allow</strong> rule above this block
            matching all of the following.
          </li>
        </ol>
        <dl className="cloudflare-guide__origins">
          <dt>Identity</dt>
          <dd>Approved email or group</dd>
          <dt>Destination IP</dt>
          <dd>
            <code>10.20.30.40/32</code>
          </dd>
          <dt>Protocol and port</dt>
          <dd>TCP 8445</dd>
        </dl>
        <p>
          Check that no broader allow rule takes precedence. A block on a shared
          IP can interrupt other services.
        </p>
        <GuideLink href="https://developers.cloudflare.com/cloudflare-one/traffic-controls/network-policies/">
          Gateway network policies
        </GuideLink>
      </>
    ),
  },
  {
    label: "Route",
    title: "Route one server IP through WARP",
    content: (
      <>
        <ol>
          <li>
            Go to{" "}
            <strong>Networking → Routes → Create route → Tunnel CIDR</strong>.
            Select the tunnel and enter the single server IP, for example{" "}
            <code>10.20.30.40/32</code>.
          </li>
          <li>
            Use a device profile for the approved users in{" "}
            <strong>Traffic and DNS</strong> mode. Check its Split Tunnels list.
          </li>
          <li>
            In Include mode add the /32. In Exclude mode split the covering
            exclusion so only the server IP goes through WARP. Preserve all
            other exclusions.
          </li>
        </ol>
        <GuideLink href="https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/private-net/cloudflared/connect-cidr/">
          Calculate split tunnel exclusions
        </GuideLink>
      </>
    ),
  },
  {
    label: "DNS",
    title: "Resolve the name privately",
    content: (
      <>
        <ol>
          <li>
            Create a Gateway DNS policy for the same approved users. Match the
            exact <strong>Host</strong>, for example{" "}
            <code>cinema.example.com</code>, without a scheme or port.
          </li>
          <li>
            Choose <strong>Override</strong> and enter the private address, for
            example <code>10.20.30.40</code>.
          </li>
          <li>
            With WARP connected, confirm the name resolves to that IP. From
            outside the private network with WARP off, confirm the private site
            is unreachable.
          </li>
        </ol>
        <GuideLink href="https://developers.cloudflare.com/cloudflare-one/traffic-controls/dns-policies/#override">
          Gateway DNS override
        </GuideLink>
      </>
    ),
  },
  {
    label: "Devices",
    title: "Connect and pair a device",
    content: (
      <>
        <ol>
          <li>
            Install{" "}
            <GuideLink href="https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/manual-deployment/">
              Cloudflare One Client
            </GuideLink>
            . Sign in to your organization with its team name and wait for{" "}
            <strong>Connected</strong>.
          </li>
          <li>
            Open the connection link or enter the full private HTTPS address in
            StreamerAI, including any custom port.
          </li>
          <li>
            At <strong>Connect this device</strong>, enter a name and select{" "}
            <strong>Show pairing code</strong>. On an approved device, confirm
            the matching code under <strong>Administration → Devices</strong>.
            Owners can also choose <strong>Sign in on this device</strong> and
            enter the Master PIN. A new hostname may require pairing again.
          </li>
          <li>
            From a different network, open a profile, play a video and seek
            forward.
          </li>
        </ol>
        <WarpDeviceSetup />
        <GuideLink href="https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/device-enrollment/">
          Cloudflare device enrollment permissions
        </GuideLink>
      </>
    ),
  },
];

export function CloudflareTunnelGuide({ children }: { children: ReactNode }) {
  const [stepIndex, setStepIndex] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const step = steps[stepIndex];

  function moveStep(index: number) {
    setStepIndex(index);
    titleRef.current?.focus();
  }

  return (
    <>
      <nav
        aria-label="Cloudflare setup steps"
        className="cloudflare-guide__navigation"
      >
        <ol>
          {steps.map(({ label }, index) => (
            <li key={label}>
              <button
                type="button"
                aria-current={index === stepIndex ? "step" : undefined}
                onClick={() => setStepIndex(index)}
              >
                <span aria-hidden="true">{index + 1}</span>
                {label}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="cloudflare-tunnel__layout">
        <section
          className="cloudflare-tunnel__panel cloudflare-guide"
          aria-labelledby="cloudflare-guide-title"
        >
          <div className="cloudflare-guide__body">
            <h3
              id="cloudflare-guide-title"
              ref={titleRef}
              tabIndex={-1}
              aria-live="polite"
            >
              {step.title}
            </h3>
            {step.content}
          </div>
          <div className="cloudflare-guide__controls">
            <button
              type="button"
              className="button button--secondary"
              disabled={stepIndex === 0}
              onClick={() => moveStep(stepIndex - 1)}
            >
              Back
            </button>
            <button
              type="button"
              className="button button--secondary"
              disabled={stepIndex === steps.length - 1}
              onClick={() => moveStep(stepIndex + 1)}
            >
              Next
            </button>
          </div>
          <details className="cloudflare-guide__help">
            <summary>Troubleshoot a connection</summary>
            <dl>
              <dt>Name cannot be resolved</dt>
              <dd>
                Check the team, Gateway DNS override and the device profile. Use
                Traffic and DNS mode.
              </dd>
              <dt>Connection times out</dt>
              <dd>
                Check the /32 route, split tunnel exclusions, network policy
                order and proxy port. Another VPN may control DNS or routing.
              </dd>
              <dt>Certificate warning</dt>
              <dd>
                Verify the certificate chain, expiration and hostname. Keep
                certificate verification enabled.
              </dd>
              <dt>Enrollment request is invalid</dt>
              <dd>
                Check enrollment permissions and start a fresh sign-in in
                Cloudflare One Client.
              </dd>
              <dt>Moving from a public address</dt>
              <dd>
                Test private playback first. Remove only the published hostname
                route and its public DNS record. Keep the connector, private
                route and Gateway policies.
              </dd>
            </dl>
          </details>
        </section>
        {children}
      </div>
    </>
  );
}
