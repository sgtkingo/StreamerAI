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

export function CloudflareTunnelSetup({ api }: { api: StreamerApi }) {
  const [status, setStatus] = useState<CloudflareTunnelStatus | null>(null);
  const [draft, setDraft] = useState<CloudflareTunnelConfig>(empty);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const originRef = useRef<HTMLInputElement>(null);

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

  if (
    !api.getCloudflareTunnel ||
    !api.saveCloudflareTunnel ||
    !api.removeCloudflareTunnel
  )
    return null;

  const config = status?.config;
  const connectionLink = status?.connectionLink;
  const statusLabel = status
    ? config
      ? "Address saved"
      : status.available
        ? "Not configured"
        : "Pairing required"
    : error
      ? "Status unavailable"
      : "Loading settings";

  const changeDraft = (field: keyof CloudflareTunnelConfig, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setFeedback("");
    setError("");
  };

  const update = async (remove: boolean) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const value = remove
        ? await api.removeCloudflareTunnel!()
        : await api.saveCloudflareTunnel!({
            origin: draft.origin.trim(),
            teamDomain: draft.teamDomain.trim().toLowerCase(),
            audience: draft.audience.trim().toLowerCase(),
          });
      setStatus(value);
      setDraft(value.config ?? empty);
      setFeedback(
        remove ? "Remote address removed." : "Tunnel settings saved.",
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
          <h2 id="cloudflare-tunnel-title">Cloudflare Tunnel</h2>
          <p>
            Access your StreamerAI server remotely through Cloudflare Zero
            Trust.
          </p>
        </div>
        <AdminStatus tone={config ? "success" : "neutral"}>
          {statusLabel}
        </AdminStatus>
      </header>

      <CloudflareTunnelGuide
        onOpenSettings={
          status?.canManage ? () => originRef.current?.focus() : undefined
        }
      >
        <section
          className="cloudflare-tunnel__panel cloudflare-tunnel__settings"
          aria-labelledby="cloudflare-settings-title"
        >
          <h3 id="cloudflare-settings-title">Tunnel settings</h3>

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

          {status?.canManage && (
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
                      ref={originRef}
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
                    The 64-character tag in the Access application's Additional
                    settings.
                  </small>
                </div>
                <button type="submit" className="button button--primary">
                  Save tunnel settings
                </button>
              </fieldset>
            </form>
          )}
          {busy && (
            <p className="cloudflare-tunnel__feedback" role="status">
              Updating tunnel settings…
            </p>
          )}
          {error && (
            <p className="cloudflare-tunnel__error" role="alert">
              {error}
            </p>
          )}
          <span className="cloudflare-tunnel__feedback" role="status">
            {feedback}
          </span>
          {config && status?.canManage && (
            <details className="cloudflare-guide__help" key={config.origin}>
              <summary>Remove remote address</summary>
              <p>This disables StreamerAI access through the saved hostname.</p>
              <button
                type="button"
                className="button button--secondary"
                disabled={busy}
                onClick={() => void update(true)}
              >
                Confirm removal
              </button>
            </details>
          )}
        </section>
      </CloudflareTunnelGuide>

      {config && (
        <section
          className="cloudflare-tunnel__panel cloudflare-tunnel__connection"
          aria-labelledby="cloudflare-connection-title"
        >
          <h3 id="cloudflare-connection-title">Connect a device</h3>
          <p>
            Connect Cloudflare One Client to your organization, enter the HTTPS
            address in StreamerAI and pair the device.
          </p>
          <div className="cloudflare-tunnel__connection-grid">
            <ConnectionValue
              label="Saved HTTPS address"
              value={config.origin}
              action="Copy address"
              key={config.origin}
            />
            {connectionLink && (
              <ConnectionValue
                label="Optional StreamerAI connection link"
                value={connectionLink}
                action="Copy link"
                key={connectionLink}
              />
            )}
          </div>
        </section>
      )}
    </section>
  );
}
