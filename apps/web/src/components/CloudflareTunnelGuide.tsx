import { useRef, useState, type ReactNode } from "react";
import { AdminIcon } from "./AdminUI";

function GuideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children} <AdminIcon name="arrow" />
    </a>
  );
}

const steps = [
  {
    label: "DNS",
    title: "Activate your domain",
    content: (
      <>
        <ol>
          <li>
            Add your domain to Cloudflare and follow the activation
            instructions. If changing nameservers, check that your existing DNS
            records were imported.
          </li>
          <li>
            Wait until the domain shows <strong>Active</strong>.
          </li>
          <li>
            Choose a subdomain for StreamerAI, such as{" "}
            <code>cinema.example.com</code>. Cloudflare creates its DNS record
            when you publish the route.
          </li>
        </ol>
        <GuideLink href="https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/">
          Cloudflare DNS setup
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
            In <strong>Zero Trust → Networking → Tunnels</strong>, create and
            name a <strong>Cloudflared</strong> tunnel.
          </li>
          <li>
            Choose your server OS and run Cloudflare's installation command on
            the server. On Windows, install the matching MSI and run the command
            in Command Prompt as administrator. For Docker Compose, put the
            connector on the StreamerAI network.
          </li>
          <li>
            Wait for the tunnel to show <strong>Healthy</strong>. Keep the
            tunnel token with the connector installation.
          </li>
        </ol>
        <GuideLink href="https://developers.cloudflare.com/tunnel/get-started/">
          Install cloudflared
        </GuideLink>
      </>
    ),
  },
  {
    label: "Access app",
    title: "Create an Access application",
    content: (
      <>
        <ol>
          <li>
            Go to{" "}
            <strong>
              Access controls → Access settings → Cloudflare One Client
              authentication
            </strong>
            . Enable client authentication and save a{" "}
            <strong>Session duration</strong>, such as 8 hours.
          </li>
          <li>
            Go to{" "}
            <strong>
              Access controls → Applications → Create new application →
              Self-hosted and private
            </strong>
            . Add a <strong>Public DNS</strong> destination for the chosen
            hostname and leave the path blank.
          </li>
          <li>
            Create an <strong>Allow</strong> policy with{" "}
            <strong>Include → Emails</strong> and list the intended users. Under{" "}
            <strong>Authentication</strong>, enable{" "}
            <strong>Authenticate with Cloudflare One Client</strong> and create
            the application.
          </li>
          <li>
            Reopen the app and copy its{" "}
            <strong>Application Audience (AUD) tag</strong> from{" "}
            <strong>Additional settings</strong>. Find your team domain under{" "}
            <strong>Access settings → Manage your App Launcher</strong>.
          </li>
        </ol>
        <GuideLink href="https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/">
          Cloudflare Access setup
        </GuideLink>
      </>
    ),
  },
  {
    label: "Route",
    title: "Publish a protected route",
    content: (
      <>
        <ol>
          <li>
            Open your tunnel and select{" "}
            <strong>Routes → Add route → Published application</strong>. Use the
            Access app hostname and leave the path blank.
          </li>
          <li>
            Enter the <strong>Service URL</strong>.
            <dl className="cloudflare-guide__origins">
              <dt>Windows or Linux</dt>
              <dd>
                <code>http://127.0.0.1:8444</code>
              </dd>
              <dt>Docker Compose</dt>
              <dd>
                <code>http://web:8080</code>
              </dd>
            </dl>
          </li>
          <li>
            Open <strong>Additional application settings → Access</strong> and
            enable <strong>Protect with Access</strong>. Enter the short team
            name (<code>team</code> from <code>team.cloudflareaccess.com</code>)
            and the Access app's AUD tag. Keep the default HTTP Host Header.
          </li>
          <li>
            Select <strong>Add route</strong> to create the DNS record. In the
            domain's <strong>Cache Rules</strong>, match the hostname and select{" "}
            <strong>Bypass cache</strong>.
          </li>
        </ol>
        <GuideLink href="https://developers.cloudflare.com/tunnel/reference/origin-parameters/#access-settings">
          Cloudflare route protection
        </GuideLink>
      </>
    ),
  },
  {
    label: "StreamerAI",
    title: "Save the public address",
    content: (
      <p>
        Open Administration at the local server address as the paired household
        owner. Enter the public HTTPS address, the full Cloudflare Access team
        domain and the same AUD tag you used for the published route.
      </p>
    ),
  },
  {
    label: "Devices",
    title: "Enroll and pair a remote device",
    content: (
      <>
        <ol>
          <li>
            In{" "}
            <strong>
              Team &amp; Resources → Devices → Device profiles → Management
            </strong>
            , open <strong>Device enrollment permissions</strong>. Add an{" "}
            <strong>Allow</strong> policy for the intended emails, check the
            sign-in method and save the page.
          </li>
          <li>
            On the remote device, choose the organization mode in{" "}
            <strong>Cloudflare One Client</strong>. Enter the short team name
            and complete the sign-in it opens. Select <strong>Connect</strong>{" "}
            if needed.
          </li>
          <li>
            Enter the saved HTTPS address in the StreamerAI client, or use the
            optional connection link. Pair the device and test from another
            network.
          </li>
        </ol>
        <GuideLink href="https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/device-enrollment/">
          Cloudflare device enrollment permissions
        </GuideLink>
      </>
    ),
  },
];

export function CloudflareTunnelGuide({
  children,
  onOpenSettings,
}: {
  children: ReactNode;
  onOpenSettings?: () => void;
}) {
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
            {step.label === "StreamerAI" && onOpenSettings && (
              <button
                type="button"
                className="button button--secondary"
                onClick={onOpenSettings}
              >
                Go to tunnel settings
              </button>
            )}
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
              <dt>
                <code>allow_authenticate_via_warp</code>
              </dt>
              <dd>
                Save the Cloudflare One Client session duration in Access
                settings and retry creating the application.
              </dd>
              <dt>Enrollment request is invalid</dt>
              <dd>
                Check device enrollment permissions and start a fresh sign-in
                from Cloudflare One Client.
              </dd>
              <dt>The browser works but the client cannot connect</dt>
              <dd>
                Check that Cloudflare One Client is connected to your
                organization and that the Access app allows client
                authentication. Then check StreamerAI device pairing.
              </dd>
              <dt>502 Bad Gateway</dt>
              <dd>
                Check that cloudflared can reach the route's Service URL. A
                loopback URL requires the connector to run on the StreamerAI
                server.
              </dd>
            </dl>
          </details>
        </section>
        {children}
      </div>
    </>
  );
}
