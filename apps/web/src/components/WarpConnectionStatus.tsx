import { useEffect, useState } from "react";
import type { WarpHealth } from "../api/client";
import { AdminIcon, AdminStatus } from "./AdminUI";

type ClientState =
  | "connected"
  | "connecting"
  | "disconnected"
  | "disconnecting"
  | "missing"
  | "unknown";
type State =
  ClientState | "checking" | "unchecked" | "detected" | "notDetected";

const states: Record<
  State,
  { label: string; tone: "neutral" | "success" | "warning"; hint: string }
> = {
  connected: {
    label: "WARP connected",
    tone: "success",
    hint: "Cloudflare One reports a connection on this PC.",
  },
  disconnected: {
    label: "WARP disconnected",
    tone: "warning",
    hint: "Open Cloudflare One on this PC and turn on the connection.",
  },
  connecting: {
    label: "WARP connecting",
    tone: "neutral",
    hint: "Waiting for Cloudflare One to connect on this PC.",
  },
  disconnecting: {
    label: "WARP disconnecting",
    tone: "neutral",
    hint: "Cloudflare One is closing the connection on this PC.",
  },
  missing: {
    label: "WARP client not found",
    tone: "warning",
    hint: "Open the Devices step to install Cloudflare One on this PC.",
  },
  checking: {
    label: "Checking WARP…",
    tone: "neutral",
    hint: "Checking the connection on this device.",
  },
  unchecked: {
    label: "WARP not checked",
    tone: "neutral",
    hint: "Check whether this browser connects through WARP. The test sends a request to Cloudflare.",
  },
  detected: {
    label: "WARP detected",
    tone: "success",
    hint: "The last browser check went through WARP.",
  },
  notDetected: {
    label: "WARP not detected",
    tone: "warning",
    hint: "The test request went outside WARP. Check Cloudflare One and your split tunnel settings.",
  },
  unknown: {
    label: "WARP status unknown",
    tone: "warning",
    hint: "We couldn’t check the connection. Open Cloudflare One on this device and check its status.",
  },
};

async function checkBrowserRoute(signal: AbortSignal): Promise<State> {
  const response = await fetch("https://www.cloudflare.com/cdn-cgi/trace", {
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal,
  });
  if (!response.ok) return "unknown";
  const result = /^warp=(on|plus|off)$/m.exec(await response.text());
  if (!result) return "unknown";
  return result[1] === "off" ? "notDetected" : "detected";
}

function serverStatus(health?: WarpHealth | null) {
  if (health === undefined) return null;
  if (!health) return <AdminStatus>Server check unavailable</AdminStatus>;
  if (health.connectors && !health.ready)
    return <AdminStatus tone="warning">Local connectors offline</AdminStatus>;
  if (health.ready < health.connectors)
    return <AdminStatus tone="warning">Some connectors offline</AdminStatus>;
  if (health.ready && health.gatewayVerified)
    return <AdminStatus tone="success">Local checks passed</AdminStatus>;
  if (health.ready)
    return <AdminStatus tone="warning">Gateway unverified</AdminStatus>;
  return <AdminStatus>Tunnel unverified</AdminStatus>;
}

export function WarpConnectionStatus({
  addressStatus,
  health,
}: {
  addressStatus: string;
  health?: WarpHealth | null;
}) {
  const readClient = (
    window as Window & {
      streamerDesktop?: { warpStatus?: () => Promise<ClientState> };
    }
  ).streamerDesktop?.warpStatus;
  const [state, setState] = useState<State>(
    readClient ? "checking" : "unchecked",
  );
  const [attempt, setAttempt] = useState(0);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!readClient && !attempt) return;
    let active = true;
    let pending = false;
    let expiry: number | undefined;
    const controller = new AbortController();
    const check = async () => {
      if (pending) return;
      pending = true;
      setChecking(true);
      const timeout = window.setTimeout(() => controller.abort(), 8000);
      try {
        const next = readClient
          ? await readClient()
          : await checkBrowserRoute(controller.signal);
        if (active) setState(next);
      } catch {
        if (active) setState("unknown");
      } finally {
        window.clearTimeout(timeout);
        pending = false;
        if (active) {
          setChecking(false);
          if (!readClient)
            expiry = window.setTimeout(() => setState("unchecked"), 60000);
        }
      }
    };
    void check();
    const refresh = () => {
      if (!document.hidden) void check();
    };
    const timer = readClient ? window.setInterval(refresh, 20000) : undefined;
    if (readClient) window.addEventListener("focus", refresh);
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(expiry);
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [readClient, attempt]);

  const result = states[state] ?? states.unknown;
  const badge = serverStatus(health);
  return (
    <>
      <header className="cloudflare-tunnel__header">
        <span className="cloudflare-tunnel__icon">
          <AdminIcon name="cloud" />
        </span>
        <div>
          <h2 id="cloudflare-tunnel-title">Cloudflare One (WARP)</h2>
          <p>Private access to your home server</p>
        </div>
        {badge && (
          <span role="status" className="warp-status">
            {badge}
          </span>
        )}
      </header>
      <div className="warp-checks">
        <div>
          <AdminIcon name="connection" />
          <div>
            <strong>Server tunnel</strong>
            <p>
              {addressStatus}.{" "}
              {health && (
                <>
                  {health.connectors
                    ? health.ready +
                      " of " +
                      health.connectors +
                      " local cloudflared connectors ready."
                    : "No local cloudflared status available."}{" "}
                  {health.gatewayVerified
                    ? "The local HTTPS gateway reached this server."
                    : "Could not verify this server through a local HTTPS gateway."}{" "}
                </>
              )}
              Check remote access from an enrolled device.
            </p>
          </div>
          <a
            className="button button--secondary"
            href="https://one.dash.cloudflare.com/"
            target="_blank"
            rel="noreferrer"
          >
            Open Cloudflare <AdminIcon name="arrow" />
          </a>
        </div>
        <div>
          <AdminIcon name="devices" />
          <div>
            <div className="warp-checks__heading">
              <strong>This device</strong>
              <span role="status">
                <AdminStatus tone={result.tone}>{result.label}</AdminStatus>
              </span>
            </div>
            <p>{result.hint}</p>
          </div>
          <button
            type="button"
            className="button button--secondary"
            disabled={checking}
            onClick={() => {
              setState("checking");
              setAttempt((n) => n + 1);
            }}
          >
            <AdminIcon name="updates" />
            {checking
              ? "Checking…"
              : state === "unchecked"
                ? "Check WARP"
                : "Refresh status"}
          </button>
        </div>
      </div>
    </>
  );
}
