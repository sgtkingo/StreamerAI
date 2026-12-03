import { useEffect, useState } from "react";
import {
  safeErrorMessage,
  type CloudflareTunnelConfig,
  type CloudflareTunnelStatus,
  type StreamerApi,
} from "../api/client";

const empty = { origin: "", teamDomain: "", audience: "" };

export function CloudflareTunnelSetup({ api }: { api: StreamerApi }) {
  const [status, setStatus] = useState<CloudflareTunnelStatus | null>(null);
  const [draft, setDraft] = useState<CloudflareTunnelConfig>(empty);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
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
  }, [api]);
  if (
    !api.getCloudflareTunnel ||
    !api.saveCloudflareTunnel ||
    !api.removeCloudflareTunnel
  )
    return null;

  const update = async (remove: boolean) => {
    setBusy(true);
    setError("");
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
    } catch (cause) {
      setError(safeErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="profile-page__section"
      aria-labelledby="cloudflare-tunnel-title"
    >
      <h2 id="cloudflare-tunnel-title">Cloudflare Tunnel</h2>
      <p>
        Use your home server remotely through Cloudflare Access. StreamerAI
        device pairing still applies.
      </p>
      <details>
        <summary>Cloudflare setup</summary>
        <ol>
          <li>
            Create a self-hosted Access application for the full hostname and
            allow only the users who need it. Enable authentication with
            Cloudflare One Client.
          </li>
          <li>
            Run cloudflared on the server and point the tunnel to{" "}
            <code>http://127.0.0.1:8444</code> for a native installation, or{" "}
            <code>http://web:8080</code> from the same Docker network. Enable
            Protect with Access and preserve the original Host header.
          </li>
          <li>
            Copy the team domain and the application's AUD tag from Cloudflare
            into the fields below.
          </li>
        </ol>
      </details>
      {status?.available === false && (
        <p>Enable paired device access to configure this service.</p>
      )}
      {status?.available && !status.canManage && (
        <p>Manage this service from the local server address.</p>
      )}
      {status?.canManage && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void update(false);
          }}
        >
          <label className="field">
            <span>Public HTTPS address</span>
            <input
              type="url"
              required
              placeholder="https://cinema.example.com"
              value={draft.origin}
              onChange={(event) =>
                setDraft({ ...draft, origin: event.target.value })
              }
            />
          </label>
          <label className="field">
            <span>Access team domain</span>
            <input
              required
              placeholder="team.cloudflareaccess.com"
              value={draft.teamDomain}
              onChange={(event) =>
                setDraft({ ...draft, teamDomain: event.target.value })
              }
            />
          </label>
          <label className="field">
            <span>Application audience (AUD)</span>
            <input
              required
              value={draft.audience}
              onChange={(event) =>
                setDraft({ ...draft, audience: event.target.value })
              }
            />
          </label>
          <div className="profile-page__actions">
            <button
              type="submit"
              className="button button--primary"
              disabled={busy}
            >
              Save tunnel settings
            </button>
            {status.config && (
              <button
                type="button"
                className="button button--secondary"
                disabled={busy}
                onClick={() => void update(true)}
              >
                Remove remote address
              </button>
            )}
          </div>
        </form>
      )}
      {status?.config && status.connectionLink && (
        <>
          <p>
            Saved address <strong>{status.config.origin}</strong>. Sign in to
            your organization's Cloudflare One Client (WARP), then enter this
            address in the StreamerAI client.
          </p>
          <label className="field">
            <span>StreamerAI connection link</span>
            <input
              readOnly
              value={status.connectionLink}
              onFocus={(event) => event.target.select()}
            />
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
