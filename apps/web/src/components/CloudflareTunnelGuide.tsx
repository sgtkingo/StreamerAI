import { useTranslation } from "../i18n";
import { mobileWarpTargets } from "@streamer-ai/contracts";
import { useRef, useState, type ReactNode } from "react";
import { AdminIcon } from "./AdminUI";

function GuideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children} <AdminIcon name="arrow" />
    </a>
  );
}

function WarpDeviceSetup({ savedTeam }: { savedTeam?: string }) {
  const t = useTranslation();
  const warp = (
    window as Window & {
      streamerDesktop?: {
        warp?: (action: "install" | "enroll", team?: string) => Promise<string>;
      };
    }
  ).streamerDesktop?.warp;
  const mobile = mobileWarpTargets.find(
    (target) =>
      new RegExp(target.pattern, "i").test(navigator.userAgent) &&
      (!target.touch || navigator.maxTouchPoints > 1),
  );
  const [draft, setTeam] = useState<string>();
  const team = draft ?? savedTeam ?? "";
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const valid = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team);
  async function start(action: "install" | "enroll") {
    if (!warp || pending) return;
    setPending(true);
    setMessage(
      action === "install"
        ? t("Waiting for confirmation and verifying the download…")
        : t("Waiting for Cloudflare One…"),
    );
    try {
      const result = await warp(action, action === "enroll" ? team : undefined);
      setMessage(
        result === "cancelled"
          ? t("Cancelled.")
          : result === "started"
            ? action === "install"
              ? t("Complete the Windows installer, then sign in below.")
              : t("Finish sign-in in the browser, then connect Cloudflare One.")
            : action === "install"
              ? t(
                  "Could not open a verified installer. Use the official download link.",
                )
              : t(
                  "Check the team name and use Cloudflare One to sign in. Existing registrations are kept.",
                ),
      );
    } catch {
      setMessage(t("Open Cloudflare One and sign in manually."));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="warp-device">
      <h4>{t("Set up this device")}</h4>
      {mobile && (
        <>
          {valid ? (
            <>
              <span>
                {t("Only join")} <strong>{team}</strong>{" "}
                {t(
                  "if you recognize this organization. It can manage network traffic on this device.",
                )}
              </span>
              <a
                className="button button--secondary"
                href={mobile.open.replace("{team}", team)}
                rel="noreferrer"
              >
                {t("Open Cloudflare One Agent")}
              </a>
            </>
          ) : (
            <span>
              {t(
                "Ask the server owner for the team name and enter it in Cloudflare One Agent.",
              )}
            </span>
          )}
          <GuideLink href={mobile.store}>{mobile.label}</GuideLink>
          <span>
            {t(
              "Sign in, approve the VPN profile and connect. If the link does not work, open Cloudflare One Agent manually.",
            )}
          </span>
        </>
      )}
      {warp && (
        <button
          className="button button--secondary"
          type="button"
          disabled={pending}
          onClick={() => void start("install")}
        >
          {t("Install Cloudflare One on this PC")}
        </button>
      )}
      {!mobile && (
        <GuideLink href="https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/download/">
          {t("Official downloads for all devices")}
        </GuideLink>
      )}
      {warp && (
        <>
          <label className="field">
            <span>{t("Cloudflare team name")}</span>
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
            {t("Start Cloudflare sign-in")}
          </button>
          <span role="status">{message}</span>
        </>
      )}
    </div>
  );
}
export function CloudflareTunnelGuide({
  children,
  savedTeam,
}: {
  children: ReactNode;
  savedTeam?: string;
}) {
  const t = useTranslation();
  const [stepIndex, setStepIndex] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const steps = [
    {
      label: t("Server"),
      title: t("Prepare a private HTTPS address"),
      content: (
        <>
          <ol>
            <li>
              {t(
                "Choose a dedicated private IP, a hostname you control and a port. These examples use",
              )}{" "}
              <code>10.20.30.40</code> {t("and")}{" "}
              <code>https://cinema.example.com:8445</code>.
            </li>
            <li>
              {t(
                "Bind an HTTPS reverse proxy to the private IP. Use a certificate trusted by your devices. Preserve the hostname and port when forwarding API requests.",
              )}
            </li>
            <li>
              {t("Set")} <code>STREAMERAI_ADVERTISE_URL</code>{" "}
              {t("to the exact HTTPS address. Keep")}{" "}
              <code>STREAMERAI_WEB_ORIGIN</code>{" "}
              {t(
                "on HTTPS and enable device pairing. Restart the server and reload this page.",
              )}
            </li>
          </ol>
          <GuideLink href="https://letsencrypt.org/docs/challenge-types/#dns-01-challenge">
            {t("Verify a certificate with DNS")}
          </GuideLink>
        </>
      ),
    },
    {
      label: t("Tunnel"),
      title: t("Connect your server"),
      content: (
        <>
          <ol>
            <li>
              {t("In")} <strong>{t("Networking → Tunnels")}</strong>
              {t(
                ", reuse a healthy cloudflared tunnel or create one for the server.",
              )}
            </li>
            <li>
              {t(
                "Install the connector using Cloudflare’s instructions. Keep its token on the server. Confirm the connector can reach the private HTTPS address.",
              )}
            </li>
            <li>
              {t(
                "Use a private network route. Leave the hostname out of public DNS.",
              )}
            </li>
          </ol>
          <GuideLink href="https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/private-net/cloudflared/connect-cidr/">
            {t("Private network setup")}
          </GuideLink>
        </>
      ),
    },
    {
      label: t("Gateway"),
      title: t("Restrict access before adding the route"),
      content: (
        <>
          <ol>
            <li>
              {t(
                "Limit device enrollment to the people who need access. Enable the Gateway proxy for TCP and UDP.",
              )}
            </li>
            <li>
              {t(
                "In Gateway network policies, block all traffic to the dedicated server IP. Add an",
              )}{" "}
              <strong>{t("Allow")}</strong>{" "}
              {t("rule above this block matching all of the following.")}
            </li>
          </ol>
          <dl className="cloudflare-guide__origins">
            <dt>{t("Identity")}</dt>
            <dd>{t("Approved email or group")}</dd>
            <dt>{t("Destination IP")}</dt>
            <dd>
              <code>10.20.30.40/32</code>
            </dd>
            <dt>{t("Protocol and port")}</dt>
            <dd>TCP 8445</dd>
          </dl>
          <p>
            {t(
              "Check that no broader allow rule takes precedence. A block on a shared IP can interrupt other services.",
            )}
          </p>
          <GuideLink href="https://developers.cloudflare.com/cloudflare-one/traffic-controls/network-policies/">
            {t("Gateway network policies")}
          </GuideLink>
        </>
      ),
    },
    {
      label: t("Route"),
      title: t("Route one server IP through WARP"),
      content: (
        <>
          <ol>
            <li>
              {t("Go to")}{" "}
              <strong>
                {t("Networking → Routes → Create route → Tunnel CIDR")}
              </strong>
              {t(
                ". Select the tunnel and enter the single server IP, for example",
              )}{" "}
              <code>10.20.30.40/32</code>.
            </li>
            <li>
              {t("Use a device profile for the approved users in")}{" "}
              <strong>{t("Traffic and DNS")}</strong>{" "}
              {t("mode. Check its Split Tunnels list.")}
            </li>
            <li>
              {t(
                "In Include mode add the /32. In Exclude mode split the covering exclusion so only the server IP goes through WARP. Preserve all other exclusions.",
              )}
            </li>
          </ol>
          <GuideLink href="https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/private-net/cloudflared/connect-cidr/">
            {t("Calculate split tunnel exclusions")}
          </GuideLink>
        </>
      ),
    },
    {
      label: "DNS",
      title: t("Resolve the name privately"),
      content: (
        <>
          <ol>
            <li>
              {t(
                "Create a Gateway DNS policy for the same approved users. Match the exact",
              )}{" "}
              <strong>{t("Host")}</strong>
              {t(", for example")} <code>cinema.example.com</code>
              {t(", without a scheme or port.")}
            </li>
            <li>
              {t("Choose")} <strong>{t("Override")}</strong>{" "}
              {t("and enter the private address, for example")}{" "}
              <code>10.20.30.40</code>.
            </li>
            <li>
              {t(
                "With WARP connected, confirm the name resolves to that IP. From outside the private network with WARP off, confirm the private site is unreachable.",
              )}
            </li>
          </ol>
          <GuideLink href="https://developers.cloudflare.com/cloudflare-one/traffic-controls/dns-policies/#override">
            {t("Gateway DNS override")}
          </GuideLink>
        </>
      ),
    },
    {
      label: t("Devices"),
      title: t("Connect and pair a device"),
      content: (
        <>
          <ol>
            <li>
              {t("Install")}{" "}
              <GuideLink href="https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/manual-deployment/">
                {t("Cloudflare One Client")}
              </GuideLink>
              {t(
                ". Sign in to your organization with its team name and wait for",
              )}{" "}
              <strong>{t("Connected")}</strong>.
            </li>
            <li>
              {t(
                "Open the connection link or enter the full private HTTPS address in StreamerAI, including any custom port.",
              )}
            </li>
            <li>
              {t("At")} <strong>{t("Connect this device")}</strong>
              {t(", enter a name and select")}{" "}
              <strong>{t("Show pairing code")}</strong>
              {t(
                ". On an approved device, confirm the matching code under",
              )}{" "}
              <strong>{t("Administration → Devices")}</strong>
              {t(". Owners can also choose")}{" "}
              <strong>{t("Sign in on this device")}</strong>{" "}
              {t(
                "and enter the Master PIN. A new hostname may require pairing again.",
              )}
            </li>
            <li>
              {t(
                "From a different network, open a profile, play a video and seek forward.",
              )}
            </li>
          </ol>
          <GuideLink href="https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/device-enrollment/">
            {t("Cloudflare device enrollment permissions")}
          </GuideLink>
        </>
      ),
    },
  ];

  const step = steps[stepIndex];

  function moveStep(index: number) {
    setStepIndex(index);
    titleRef.current?.focus();
  }

  return (
    <>
      <nav
        aria-label={t("Cloudflare setup steps")}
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
            {step.label === "Devices" && (
              <WarpDeviceSetup savedTeam={savedTeam} />
            )}
          </div>
          <div className="cloudflare-guide__controls">
            <button
              type="button"
              className="button button--secondary"
              disabled={stepIndex === 0}
              onClick={() => moveStep(stepIndex - 1)}
            >
              {t("Back")}
            </button>
            <button
              type="button"
              className="button button--secondary"
              disabled={stepIndex === steps.length - 1}
              onClick={() => moveStep(stepIndex + 1)}
            >
              {t("Next")}
            </button>
          </div>
          <details className="cloudflare-guide__help">
            <summary>{t("Troubleshoot a connection")}</summary>
            <dl>
              <dt>{t("Name cannot be resolved")}</dt>
              <dd>
                {t(
                  "Check the team, Gateway DNS override and the device profile. Use Traffic and DNS mode.",
                )}
              </dd>
              <dt>{t("Connection times out")}</dt>
              <dd>
                {t(
                  "Check the /32 route, split tunnel exclusions, network policy order and proxy port. Another VPN may control DNS or routing.",
                )}
              </dd>
              <dt>{t("Certificate warning")}</dt>
              <dd>
                {t(
                  "Verify the certificate chain, expiration and hostname. Keep certificate verification enabled.",
                )}
              </dd>
              <dt>{t("Enrollment request is invalid")}</dt>
              <dd>
                {t(
                  "Check enrollment permissions and start a fresh sign-in in Cloudflare One Client.",
                )}
              </dd>
            </dl>
          </details>
        </section>
        {children}
      </div>
    </>
  );
}
