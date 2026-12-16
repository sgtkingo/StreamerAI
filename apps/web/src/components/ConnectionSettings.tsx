import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  safeErrorMessage,
  type ServerConnectionInvite,
  type ServerConnectionSettings,
  type StreamerApi,
} from "../api/client";
import { CloudflareTunnelSetup } from "./CloudflareTunnelSetup";

export function ConnectionSettings({
  api,
  pairedAccess,
}: {
  api: StreamerApi;
  pairedAccess: boolean;
}) {
  const [settings, setSettings] = useState<ServerConnectionSettings>();
  const [invite, setInvite] = useState<
    ServerConnectionInvite & { expiresAt: number }
  >();
  const [now, setNow] = useState(Date.now);
  const [loading, setLoading] = useState(false);
  const [savingLan, setSavingLan] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pendingStop, setPendingStop] = useState<string>();
  const [retryAt, setRetryAt] = useState<number>();
  const [lanError, setLanError] = useState("");
  const inviteAction = useRef(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!pairedAccess) return;
    let active = true;
    void api.getServerConnectionSettings?.().then(
      (value) => {
        if (active) setSettings(value);
      },
      (reason: unknown) => {
        if (active) setLanError(safeErrorMessage(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [api, pairedAccess, revision]);

  const generate = useCallback(
    async (previousId?: string) => {
      if (inviteAction.current || !api.publishConnectionInvite) return;
      inviteAction.current = true;
      setError("");
      setNotice("");
      setLoading(true);
      try {
        const value = await api.publishConnectionInvite(previousId);
        setRetryAt(undefined);
        setPendingStop(undefined);
        const receivedAt = Date.now();
        setInvite({ ...value, expiresAt: receivedAt + value.expiresInMs });
        setNow(receivedAt);
      } catch (reason) {
        if (
          reason instanceof ApiError &&
          reason.code === "CONNECTION_INVITE_CHANGED"
        )
          setInvite(undefined);
        else if (
          previousId &&
          reason instanceof ApiError &&
          (reason.status === undefined ||
            reason.status >= 500 ||
            reason.code === "CONNECTION_BUSY")
        )
          setRetryAt(Date.now() + 15_000);
        setError(safeErrorMessage(reason));
      } finally {
        inviteAction.current = false;
        setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    if (!invite) return;
    let active = true;
    let checking = false;
    const check = async () => {
      if (checking || inviteAction.current || !api.getServerConnectionSettings)
        return;
      checking = true;
      try {
        const current = await api.getServerConnectionSettings();
        if (active && !inviteAction.current && current.inviteId !== invite.id) {
          setSettings(current);
          setInvite(undefined);
          setNotice("This invitation has been used, cancelled or replaced.");
        }
      } catch {
        // A temporary connection failure does not invalidate the local timer.
      } finally {
        checking = false;
      }
    };
    const checkTimer = window.setInterval(() => void check(), 5000);
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    const refresh = window.setTimeout(
      () => {
        window.clearInterval(timer);
        setNow(Date.now());
        void generate(invite.id);
      },
      Math.max(0, Math.max(invite.expiresAt, retryAt ?? 0) - Date.now()),
    );
    return () => {
      active = false;
      window.clearInterval(checkTimer);
      window.clearInterval(timer);
      window.clearTimeout(refresh);
    };
  }, [invite, generate, api, retryAt]);

  async function stop() {
    const id = invite?.id ?? pendingStop;
    if (!id || inviteAction.current || !api.stopConnectionInvite) return;
    inviteAction.current = true;
    setLoading(true);
    setInvite(undefined);
    setRetryAt(undefined);
    setError("");
    setNotice("");
    try {
      await api.stopConnectionInvite(id);
      setPendingStop(undefined);
    } catch {
      setPendingStop(id);
      setError(
        "Could not confirm cancellation. Retry to remove the invitation from the cloud.",
      );
    } finally {
      inviteAction.current = false;
      setLoading(false);
    }
  }

  async function changeLan(visible: boolean) {
    if (!api.setLanDiscovery) return;
    setSavingLan(true);
    setLanError("");
    try {
      setSettings(await api.setLanDiscovery(visible));
    } catch (reason) {
      setLanError(safeErrorMessage(reason));
    } finally {
      setSavingLan(false);
    }
  }

  const blocked =
    settings &&
    (!settings.cloudAvailable
      ? "Configure StreamerAI Cloud to create pairing invitations."
      : !settings.cloudLinked
        ? "Link this household in Administration → Cloud."
        : !settings.invitationOrigin
          ? "Set a reachable HTTPS address for this server to enable cloud pairing."
          : "");
  const seconds = invite
    ? Math.max(0, Math.ceil((invite.expiresAt - now) / 1000))
    : 0;
  const displayed = invite && seconds > 0;
  return (
    <>
      {pairedAccess && api.getServerConnectionSettings && (
        <>
          <section
            className="profile-page__section connection-settings"
            aria-labelledby="cloud-pairing-title"
          >
            <h2 id="cloud-pairing-title">Pair a device through the cloud</h2>
            <p>
              Scan the QR code with a phone or tablet, or enter the six-digit
              code on the device. Both devices need internet access and the
              client needs a route to the server.
            </p>
            {blocked && <p>{blocked}</p>}
            {settings?.invitationOrigin && !blocked && (
              <p>
                Server address shared with the device{" "}
                <strong>{settings.invitationOrigin}</strong>
              </p>
            )}
            {displayed && (
              <div className="connection-settings__invite">
                <img
                  src={invite.qrCodeDataUrl}
                  width={176}
                  height={176}
                  alt="Scan to open the server pairing invitation"
                />
                <div>
                  <p>Server code</p>
                  <strong className="connection-settings__code">
                    {invite.code}
                  </strong>
                  <p>
                    New code in {Math.floor(seconds / 60)}:
                    {String(seconds % 60).padStart(2, "0")}
                  </p>
                  <p>
                    In the client, choose <strong>Use a server code</strong>, or{" "}
                    <a
                      href={invite.connectUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      open code entry in a browser
                    </a>
                    . Then match the device’s confirmation code in{" "}
                    <strong>Administration → Devices</strong>.
                  </p>
                </div>
              </div>
            )}
            <div className="connection-settings__actions">
              <button
                type="button"
                className="button button--primary"
                disabled={!settings || !!blocked || loading}
                onClick={() => void generate(invite?.id)}
              >
                {loading
                  ? "Updating invitation…"
                  : displayed
                    ? "Generate a new code"
                    : "Show QR and server code"}
              </button>
              {(invite || pendingStop) && (
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={loading}
                  onClick={() => void stop()}
                >
                  {pendingStop ? "Retry cancellation" : "Stop sharing"}
                </button>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
          </section>
          <section
            className="profile-page__section connection-settings"
            aria-labelledby="lan-discovery-title"
          >
            <h2 id="lan-discovery-title">Local network</h2>
            <label className="connection-settings__switch">
              <input
                type="checkbox"
                role="switch"
                checked={settings?.lanVisible ?? false}
                disabled={!settings?.lanAvailable || savingLan}
                onChange={(event) =>
                  void changeLan(event.currentTarget.checked)
                }
              />
              Discoverable on the local network
            </label>
            <p>
              {settings && !settings.lanAvailable
                ? "Automatic discovery is disabled in this server’s deployment configuration."
                : "Lets nearby StreamerAI clients find this server automatically. Devices can still connect by address with discovery off."}
            </p>
            {lanError && <p role="alert">{lanError}</p>}
          </section>
        </>
      )}
      <CloudflareTunnelSetup
        api={api}
        onChanged={() => {
          setInvite(undefined);
          setRevision((value) => value + 1);
        }}
      />
    </>
  );
}
