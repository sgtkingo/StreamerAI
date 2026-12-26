import { LanguagePicker, translate, useTranslation } from "../i18n";
import { useCallback, useEffect, useState } from "react";
import type { StreamerApi } from "../api/client";
import { AccountLogin } from "./AccountLogin";
import { DigitSlotsInput } from "./DigitSlotsInput";
import { ClientPairing } from "./ClientPairing";
import { AdminIcon, AdminStatus } from "./AdminUI";
import { AdminHelp as InfoTip } from "./AdminUI";
import { Brand } from "./Brand";

export interface InstallationStatus {
  enabled: boolean;
  claimed: boolean;
  paired: boolean;
  role: "owner" | "viewer" | null;
  serverId?: string;
  clientId?: string;
  householdId?: string;
  householdReady?: boolean;
  householdName?: string;
  masterPinEnabled?: boolean;
  cloudConfigured?: boolean;
  cloudLinked?: boolean;
  /** A new household has not finished the administration onboarding yet. */
  adminOnboardingPending?: boolean;
  cloudRecoveryAuthorized?: boolean;
  setupAvailable?: boolean;
  setupAuthorized?: boolean;
}
async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/v1/installation/${path}`, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers:
      body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const result = (await response.json().catch(() => null)) as {
      error?: { code?: unknown };
    } | null;
    const error = new Error(
      response.status === 429
        ? translate(
            "Too many attempts. Wait a few minutes before trying again.",
          )
        : translate(
            "We couldn’t confirm that code. Check the digits and try again.",
          ),
    );
    Object.assign(error, {
      code:
        typeof result?.error?.code === "string" ? result.error.code : undefined,
    });
    throw error;
  }
  return response.json() as Promise<T>;
}
export const getInstallationStatus = () => call<InstallationStatus>("status");
export const beginHouseholdSetup = () =>
  call<{ setupAuthorized: boolean }>("setup", {});
interface InstallationAccessProps {
  status: InstallationStatus;
  onConnected(): void;
  api?: StreamerApi;
  administration?: boolean;
}

export function InstallationAccess(props: InstallationAccessProps) {
  return props.administration ? (
    <AdministrationAccess {...props} />
  ) : (
    <ClientPairing {...props} requestInstallation={call} />
  );
}

function AdministrationAccess({
  status,
  onConnected,
  api,
}: InstallationAccessProps) {
  const t = useTranslation();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cloudLogin, setCloudLogin] = useState(false);
  const authorize = async () => {
    if (busy || !/^\d{8}$/.test(pin)) return;
    setBusy(true);
    setError("");
    try {
      const input = {
        masterPin: pin,
        deviceName: t("Home browser"),
        admin: true,
      };
      if (api?.authorizeInstallation) await api.authorizeInstallation(input);
      else await call("authorize", input);
      setPin("");
      onConnected();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : t("Authorization failed."),
      );
    } finally {
      setBusy(false);
    }
  };
  if (cloudLogin && api)
    return (
      <AccountLogin
        api={api}
        compact
        adminLogin
        onCancel={() => setCloudLogin(false)}
        onAuthenticated={onConnected}
      />
    );
  return (
    <main className="installation-screen admin-login">
      <div className="admin-login__brand">
        <Brand />
        <LanguagePicker />
        <AdminStatus>{t("Home server")}</AdminStatus>
      </div>
      <div className="admin-login__icon">
        <AdminIcon name="lock" />
      </div>
      <p className="eyebrow">{t("StreamerAI home server")}</p>
      <h1>{t("Sign in to administration")}</h1>
      <p>{t("Enter your household’s Master PIN to manage this server.")}</p>
      <div className="admin-login__household">
        <AdminIcon name="household" />
        <strong>{status.householdName ?? t("Your household")}</strong>
        <AdminStatus tone={status.householdReady ? "success" : "neutral"}>
          {status.householdReady ? t("Ready") : t("Home server")}
        </AdminStatus>
      </div>
      {!status.claimed && status.householdReady !== true ? (
        <a className="button button--primary" href="/admin">
          {t("Set up your household")}
        </a>
      ) : (
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void authorize();
          }}
        >
          <DigitSlotsInput
            label={t("Household Master PIN")}
            value={pin}
            onChange={setPin}
            disabled={busy}
          />
          <div className="admin-login__pin-help">
            <span>{t("8-digit household PIN")}</span>
            {status.cloudLinked && status.cloudConfigured && (
              <a href="/admin/recover">{t("Forgot PIN?")}</a>
            )}
          </div>
          <button
            className="button button--primary"
            type="submit"
            disabled={busy || !/^\d{8}$/.test(pin)}
          >
            {busy ? t("Authorizing...") : t("Open administration")}
          </button>
        </form>
      )}
      {status.claimed &&
        status.cloudConfigured &&
        status.cloudLinked !== false &&
        api?.startDeviceAuthorization && (
          <button
            className="button button--secondary"
            type="button"
            onClick={() => setCloudLogin(true)}
          >
            <AdminIcon name="cloud" />
            {t("Sign in with cloud account")}
          </button>
        )}
      <p className="admin-login__help">
        <AdminIcon name="security" />
        {t("This browser connects directly to your home server.")}{" "}
        <InfoTip label={t("About administration access")}>
          {t(
            "Use your Master PIN to manage this server. You’ll sign in separately in each browser. Your profiles and other devices stay connected.",
          )}
        </InfoTip>
      </p>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

export function InstallationDevices({
  requestsOnly = false,
  initialCode = "",
  onPairingResolved,
}: {
  requestsOnly?: boolean;
  initialCode?: string;
  onPairingResolved?(code: string): void;
}) {
  const t = useTranslation();
  const [data, setData] = useState<{
    devices: {
      id: string;
      name: string;
      role: string;
      current: boolean;
      lastSeenAt?: number;
    }[];
    pending: { id: string; name: string; code?: string }[];
  } | null>(null);
  const [owner, setOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = useCallback(
    () => call<NonNullable<typeof data>>("devices").then(setData),
    [],
  );
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    void getInstallationStatus()
      .then((status) => {
        if (!active || status.role !== "owner") return;
        setOwner(true);
        void refresh().catch(() =>
          setError(t("Devices could not be loaded. Try refreshing this page.")),
        );
        timer = setInterval(() => {
          void refresh().catch(() => undefined);
        }, 5000);
      })
      .catch(() =>
        setError(
          t("Server access could not be checked. Try refreshing this page."),
        ),
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [t, refresh]);
  useEffect(() => {
    if (
      !data ||
      !initialCode ||
      data.pending.some((item) => item.code === initialCode)
    )
      return;
    setNotice(
      t(
        "This request is no longer active. Check whether the device is already connected.",
      ),
    );
    onPairingResolved?.(initialCode);
  }, [t, data, initialCode, onPairingResolved]);
  if (!owner && !loading && !error) return null;
  const action = async (
    path: string,
    input: unknown,
    onSuccess?: () => void,
  ) => {
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await call(path, input);
      onSuccess?.();
      await refresh();
      setRevokeId(null);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : t("Device action failed."),
      );
    } finally {
      setPending(false);
    }
  };
  const requests = data && (
    <section
      className={requestsOnly ? "" : "admin-subsection"}
      aria-labelledby="pairing-requests-title"
    >
      <div className="admin-card-heading">
        <h3 id="pairing-requests-title">{t("Pairing requests")}</h3>
        <AdminStatus tone={data.pending.length ? "warning" : "neutral"}>
          {data.pending.length
            ? t("{0} awaiting approval", data.pending.length)
            : t("None pending")}
        </AdminStatus>
      </div>
      {data.pending.length === 0 && (
        <p className="settings-note">
          {t(
            "When a device asks to connect, enter the code shown on that device here.",
          )}
        </p>
      )}
      {data.pending.map((item) => {
        const linked = !!item.code && item.code === initialCode;
        const code = codes[item.id] ?? (linked ? initialCode : "");
        function decide(approve: boolean) {
          if (approve && code.length !== 6) return;
          void action(
            "decision",
            {
              requestId: item.id,
              ...(approve ? { code } : {}),
              approve,
            },
            () => {
              setNotice(
                item.name +
                  (approve
                    ? " " + t("was approved.")
                    : " " + t("was denied access.")),
              );
              if (linked) onPairingResolved?.(initialCode);
            },
          );
        }
        return (
          <form
            className="deployment-card admin-pairing-request"
            key={item.id}
            onSubmit={(event) => {
              event.preventDefault();
              decide(true);
            }}
          >
            <div className="admin-device__identity">
              <AdminIcon name="devices" />
              <strong>{item.name}</strong>
            </div>
            <p className="settings-note">
              {linked
                ? t("Check that the code matches the device before approving.")
                : t(
                    "Enter the code shown on the new device. Only approve devices you recognise.",
                  )}
            </p>
            <label className="field">
              <span>{t("Code shown on the requesting device")}</span>
              <input
                value={code}
                placeholder="000 000"
                inputMode="numeric"
                autoComplete="one-time-code"
                disabled={pending}
                onChange={(event) =>
                  setCodes({
                    ...codes,
                    [item.id]: event.target.value
                      .replace(/\D/g, "")
                      .slice(0, 6),
                  })
                }
              />
            </label>
            <div className="deployment-actions">
              <button
                className="button button--primary"
                type="submit"
                disabled={pending || code.length !== 6}
              >
                {t("Approve")}
              </button>
              <button
                className="button button--secondary"
                type="button"
                disabled={pending}
                onClick={() => decide(false)}
              >
                {t("Deny")}
              </button>
            </div>
          </form>
        );
      })}
    </section>
  );
  if (requestsOnly) {
    if (!data?.pending.length && !notice && !error) return null;
    return (
      <section
        className="profile-page__section connection-requests"
        aria-live="polite"
      >
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        {data?.pending.length ? requests : null}
      </section>
    );
  }
  return (
    <section className="profile-page__section">
      <div className="admin-card-heading">
        <h2>
          {t("Approved devices")}{" "}
          <InfoTip label={t("How device access works")}>
            {t(
              "Administrators can change settings. Viewers can watch videos. You can remove a device without signing anyone out on other devices.",
            )}
          </InfoTip>
        </h2>
        <AdminStatus>
          {data ? t("{0} connected", data.devices.length) : t("Loading…")}
        </AdminStatus>
      </div>
      <p>
        {t(
          "Each device needs your approval before it can connect. You can remove its access here at any time.",
        )}
      </p>
      {!data && !error && <p role="status">{t("Loading device access…")}</p>}
      {notice && <p role="status">{notice}</p>}
      {requests}
      <div className="admin-device-list">
        {data?.devices.map((device) => (
          <article className="admin-device" key={device.id}>
            <div className="admin-device__identity">
              <span className="admin-device__icon">
                <AdminIcon name="devices" />
              </span>
              <div>
                <strong>{device.name}</strong>
                <div className="admin-device__meta">
                  <AdminStatus>
                    {device.role === "owner" ? t("Administrator") : t("Viewer")}
                  </AdminStatus>
                  {device.current && (
                    <AdminStatus tone="success">{t("This device")}</AdminStatus>
                  )}
                </div>
                {device.lastSeenAt && (
                  <p className="settings-note">
                    {t("Last seen")}{" "}
                    {new Date(device.lastSeenAt).toLocaleString(t.locale)}
                  </p>
                )}
              </div>
            </div>
            {!device.current &&
              (device.role !== "owner" ||
                (data?.devices.filter((item) => item.role === "owner").length ??
                  0) > 1) && (
                <button
                  className="button button--ghost admin-danger-button"
                  type="button"
                  disabled={pending}
                  onClick={() => setRevokeId(device.id)}
                >
                  <AdminIcon name="trash" />
                  {t("Revoke access")}
                </button>
              )}
            {revokeId === device.id && (
              <div
                className="admin-confirmation"
                role="alertdialog"
                aria-label={t("Revoke access for {0}?", device.name)}
              >
                <p>
                  {t("Remove")} <strong>{device.name}</strong>{" "}
                  {t("from this server? It will need to pair again.")}
                </p>
                <div className="deployment-actions">
                  <button
                    className="button button--secondary admin-danger-button"
                    disabled={pending}
                    onClick={() =>
                      void action("revoke", { deviceId: device.id })
                    }
                  >
                    {pending ? t("Removing…") : t("Confirm removal")}
                  </button>
                  <button
                    className="button button--ghost"
                    disabled={pending}
                    onClick={() => setRevokeId(null)}
                  >
                    {t("Cancel")}
                  </button>
                </div>
              </div>
            )}
          </article>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
