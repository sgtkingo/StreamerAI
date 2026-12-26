import { useTranslation } from "../i18n";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ApiError,
  safeErrorMessage,
  type ServerConnectionInvite,
  type ServerConnectionSettings,
  type StreamerApi,
} from "../api/client";
import { CloudflareTunnelSetup } from "./CloudflareTunnelSetup";
import { AdminIcon } from "./AdminUI";

function ServerCode({ code }: { code: string }) {
  const t = useTranslation();
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 3000);
    return () => clearTimeout(timer);
  }, [feedback]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setFeedback(t("Code copied"));
    } catch {
      setFeedback(t("Select the digits to copy the code manually."));
    }
  }
  return (
    <div className="connection-code">
      <strong>{code}</strong>
      <button
        type="button"
        aria-label={t("Copy server code")}
        title={t("Copy server code")}
        onClick={() => void copy()}
      >
        <AdminIcon name={feedback === "Code copied" ? "check" : "copy"} />
      </button>
      {feedback && <span role="status">{feedback}</span>}
    </div>
  );
}

export function ConnectionSettings({
  api,
  pairedAccess,
  onOpenCloud,
  children,
}: {
  onOpenCloud?(): void;
  children?: ReactNode;
  api: StreamerApi;
  pairedAccess: boolean;
}) {
  const t = useTranslation();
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
  const [settingsError, setSettingsError] = useState("");
  const [lanError, setLanError] = useState("");
  const inviteAction = useRef(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!pairedAccess) return;
    setSettingsError("");
    let active = true;
    void api.getServerConnectionSettings?.().then(
      (value) => {
        if (active) setSettings(value);
      },
      (reason: unknown) => {
        if (active) setSettingsError(safeErrorMessage(reason));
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
          setError("");
          setRetryAt(undefined);
          setNotice(t("Sharing ended. Check Devices to see who connected."));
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
  }, [t, invite, generate, api, retryAt]);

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
        t(
          "We couldn’t confirm that the cloud invitation was cancelled. Try cancelling it again.",
        ),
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
      ? t("Set up StreamerAI Cloud to invite a device.")
      : !settings.cloudLinked
        ? t("Connect this household to StreamerAI Cloud to invite a device.")
        : !settings.invitationOrigin
          ? settings.requiresWarp
            ? t(
                "Set the private HTTPS address in the WARP settings or turn off WARP for auto-connect.",
              )
            : t(
                "Set a reachable HTTPS address for this server to enable cloud pairing.",
              )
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
            className="connection-panel"
            aria-labelledby="cloud-pairing-title"
          >
            <header className="connection-row">
              <span className="connection-icon">
                <AdminIcon name="pair" />
              </span>
              <div>
                <h2 id="cloud-pairing-title">{t("Pair a device")}</h2>
                <p>
                  {t(
                    "Both devices need internet access. Check that the new device can reach this server too.",
                  )}
                </p>
              </div>
              {displayed && (
                <span className="connection-clock" role="timer">
                  <AdminIcon name="clock" /> {t("Refreshes in")}{" "}
                  {Math.floor(seconds / 60)}:
                  {String(seconds % 60).padStart(2, "0")}
                </span>
              )}
            </header>
            {settingsError ? (
              <div className="connection-actions">
                <p role="alert">{settingsError}</p>
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => setRevision((value) => value + 1)}
                >
                  {t("Try again")}
                </button>
              </div>
            ) : !settings ? (
              <p role="status">{t("Checking server settings…")}</p>
            ) : blocked ? (
              <div className="connection-actions">
                <p>{blocked}</p>
                {settings.cloudAvailable &&
                  !settings.cloudLinked &&
                  onOpenCloud && (
                    <button
                      type="button"
                      className="button button--secondary"
                      onClick={onOpenCloud}
                    >
                      {t("Open Cloud")} <AdminIcon name="cloud" />
                    </button>
                  )}
              </div>
            ) : (
              <>
                {settings.requiresWarp && (
                  <div className="connection-warp-note">
                    <AdminIcon name="cloud" />
                    <span>
                      <strong>{t("Cloudflare One (WARP) required")}</strong>{" "}
                      {t("· Connect the new device to")}{" "}
                      {settings.warpTeam ? (
                        <b>{settings.warpTeam}</b>
                      ) : (
                        t("your team")
                      )}{" "}
                      {t(
                        "in Cloudflare One before opening the private address.",
                      )}
                    </span>
                  </div>
                )}
                {displayed ? (
                  <div className="connection-methods">
                    <div>
                      <h3>{t("Scan with a phone or tablet")}</h3>
                      <img
                        src={invite.qrCodeDataUrl}
                        width={188}
                        height={188}
                        alt={t("Scan to open the server pairing invitation")}
                      />
                      <p>
                        {t(
                          "Scan with your camera to connect directly. Only show this QR code to someone you trust.",
                        )}
                      </p>
                    </div>
                    <span className="connection-or">{t("or")}</span>
                    <div>
                      <h3>{t("Enter the server code")}</h3>
                      <ServerCode key={invite.id} code={invite.code} />
                      <p>
                        {t("Choose")} <strong>{t("Use a server code")}</strong>{" "}
                        {t("in the app or")}{" "}
                        <a
                          href={invite.connectUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t("open code entry in a browser")}{" "}
                          <AdminIcon name="arrow" />
                        </a>
                        .
                      </p>
                      <p className="connection-next">
                        <AdminIcon name="security" />
                        {t(
                          "Next, look for a confirmation code on the new device. Enter it in the request below.",
                        )}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p>
                    {pendingStop
                      ? t("Cancellation pending.")
                      : invite
                        ? t("The code expired. Waiting for a new invitation.")
                        : t(
                            "Scan the QR code to connect directly, or enter the six-digit server code and wait for approval. Both codes refresh every five minutes while this page is open.",
                          )}
                  </p>
                )}
                <div className="connection-actions">
                  {!pendingStop && (
                    <button
                      type="button"
                      className={
                        displayed
                          ? "button button--secondary"
                          : "button button--primary"
                      }
                      disabled={loading}
                      onClick={() => void generate(invite?.id)}
                    >
                      <AdminIcon name={displayed ? "updates" : "pair"} />
                      {loading
                        ? t("Updating invitation…")
                        : displayed
                          ? t("Generate a new code")
                          : t("Show QR and server code")}
                    </button>
                  )}
                  {(invite || pendingStop) && (
                    <button
                      type="button"
                      className="button button--ghost"
                      disabled={loading}
                      onClick={() => void stop()}
                    >
                      {pendingStop
                        ? t("Retry cancellation")
                        : t("Stop sharing")}
                    </button>
                  )}
                  <span className="connection-host">
                    <AdminIcon name="lock" /> {settings.invitationOrigin}
                  </span>
                </div>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
          </section>
          {children}
          <section
            className="connection-panel"
            aria-labelledby="lan-discovery-title"
          >
            <label className="connection-row">
              <span className="connection-icon">
                <AdminIcon name="wifi" />
              </span>
              <span>
                <span className="connection-title" id="lan-discovery-title">
                  {t("Local network discovery")}
                </span>
                <span id="lan-hint">
                  {settings && !settings.lanAvailable
                    ? t(
                        "This server’s settings prevent nearby apps from finding it automatically.",
                      )
                    : t(
                        "Let nearby apps find this server. If you turn this off, you can still connect by entering its address.",
                      )}
                </span>
              </span>
              <input
                type="checkbox"
                className="connection-switch"
                role="switch"
                aria-label={t("Discoverable on the local network")}
                aria-describedby="lan-hint"
                checked={settings?.lanVisible ?? false}
                disabled={!settings?.lanAvailable || savingLan}
                onChange={(event) =>
                  void changeLan(event.currentTarget.checked)
                }
              />
            </label>
            {lanError && <p role="alert">{lanError}</p>}
          </section>
        </>
      )}
      <CloudflareTunnelSetup
        api={api}
        onChanged={() => {
          setInvite(undefined);
          setRetryAt(undefined);
          setPendingStop(undefined);
          setNotice("");
          setError("");
          setSettings(undefined);
          setRevision((value) => value + 1);
        }}
      />
    </>
  );
}
