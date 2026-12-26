import { LanguagePicker, useTranslation } from "../i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import type { StreamerApi } from "../api/client";
import type { InstallationStatus } from "./InstallationAccess";
import { AdminIcon, AdminHelp } from "./AdminUI";
import { Brand } from "./Brand";
import { MasterPinDialog } from "./MasterPinDialog";
import {
  clearPairingSession,
  readPairingSession,
  savePairingSession,
  takeServerInvitation,
  type PairingRequest,
} from "./client-pairing-session";
import "./client-pairing.css";

type Phase =
  "name" | "pending" | "expired" | "denied" | "approved" | "unavailable";

export function ClientPairing({
  status,
  api,
  onConnected,
  requestInstallation,
}: {
  status: InstallationStatus;
  api?: StreamerApi;
  onConnected(): void;
  requestInstallation<T>(path: string, body?: unknown): Promise<T>;
}) {
  const t = useTranslation();
  const [restored] = useState(() => readPairingSession(status.serverId));
  const [deviceName, setName] = useState(restored?.name);
  const name = deviceName ?? t("Home browser");
  const [request, setRequest] = useState<PairingRequest | null>(
    restored?.request ?? null,
  );
  const [phase, setPhase] = useState<Phase>(restored ? "pending" : "name");
  const [opening, setOpening] = useState(() =>
    new URLSearchParams(location.hash.slice(1)).has("connect"),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [signIn, setSignIn] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const running = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const approvalHeading = useRef<HTMLHeadingElement>(null);
  const connected = useRef(onConnected);
  connected.current = onConnected;

  useEffect(() => {
    if (!request || phase !== "pending") return;
    const update = () => {
      const seconds = Math.max(
        0,
        Math.ceil((Date.parse(request.expiresAt) - Date.now()) / 1000),
      );
      setRemaining(seconds);
      if (!seconds) {
        setPhase("expired");
        setPollError("");
        clearPairingSession();
      }
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [request, phase]);

  useEffect(() => {
    if (!request || phase !== "pending" || signIn) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const interval = Math.max(3, request.interval ?? 3) * 1000;
    const poll = async () => {
      if (!active || Date.now() >= Date.parse(request.expiresAt)) return;
      try {
        const result = await requestInstallation<{ status: string }>("poll", {
          requestId: request.requestId,
        });
        if (!active) return;
        setPollError("");
        if (result.status === "approved") {
          active = false;
          clearPairingSession();
          setPhase("approved");
          connected.current();
          return;
        }
        if (result.status === "expired" || result.status === "denied") {
          clearPairingSession();
          setPhase(result.status);
          return;
        }
      } catch (reason) {
        if (!active) return;
        if (
          reason instanceof Error &&
          "code" in reason &&
          reason.code === "POLL_TOO_FAST"
        ) {
          timer = setTimeout(() => void poll(), interval);
          return;
        }
        if (
          reason instanceof Error &&
          "code" in reason &&
          reason.code === "PAIRING_REJECTED"
        ) {
          clearPairingSession();
          setPollError("");
          setPhase("unavailable");
          return;
        }
        setPollError(
          t(
            "We can’t reach the server yet. We’ll keep trying until the code expires.",
          ),
        );
      }
      if (active) timer = setTimeout(() => void poll(), interval);
    };
    timer = setTimeout(() => void poll(), interval);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [t, request, phase, signIn, requestInstallation]);

  const submit = useCallback(async () => {
    if (running.current || !name.trim()) return;
    running.current = true;
    setBusy(true);
    setError("");
    setPollError("");
    try {
      const next = await requestInstallation<PairingRequest>("pair", {
        name: name.trim(),
      });
      if (
        !next.requestId ||
        !/^\d{6}$/.test(next.code) ||
        !Number.isFinite(Date.parse(next.expiresAt))
      )
        throw new Error(
          t("We couldn’t create a pairing code. Please try again."),
        );
      setRequest(next);
      savePairingSession(status.serverId, name.trim(), next);
      setRemaining(
        Math.max(
          0,
          Math.ceil((Date.parse(next.expiresAt) - Date.now()) / 1000),
        ),
      );
      setPhase("pending");
      setSignIn(false);
      requestAnimationFrame(() =>
        approvalHeading.current?.focus({ preventScroll: true }),
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : t("We couldn’t create a pairing code. Please try again."),
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [t, name, requestInstallation, status.serverId]);

  useEffect(() => {
    const invitation = takeServerInvitation();
    if (!invitation) return;
    setOpening(false);
    if (!status.serverId || invitation.serverId !== status.serverId) {
      setError(t("This invitation is for a different home server."));
      return;
    }
    if (invitation.key === "manual") {
      if (!request || Date.parse(request.expiresAt) <= Date.now())
        void submit();
      return;
    }
    if (!/^[0-9a-f]{64}$/.test(invitation.key)) return;
    clearPairingSession();
    setRequest(null);
    setOpening(true);
    setPhase("name");
    running.current = true;
    setBusy(true);
    void requestInstallation("connection/redeem", {
      key: invitation.key,
      serverId: status.serverId,
    })
      .then(
        () => {
          setPhase("approved");
          connected.current();
        },
        () => {
          setPhase("name");
          setError(
            t(
              "This QR invitation is unavailable. Scan a new QR code or request access below.",
            ),
          );
        },
      )
      .finally(() => {
        setOpening(false);
        running.current = false;
        setBusy(false);
      });
  }, [t, request, requestInstallation, status.serverId, submit]);
  const authorize = async (masterPin: string) => {
    const input = {
      masterPin,
      deviceName: name.trim() || t("Home browser"),
      admin: false,
    };
    if (api?.authorizeInstallation) await api.authorizeInstallation(input);
    else await requestInstallation("authorize", input);
    clearPairingSession();
    setPhase("approved");
    connected.current();
  };
  const editName = () => {
    clearPairingSession();
    setRequest(null);
    setPhase("name");
    setError("");
    setPollError("");
    requestAnimationFrame(() => nameInput.current?.focus());
  };
  const ready =
    status.householdReady !== false &&
    (status.claimed || status.householdReady === true);
  let approvalUrl = request
    ? new URL(
        `/admin/pair?code=${encodeURIComponent(request.code)}`,
        window.location.origin,
      ).href
    : "";
  if (request?.verificationUriComplete) {
    try {
      const provided = new URL(
        request.verificationUriComplete,
        window.location.origin,
      );
      if (["http:", "https:"].includes(provided.protocol))
        approvalUrl = provided.href;
    } catch {
      /* Keep the local approval URL. */
    }
  }
  const loopback =
    approvalUrl &&
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(approvalUrl).hostname);
  const minutes = String(Math.floor(remaining / 60)).padStart(2, "0");
  const seconds = String(remaining % 60).padStart(2, "0");

  if (opening || (busy && phase === "name"))
    return (
      <main className="client-pairing">
        <header className="client-pairing__brand">
          <Brand />
          <LanguagePicker />
        </header>
        <div
          className="client-pairing__panel client-pairing__outcome"
          role="status"
        >
          <AdminIcon name="connection" />
          <h1>
            {opening
              ? t("Connecting to your server…")
              : t("Preparing your confirmation code…")}
          </h1>
        </div>
      </main>
    );

  return (
    <main className="client-pairing">
      <header className="client-pairing__brand">
        <Brand />
        <LanguagePicker />
        <span>
          <AdminIcon name="security" />
          {t("Household connection")}
        </span>
      </header>
      <section
        className="client-pairing__panel"
        aria-labelledby="client-pairing-title"
      >
        <header className="client-pairing__intro">
          <div className="client-pairing__intro-top">
            <span className="client-pairing__icon">
              <AdminIcon name="devices" />
            </span>
            {ready && (phase === "name" || phase === "pending") && (
              <ol
                className="client-pairing__progress"
                aria-label={t("Pairing progress")}
              >
                <li aria-current={phase === "name" ? "step" : undefined}>
                  <span>
                    {phase === "name" ? "1" : <AdminIcon name="check" />}
                  </span>
                  {t("This device")}
                </li>
                <li aria-current={phase !== "name" ? "step" : undefined}>
                  <span>2</span>
                  {t("Approval")}
                </li>
              </ol>
            )}
          </div>
          <h1 id="client-pairing-title">
            {!ready
              ? status.claimed
                ? t("Your household is not ready yet")
                : t("Set up your household first")
              : t("Connect this device")}
          </h1>
          {!ready ? (
            <p>
              {t(
                "The server owner can create a household or import a backup in household administration.",
              )}
            </p>
          ) : phase === "name" ? (
            <p>
              {t(
                "Request approval from the server owner or sign in with your Master PIN.",
              )}
            </p>
          ) : null}
          {status.householdName && (
            <div className="client-pairing__household">
              <AdminIcon name="household" />
              <span>
                {t("Connecting to")} <strong>{status.householdName}</strong>
              </span>
            </div>
          )}
        </header>
        {!ready ? (
          <div className="client-pairing__setup">
            <a className="button button--primary" href="/admin">
              {t("Open household administration")}
              <AdminIcon name="arrow" />
            </a>
          </div>
        ) : (
          <>
            {phase === "name" ? (
              <div className="client-pairing__start">
                <form
                  className="client-pairing__form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submit();
                  }}
                  aria-labelledby="client-device-title"
                >
                  <div className="client-pairing__form-heading">
                    <h2 id="client-device-title">{t("Name this device")}</h2>
                  </div>

                  <label className="field" htmlFor="client-device-name">
                    <span>{t("Device name")}</span>
                    <input
                      ref={nameInput}
                      id="client-device-name"
                      value={name}
                      maxLength={80}
                      required
                      disabled={busy}
                      placeholder={t("For example, Living room TV")}
                      aria-describedby="client-device-hint"
                      onChange={(event) => setName(event.target.value)}
                    />
                  </label>
                  <p className="client-pairing__hint" id="client-device-hint">
                    {t("Choose a name the server owner will recognize.")}
                  </p>
                  <button
                    className="button button--primary"
                    type="submit"
                    disabled={busy || !name.trim()}
                  >
                    <AdminIcon name="pair" />
                    {busy ? t("Preparing code...") : t("Show pairing code")}
                  </button>
                </form>
                <aside
                  className="client-pairing__guide"
                  aria-labelledby="client-pairing-guide-title"
                >
                  <h2 id="client-pairing-guide-title">
                    {t("What happens next?")}
                  </h2>
                  <ol>
                    <li>
                      <span>1</span>
                      <div>
                        <strong>{t("Share the confirmation code")}</strong>
                        <p>
                          {t(
                            "Give the code on the next screen to the server owner.",
                          )}
                        </p>
                      </div>
                    </li>
                    <li>
                      <span>2</span>
                      <div>
                        <strong>{t("Wait for approval")}</strong>
                        <p>
                          {t(
                            "Ask the owner to enter your code in Administration → Devices. This page updates automatically.",
                          )}
                        </p>
                      </div>
                    </li>
                  </ol>
                </aside>
              </div>
            ) : phase === "pending" && request ? (
              <div className="client-pairing__approval">
                <div className="client-pairing__scan">
                  {request.qrCodeDataUrl && !loopback ? (
                    <div className="client-pairing__qr">
                      <img
                        src={request.qrCodeDataUrl}
                        width={208}
                        height={208}
                        alt={t(
                          "Scan to approve this device on your home server",
                        )}
                      />
                    </div>
                  ) : null}
                  <strong>
                    {!loopback && request.qrCodeDataUrl
                      ? t("Or scan with the owner’s phone")
                      : t("For the server owner")}
                  </strong>
                  <a
                    href={approvalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("Open approval page")}
                    <AdminIcon name="arrow" />
                  </a>
                  {loopback && (
                    <p className="client-pairing__hint">
                      {t(
                        "This link opens on this computer. On another device, use your server's network address.",
                      )}
                    </p>
                  )}
                </div>
                <div className="client-pairing__instructions">
                  <h2 ref={approvalHeading} tabIndex={-1}>
                    {t("Approve this device")}
                  </h2>
                  <p>
                    {t("Ask the owner to enter this confirmation code in")}{" "}
                    <strong>{t("Administration → Connection")}</strong>{" "}
                    {t("or")} <strong>{t("Devices")}</strong>
                    {t(", then select")} <strong>{t("Approve")}</strong>.
                  </p>
                  <div className="client-pairing__code-box">
                    <span>{t("Device confirmation code")}</span>
                    <div
                      className="client-pairing__code"
                      aria-label={t("Pairing code {0}", request.code)}
                    >
                      <span>{request.code.slice(0, 3)}</span>{" "}
                      <span>{request.code.slice(3)}</span>
                    </div>
                    <span className="client-pairing__request-name">
                      <AdminIcon name="devices" />
                      {name.trim()}
                    </span>
                  </div>
                  <div
                    className={`client-pairing__status${pollError ? " client-pairing__status--warning" : ""}`}
                    role="status"
                  >
                    <span aria-hidden="true" />
                    {pollError
                      ? t("Reconnecting to the server")
                      : t("Waiting for approval")}
                  </div>
                  <p
                    className="client-pairing__expiry"
                    role="timer"
                    aria-live="off"
                  >
                    <AdminIcon name="clock" />
                    {t("Expires in")}{" "}
                    <strong>
                      {minutes}:{seconds}
                    </strong>
                    <AdminHelp label={t("About the pairing code")}>
                      {t(
                        "Use this code to approve this device only. A server code helps you find the server.",
                      )}
                    </AdminHelp>
                  </p>
                  <button
                    className="client-pairing__text-button"
                    type="button"
                    disabled={busy}
                    onClick={editName}
                  >
                    {t("Change device name or start again")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="client-pairing__outcome">
                <span className="client-pairing__outcome-icon">
                  <AdminIcon name={phase === "approved" ? "check" : "clock"} />
                </span>
                <h2>
                  {phase === "expired"
                    ? t("Your pairing code has expired")
                    : phase === "denied"
                      ? t("This connection was declined")
                      : phase === "unavailable"
                        ? t("This pairing request is no longer available")
                        : t("Device connected")}
                </h2>
                <p>
                  {phase === "expired"
                    ? t(
                        "Codes last five minutes. Get a new one when the owner is ready to approve this device.",
                      )
                    : phase === "denied"
                      ? t(
                          "The household owner did not approve this request. Check with them before trying again.",
                        )
                      : phase === "unavailable"
                        ? t(
                            "The request can no longer be verified. Get a new code to connect this device.",
                          )
                        : t("Opening your household...")}
                </p>
                {phase !== "approved" && (
                  <div className="client-pairing__outcome-actions">
                    <button
                      className="button button--primary"
                      type="button"
                      disabled={busy}
                      onClick={() => void submit()}
                    >
                      <AdminIcon name="pair" />
                      {busy ? t("Preparing code...") : t("Get a new code")}
                    </button>
                    <button
                      className="button button--ghost"
                      type="button"
                      disabled={busy}
                      onClick={editName}
                    >
                      {t("Change device name")}
                    </button>
                  </div>
                )}
              </div>
            )}
            {(error || pollError) && (
              <p className="client-pairing__error" role="alert">
                <AdminIcon name="info" />
                {error || pollError}
              </p>
            )}
            {phase !== "approved" && (
              <section
                className="client-pairing__alternative"
                aria-labelledby="client-pairing-pin-title"
              >
                <span className="client-pairing__alternative-icon">
                  <AdminIcon name="lock" />
                </span>
                <div>
                  <h2 id="client-pairing-pin-title">
                    {t("Know the Master PIN?")}
                  </h2>
                  <p>
                    {t("Connect directly with your household's 8-digit PIN.")}
                  </p>
                </div>
                <button
                  className="button button--secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => setSignIn(true)}
                >
                  {t("Sign in on this device")}
                </button>
              </section>
            )}
          </>
        )}
      </section>
      {ready && (
        <footer className="client-pairing__footer">
          <span>
            <AdminIcon name="security" />
            {t("After approval, this device connects directly to your server.")}
          </span>
          <a href="/admin">
            {t("Open household administration")}
            <AdminIcon name="arrow" />
          </a>
        </footer>
      )}
      {signIn && (
        <MasterPinDialog
          title={t("Enter your Master PIN")}
          description={t(
            "Connect this device with your household's 8-digit Master PIN.",
          )}
          onSubmit={authorize}
          onCancel={() => setSignIn(false)}
          onAskOwner={() => void submit()}
          askOwnerLabel={t("Ask household owner to approve this device")}
        />
      )}
    </main>
  );
}
