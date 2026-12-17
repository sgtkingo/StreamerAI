import { useEffect, useRef, useState } from "react";
import {
  safeErrorMessage,
  type CloudflareTunnelStatus,
  type StreamerApi,
} from "../api/client";
import { AdminNote } from "./AdminUI";
import { WarpConnectionStatus } from "./WarpConnectionStatus";
import { CloudflareTunnelGuide } from "./CloudflareTunnelGuide";

function ConnectionValue({
  label,
  value,
  action,
}: {
  label: string;
  value: string;
  action: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("Copied.");
    } catch {
      inputRef.current?.focus();
      inputRef.current?.select();
      setMessage("Copy the selected value manually.");
    }
  }

  return (
    <div className="cloudflare-tunnel__connection-value">
      <label className="field">
        <span>{label}</span>
        <input
          ref={inputRef}
          readOnly
          value={value}
          onFocus={(event) => event.target.select()}
        />
      </label>
      <button
        type="button"
        className="button button--secondary"
        onClick={() => void copy()}
      >
        {action}
      </button>
      <span className="cloudflare-tunnel__feedback" role="status">
        {message}
      </span>
    </div>
  );
}

export function CloudflareTunnelSetup({
  api,
  onChanged,
}: {
  api: StreamerApi;
  onChanged?(): void;
}) {
  const [status, setStatus] = useState<CloudflareTunnelStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [routeMessage, setRouteMessage] = useState("");
  const [routeError, setRouteError] = useState("");
  const [team, setTeam] = useState("");
  const validTeam =
    !team || /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team);

  useEffect(() => {
    let active = true;
    void api
      .getCloudflareTunnel?.()
      .then((value) => {
        if (!active) return;
        setStatus(value);
        setTeam(value.warpTeam ?? "");
      })
      .catch((cause: unknown) => {
        if (active) setError(safeErrorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [api, loadAttempt]);

  if (!api.getCloudflareTunnel) return null;

  const address = status?.advertisedOrigin;
  const statusLabel = !status
    ? error
      ? "Status unavailable"
      : "Loading settings"
    : !status.available
      ? "Pairing required"
      : !status.canManage
        ? "Local setup required"
        : address
          ? "HTTPS address set"
          : "HTTPS address not set";

  async function changeWarp(requiresWarp: boolean, warpTeam?: string | null) {
    if (busy || !api.setWarpInvites) return;
    setBusy(true);
    setRouteMessage("");
    setRouteError("");
    try {
      const next =
        warpTeam === undefined
          ? await api.setWarpInvites(requiresWarp)
          : await api.setWarpInvites(requiresWarp, warpTeam);
      setStatus(next);
      setTeam(next.warpTeam ?? "");
      onChanged?.();
      setRouteMessage(
        "Saved. Show a new QR and server code to share this route.",
      );
    } catch (reason) {
      setRouteError(safeErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="profile-page__section cloudflare-tunnel"
      aria-labelledby="cloudflare-tunnel-title"
    >
      <WarpConnectionStatus addressStatus={statusLabel} />
      {status?.canManage &&
        api.setWarpInvites &&
        typeof status.requiresWarp === "boolean" && (
          <div className="warp-invites">
            <label className="connection-row">
              <span>
                <strong>Use WARP for auto-connect</strong>
                <span id="warp-invites-hint">
                  {address ? (
                    <>
                      Share <b>{address}</b> via QR and server code. Clients
                      will be prompted to connect Cloudflare One. Changing this
                      stops the current invitation.
                    </>
                  ) : (
                    "Configure the private HTTPS address below to use WARP for pairing."
                  )}
                </span>
              </span>
              <input
                className="connection-switch"
                type="checkbox"
                role="switch"
                aria-label="Use WARP for auto-connect"
                aria-describedby="warp-invites-hint"
                checked={status.requiresWarp}
                disabled={busy || (!address && !status.requiresWarp)}
                onChange={(event) =>
                  void changeWarp(event.currentTarget.checked)
                }
              />
            </label>
            {status.requiresWarp && (
              <form
                className="cloudflare-tunnel__connection-value"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (validTeam && team !== (status.warpTeam ?? ""))
                    void changeWarp(true, team || null);
                }}
              >
                <label className="field">
                  <span>Team name for invitations (optional)</span>
                  <input
                    value={team}
                    disabled={busy}
                    placeholder="your-team"
                    autoCapitalize="none"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={!validTeam}
                    aria-describedby="warp-team-hint"
                    onChange={(event) => {
                      setTeam(event.currentTarget.value.trim().toLowerCase());
                      setRouteError("");
                      setRouteMessage("");
                    }}
                  />
                </label>
                <button
                  className="button button--secondary"
                  type="submit"
                  disabled={
                    busy || !validTeam || team === (status.warpTeam ?? "")
                  }
                >
                  Save team
                </button>
                <span
                  id="warp-team-hint"
                  role={validTeam ? undefined : "alert"}
                >
                  {validTeam
                    ? "Include your Cloudflare Zero Trust team name to prefill sign-in. Anyone with the QR or code can see it. Leave blank for manual setup. Saving ends the current invitation."
                    : "Enter only the short team name (1–63 letters, digits or internal hyphens)."}
                </span>
              </form>
            )}
            {routeError && <p role="alert">{routeError}</p>}
            {routeMessage && <p role="status">{routeMessage}</p>}
          </div>
        )}

      <CloudflareTunnelGuide>
        <section
          className="cloudflare-tunnel__panel cloudflare-tunnel__settings"
          aria-labelledby="cloudflare-settings-title"
        >
          <h3 id="cloudflare-settings-title">Connect a device</h3>

          {!status && !error && (
            <p className="cloudflare-tunnel__muted">Loading configuration…</p>
          )}
          {!status && error && (
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                setError("");
                setLoadAttempt((attempt) => attempt + 1);
              }}
            >
              Retry loading settings
            </button>
          )}
          {status?.available === false && (
            <AdminNote tone="warning">
              Enable paired device access in StreamerAI to configure this
              service.
            </AdminNote>
          )}
          {status?.available && !status.canManage && (
            <AdminNote>
              Manage this service from the local server address as the paired
              household owner.
            </AdminNote>
          )}

          {status?.canManage &&
            (address ? (
              <>
                <p>
                  Check that the advertised address resolves to your private IP
                  over WARP before sharing it.
                </p>
                <ConnectionValue
                  label="Advertised HTTPS address"
                  value={address}
                  action="Copy address"
                  key={address}
                />
                {status.advertisedConnectionLink && (
                  <ConnectionValue
                    label="StreamerAI connection link"
                    value={status.advertisedConnectionLink}
                    action="Copy link"
                    key={status.advertisedConnectionLink}
                  />
                )}
                <p>
                  The link includes the server identity. Each new device still
                  needs household approval.
                </p>
              </>
            ) : (
              <>
                <p>
                  Set the address in the server configuration. Replace this
                  example with your private HTTPS address and port.
                </p>
                <ConnectionValue
                  label="Example server setting"
                  value="STREAMERAI_ADVERTISE_URL=https://cinema.example.com:8445"
                  action="Copy setting"
                />
                <p>
                  Keep <code>STREAMERAI_WEB_ORIGIN</code> on HTTPS. Restart the
                  server after changing the settings, then reload this page to
                  get your connection link.
                </p>
              </>
            ))}
          <p className="cloudflare-tunnel__muted">
            Manage routes and DNS in Cloudflare. A connected WARP client alone
            does not confirm that this private address is reachable.
          </p>
          {error && (
            <p className="cloudflare-tunnel__error" role="alert">
              {error}
            </p>
          )}
        </section>
      </CloudflareTunnelGuide>
    </section>
  );
}
