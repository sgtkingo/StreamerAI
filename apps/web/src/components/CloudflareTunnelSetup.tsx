import { useEffect, useRef, useState } from "react";
import {
  safeErrorMessage,
  type CloudflareTunnelConfig,
  type CloudflareTunnelStatus,
  type StreamerApi,
} from "../api/client";
import { AdminIcon, AdminNote, AdminStatus } from "./AdminUI";
import { CloudflareTunnelGuide } from "./CloudflareTunnelGuide";

const empty = { origin: "", teamDomain: "", audience: "" };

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
  const [draft, setDraft] = useState<CloudflareTunnelConfig>(empty);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void api
      .getCloudflareTunnel?.()
      .then((value) => {
        if (!active) return;
        setStatus(value);
        setDraft(value.config ?? empty);
      })
      .catch((cause: unknown) => {
        if (active) setError(safeErrorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [api, loadAttempt]);

  if (!api.getCloudflareTunnel) return null;

  const config = status?.config;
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
          : "Set an HTTPS address";

  const changeDraft = (field: keyof CloudflareTunnelConfig, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setFeedback("");
    setError("");
  };

  const update = async (remove: boolean) => {
    if (busy || !api.saveCloudflareTunnel || !api.removeCloudflareTunnel)
      return;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const value = remove
        ? await api.removeCloudflareTunnel()
        : await api.saveCloudflareTunnel({
            origin: draft.origin.trim(),
            teamDomain: draft.teamDomain.trim().toLowerCase(),
            audience: draft.audience.trim().toLowerCase(),
          });
      setStatus(value);
      setDraft(value.config ?? empty);
      onChanged?.();
      setFeedback(
        remove ? "Public address removed." : "Public settings saved.",
      );
    } catch (cause) {
      setError(safeErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="profile-page__section cloudflare-tunnel"
      aria-labelledby="cloudflare-tunnel-title"
    >
      <header className="cloudflare-tunnel__header">
        <span className="cloudflare-tunnel__icon">
          <AdminIcon name="cloud" />
        </span>
        <div>
          <h2 id="cloudflare-tunnel-title">Cloudflare One (WARP)</h2>
          <p>
            Connect to your home server privately through Cloudflare Tunnel.
          </p>
        </div>
        <AdminStatus tone={address ? "success" : "neutral"}>
          {statusLabel}
        </AdminStatus>
      </header>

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
            Configure routing and access in Cloudflare. StreamerAI does not
            check your WARP connection or change your DNS records.
          </p>
          {error && (
            <p className="cloudflare-tunnel__error" role="alert">
              {error}
            </p>
          )}
          <span className="cloudflare-tunnel__feedback" role="status">
            {feedback}
          </span>
        </section>
      </CloudflareTunnelGuide>

      {config &&
        status?.canManage &&
        api.saveCloudflareTunnel &&
        api.removeCloudflareTunnel && (
          <details className="cloudflare-tunnel__panel cloudflare-guide__help">
            <summary>Previous public Cloudflare Access settings</summary>
            <p>
              These settings apply only to the old public hostname. Removing
              them from StreamerAI leaves the private address and device pairing
              intact. Manage public routes and DNS separately in Cloudflare.
            </p>
            <div className="cloudflare-tunnel__settings">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void update(false);
                }}
              >
                <fieldset disabled={busy}>
                  <div className="cloudflare-tunnel__field">
                    <label className="field">
                      <span>Public HTTPS address</span>
                      <input
                        type="url"
                        required
                        spellCheck={false}
                        placeholder="https://cinema.example.com"
                        value={draft.origin}
                        aria-describedby="cloudflare-origin-help"
                        onChange={(event) =>
                          changeDraft("origin", event.target.value)
                        }
                      />
                    </label>
                    <small id="cloudflare-origin-help">
                      The published hostname, with HTTPS and no path.
                    </small>
                  </div>
                  <div className="cloudflare-tunnel__field">
                    <label className="field">
                      <span>Access team domain</span>
                      <input
                        required
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="team.cloudflareaccess.com"
                        value={draft.teamDomain}
                        aria-describedby="cloudflare-team-help"
                        onChange={(event) =>
                          changeDraft("teamDomain", event.target.value)
                        }
                      />
                    </label>
                    <small id="cloudflare-team-help">
                      The full cloudflareaccess.com domain for your team.
                    </small>
                  </div>
                  <div className="cloudflare-tunnel__field">
                    <label className="field">
                      <span>Application audience (AUD)</span>
                      <input
                        required
                        autoCapitalize="none"
                        spellCheck={false}
                        value={draft.audience}
                        aria-describedby="cloudflare-aud-help"
                        onChange={(event) =>
                          changeDraft("audience", event.target.value)
                        }
                      />
                    </label>
                    <small id="cloudflare-aud-help">
                      The 64-character tag in the Access application's
                      Additional settings.
                    </small>
                  </div>
                  <button type="submit" className="button button--primary">
                    Save public settings
                  </button>
                </fieldset>
              </form>
              {busy && (
                <p className="cloudflare-tunnel__feedback" role="status">
                  Updating tunnel settings…
                </p>
              )}
              <details className="cloudflare-guide__help" key={config.origin}>
                <summary>Remove public address</summary>
                <p>
                  This disables StreamerAI access through the saved public
                  hostname.
                </p>
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={busy}
                  onClick={() => void update(true)}
                >
                  Confirm removal
                </button>
              </details>
            </div>
          </details>
        )}
    </section>
  );
}
