import { useTranslation } from "../i18n";
import { useEffect, useRef, useState } from "react";
import {
  safeErrorMessage,
  type CloudflareTunnelStatus,
  type StreamerApi,
  type WarpHealth,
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
  const t = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(t("Copied."));
    } catch {
      inputRef.current?.focus();
      inputRef.current?.select();
      setMessage(t("Copy the selected value manually."));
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
  const t = useTranslation();
  const [status, setStatus] = useState<CloudflareTunnelStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [routeMessage, setRouteMessage] = useState("");
  const [routeError, setRouteError] = useState("");
  const [health, setHealth] = useState<WarpHealth | null>();
  const [draft, setTeam] = useState<string>();
  const suggestion =
    status?.requiresWarp && !status.warpTeam
      ? health?.suggestedTeam
      : undefined;
  const team = draft ?? status?.warpTeam ?? suggestion ?? "";
  const importTeam = (
    window as Window & {
      streamerDesktop?: { warpTeam?: () => Promise<string | undefined> };
    }
  ).streamerDesktop?.warpTeam;
  const validTeam =
    !team || /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team);

  useEffect(() => {
    let active = true;
    void api
      .getCloudflareTunnel?.()
      .then((value) => {
        if (!active) return;
        setStatus(value);
        setTeam(undefined);
      })
      .catch((cause: unknown) => {
        if (active) setError(safeErrorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [api, loadAttempt]);

  useEffect(() => {
    setHealth(undefined);
    const check = api.getWarpHealth;
    if (!check || !status?.canManage || !status.advertisedOrigin) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const next = await check();
        if (active) setHealth(next);
      } catch {
        if (active) setHealth(null);
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [api, status]);

  async function importDeviceTeam() {
    if (!importTeam || busy) return;
    setBusy(true);
    setRouteMessage("");
    setRouteError("");
    try {
      const detected = await importTeam();
      if (detected) {
        setTeam(detected);
        setRouteMessage(
          t(
            "Check the team name we found on this device. Choose Save team to share it.",
          ),
        );
      } else {
        setRouteMessage(
          t(
            "No team shared. Check your Cloudflare One registration or enter the name manually.",
          ),
        );
      }
    } catch {
      setRouteError(t("Could not read the team from Cloudflare One."));
    } finally {
      setBusy(false);
    }
  }

  if (!api.getCloudflareTunnel) return null;

  const address = status?.advertisedOrigin;
  const statusLabel = !status
    ? error
      ? t("Status unavailable")
      : t("Loading settings")
    : !status.available
      ? t("Pairing required")
      : !status.canManage
        ? t("Local setup required")
        : address
          ? t("HTTPS address set")
          : t("HTTPS address not set");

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
      setTeam(warpTeam === null ? "" : undefined);
      onChanged?.();
      setRouteMessage(
        t(
          "Saved. Show a new QR code and server code to share this connection.",
        ),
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
      <WarpConnectionStatus addressStatus={statusLabel} health={health} />
      {status?.canManage &&
        api.setWarpInvites &&
        typeof status.requiresWarp === "boolean" && (
          <div className="warp-invites">
            <label className="connection-row">
              <span>
                <strong>{t("Use WARP for auto-connect")}</strong>
                <span id="warp-invites-hint">
                  {address ? (
                    <>
                      {t("Share")} <b>{address}</b>{" "}
                      {t(
                        "via QR and server code. Clients will be prompted to connect Cloudflare One. Changing this stops the current invitation.",
                      )}
                    </>
                  ) : (
                    t(
                      "Configure the private HTTPS address below to use WARP for pairing.",
                    )
                  )}
                </span>
              </span>
              <input
                className="connection-switch"
                type="checkbox"
                role="switch"
                aria-label={t("Use WARP for auto-connect")}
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
                  <span>{t("Team name for invitations (optional)")}</span>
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
                  {t("Save team")}
                </button>
                <span
                  id="warp-team-hint"
                  role={validTeam ? undefined : "alert"}
                >
                  {validTeam
                    ? suggestion && draft === undefined
                      ? t(
                          "We found this team name in Cloudflare One on the server. Choose Save team to include it in new invitations. Anyone with a QR code or server code can see it. Saving ends the current invitation.",
                        )
                      : t(
                          "Enter your Cloudflare Zero Trust team name to fill it in at sign-in, or leave it blank for manual setup. Anyone with a QR code or server code can see the name. Saving ends the current invitation.",
                        )
                    : t(
                        "Enter only the short team name (1–63 letters, digits or internal hyphens).",
                      )}
                </span>
                {importTeam && !status.warpTeam && !team && (
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy}
                    onClick={() => void importDeviceTeam()}
                  >
                    {t("Use team from this device")}
                  </button>
                )}
              </form>
            )}
            {routeError && <p role="alert">{routeError}</p>}
            {routeMessage && <p role="status">{routeMessage}</p>}
          </div>
        )}

      <CloudflareTunnelGuide savedTeam={status?.warpTeam}>
        <section
          className="cloudflare-tunnel__panel cloudflare-tunnel__settings"
          aria-labelledby="cloudflare-settings-title"
        >
          <h3 id="cloudflare-settings-title">{t("Connect a device")}</h3>

          {!status && !error && (
            <p className="cloudflare-tunnel__muted">
              {t("Loading configuration…")}
            </p>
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
              {t("Retry loading settings")}
            </button>
          )}
          {status?.available === false && (
            <AdminNote tone="warning">
              {t(
                "Enable paired device access in StreamerAI to configure this service.",
              )}
            </AdminNote>
          )}
          {status?.available && !status.canManage && (
            <AdminNote>
              {t(
                "Manage this service from the local server address as the paired household owner.",
              )}
            </AdminNote>
          )}

          {status?.canManage &&
            (address ? (
              <>
                <p>
                  {t(
                    "Before sharing, connect through WARP and check that this address points to your private IP.",
                  )}
                </p>
                <ConnectionValue
                  label={t("Advertised HTTPS address")}
                  value={address}
                  action={t("Copy address")}
                  key={address}
                />
                {status.advertisedConnectionLink && (
                  <ConnectionValue
                    label={t("StreamerAI connection link")}
                    value={status.advertisedConnectionLink}
                    action={t("Copy link")}
                    key={status.advertisedConnectionLink}
                  />
                )}
                <p>
                  {t(
                    "The link identifies your server. You’ll still need to approve each new device.",
                  )}
                </p>
              </>
            ) : (
              <>
                <p>
                  {t(
                    "Set the address in the server configuration. Replace this example with your private HTTPS address and port.",
                  )}
                </p>
                <ConnectionValue
                  label={t("Example server setting")}
                  value="STREAMERAI_ADVERTISE_URL=https://cinema.example.com:8445"
                  action={t("Copy setting")}
                />
                <p>
                  {t("Keep")} <code>STREAMERAI_WEB_ORIGIN</code>{" "}
                  {t(
                    "on HTTPS. Restart the server after changing the settings, then reload this page to get your connection link.",
                  )}
                </p>
              </>
            ))}
          <p className="cloudflare-tunnel__muted">
            {t(
              "Manage routes and DNS in Cloudflare. Even when WARP is connected, you’ll need to check that you can open this private address.",
            )}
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
