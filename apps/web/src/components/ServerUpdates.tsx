import { translate, useTranslation } from "../i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminIcon, AdminNote, AdminStatus } from "./AdminUI";
import { useToasts } from "./ToastProvider";

export interface ServerUpdateStatus {
  supported: boolean;
  unsupportedReason?: "development" | "platform";
  currentVersion: string;
  state:
    | "unsupported"
    | "idle"
    | "checking"
    | "available"
    | "downloading"
    | "ready"
    | "installing"
    | "error";
  latestVersion: string | null;
  releaseNotesUrl: string | null;
  downloadBytes: number | null;
  downloadedBytes: number | null;
  checkedAt: string | null;
  error: string | null;
  settings: { autoDownload: boolean; nightlyInstall: boolean };
  remindAfter: string | null;
  playbackActive: boolean;
  nightlyWindow: { startHour: number; endHour: number };
  lastResult: {
    result: "installed" | "current" | "rolled-back" | "failed";
    version: string | null;
    from: string | null;
    message?: string;
    at: string;
  } | null;
}

class ServerUpdateRequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request(
  path = "",
  method: "GET" | "POST" | "PUT" = "GET",
  body?: unknown,
): Promise<ServerUpdateStatus> {
  const response = await fetch(`/api/v1/server/updates${path}`, {
    method,
    cache: "no-store",
    credentials: "same-origin",
    headers:
      body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const failure = (await response.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ServerUpdateRequestError(
      failure?.error?.message ??
        translate("Server updates are unavailable right now."),
      failure?.error?.code ?? "UPDATE_REQUEST_FAILED",
      response.status,
    );
  }
  return response.json() as Promise<ServerUpdateStatus>;
}

const ACTIVE_STATES = new Set(["checking", "downloading", "installing"]);
const megabytes = (bytes: number) =>
  `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
const hour = (value: number) => `${String(value).padStart(2, "0")}:00`;

/** Whether the owner should be reminded about an offered update now. */
export function shouldRemind(
  status: ServerUpdateStatus | null,
  now = Date.now(),
) {
  return (
    !!status?.supported &&
    !!status.latestVersion &&
    (status.state === "available" || status.state === "ready") &&
    (!status.remindAfter || Date.parse(status.remindAfter) <= now)
  );
}

/**
 * Owner-only server update status. Polls while an operation is running and
 * reloads the page once the server comes back with a new version.
 */
export function useServerUpdates(enabled = true) {
  const [status, setStatus] = useState<ServerUpdateStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const installingFrom = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const value = await request();
      setStatus(value);
      setUnavailable(false);
      return value;
    } catch (reason) {
      if (reason instanceof ServerUpdateRequestError && reason.status === 403)
        setUnavailable(true);
      throw reason;
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void request()
      .then((value) => active && setStatus(value))
      .catch((reason) => {
        if (
          active &&
          reason instanceof ServerUpdateRequestError &&
          reason.status === 403
        )
          setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !status || !ACTIVE_STATES.has(status.state)) return;
    if (status.state === "installing")
      installingFrom.current ??= status.currentVersion;
    const timer = setInterval(
      () => {
        // While the updater restarts the server, requests fail; keep waiting.
        void request()
          .then((value) => {
            if (
              installingFrom.current &&
              value.currentVersion !== installingFrom.current
            ) {
              window.location.reload();
              return;
            }
            if (value.lastResult && value.state !== "installing")
              installingFrom.current = null;
            setStatus(value);
          })
          .catch(() => undefined);
      },
      status.state === "installing" ? 4000 : 1500,
    );
    return () => clearInterval(timer);
  }, [enabled, status]);
  return { status, setStatus, refresh, unavailable };
}

export function ServerUpdatesPanel() {
  const t = useTranslation();
  const { status, setStatus } = useServerUpdates();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [confirmPlayback, setConfirmPlayback] = useState(false);
  const { showToast } = useToasts();
  const act = async (
    name: string,
    action: () => Promise<ServerUpdateStatus>,
  ) => {
    setPending(name);
    setError("");
    try {
      const value = await action();
      setStatus(value);
      if (
        name === "check" &&
        value.state === "idle" &&
        !value.error &&
        value.checkedAt
      )
        showToast(t("Up to date"), "success");
      return value;
    } catch (reason) {
      if (
        reason instanceof ServerUpdateRequestError &&
        reason.code === "PLAYBACK_ACTIVE"
      )
        setConfirmPlayback(true);
      else
        setError(
          reason instanceof Error
            ? reason.message
            : t("The update action failed."),
        );
      return null;
    } finally {
      setPending("");
    }
  };
  if (!status)
    return (
      <section className="profile-page__section">
        <h2>{t("Server updates")}</h2>
        <p role="status">{t("Checking update status…")}</p>
      </section>
    );
  if (!status.supported)
    return (
      <section className="profile-page__section">
        <div className="admin-card-heading">
          <h2>{t("Server updates")}</h2>
          <AdminStatus>
            {t("Version")} {status.currentVersion}
          </AdminStatus>
        </div>
        <AdminNote>
          <strong>
            {t("Automatic updates need the Windows server installer.")}
          </strong>{" "}
          {status.unsupportedReason === "platform"
            ? t(
                "Update this server with its package manager or a new release package.",
              )
            : t(
                "For a source installation, pull the latest changes with Git. For Docker, update the container image.",
              )}
        </AdminNote>
      </section>
    );
  const { state, latestVersion } = status;
  const progress =
    state === "downloading" && status.downloadBytes
      ? Math.min(
          100,
          Math.round(
            ((status.downloadedBytes ?? 0) / status.downloadBytes) * 100,
          ),
        )
      : null;
  const tone =
    state === "ready" || state === "available"
      ? "warning"
      : state === "error"
        ? "danger"
        : state === "installing" ||
            state === "downloading" ||
            state === "checking"
          ? "neutral"
          : "success";
  const label = {
    unsupported: t("Unavailable"),
    idle: status.checkedAt ? t("Up to date") : t("Not checked yet"),
    checking: t("Checking…"),
    available: t("Version {0} available", latestVersion),
    downloading:
      progress === null ? t("Downloading…") : t("Downloading {0}%", progress),
    ready: t("Version {0} ready to install", latestVersion),
    installing: t("Installing…"),
    error: t("Check failed"),
  }[state];
  const saveSetting = (
    key: "autoDownload" | "nightlyInstall",
    value: boolean,
  ) =>
    void act(key, () => request("/settings", "PUT", { [key]: value })).then(
      (result) => {
        if (result) showToast(t("Update preference saved."), "success");
      },
    );
  const install = (allowDuringPlayback = false) =>
    void act("install", () =>
      request("/install", "POST", {
        confirm: "install-server-update",
        version: latestVersion,
        allowDuringPlayback,
      }),
    ).then((result) => {
      if (result) {
        setConfirmPlayback(false);
        showToast(
          t("Installing the update. StreamerAI restarts in a moment."),
          "success",
        );
      }
    });
  const result = status.lastResult;
  return (
    <section
      className="profile-page__section server-updates"
      aria-busy={state === "installing" || state === "downloading"}
    >
      <div className="admin-card-heading">
        <h2>{t("Server updates")}</h2>
        <AdminStatus tone={tone}>{label}</AdminStatus>
      </div>
      <dl className="server-updates__versions">
        <div>
          <dt>{t("Installed")}</dt>
          <dd>{status.currentVersion}</dd>
        </div>
        <div>
          <dt>{t("Latest")}</dt>
          <dd>
            {latestVersion ??
              (state === "idle" && status.checkedAt
                ? status.currentVersion
                : "—")}
            {status.releaseNotesUrl && (
              <>
                {" "}
                <a
                  href={status.releaseNotesUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("What's new")} <AdminIcon name="arrow" />
                </a>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>{t("Last checked")}</dt>
          <dd>
            {status.checkedAt
              ? new Date(status.checkedAt).toLocaleString(t.locale)
              : t("Not yet")}
          </dd>
        </div>
      </dl>
      {result?.result === "installed" &&
        result.version === status.currentVersion && (
          <AdminNote>
            <strong>
              {t("Updated to")} {result.version}.
            </strong>
            {result.from
              ? " " +
                t(
                  "Previous version {0} is kept for automatic rollback.",
                  result.from,
                )
              : ""}
          </AdminNote>
        )}
      {(result?.result === "rolled-back" || result?.result === "failed") && (
        <AdminNote tone="warning">
          <strong>
            {result.result === "rolled-back"
              ? t(
                  "Version {0} did not start, so {1} was restored with its data.",
                  result.version,
                  result.from,
                )
              : t(
                  "The update to {0} could not be installed.",
                  result.version ?? t("the new version"),
                )}
          </strong>{" "}
          {result.message && t(result.message)}
        </AdminNote>
      )}
      {state === "installing" && (
        <AdminNote>
          <strong>{t("Installing the update.")}</strong>{" "}
          {t(
            "StreamerAI will stop for a minute or two. This page will reload when it’s back. If the update won’t start, the server will restore the previous version.",
          )}
          <div
            className="server-updates__progress server-updates__progress--installing"
            role="progressbar"
            aria-label={t("Installing update…")}
          >
            <span />
          </div>
        </AdminNote>
      )}
      {(state === "downloading" || pending === "download") && (
        <div role="status">
          {progress === null ? (
            <div
              className="server-updates__progress server-updates__progress--installing"
              role="progressbar"
              aria-label={t("Update download progress")}
            >
              <span />
            </div>
          ) : (
            <progress
              className="server-updates__progress"
              max={100}
              value={progress}
              aria-label={t("Update download progress")}
            />
          )}
          <small>
            {progress === null
              ? t("Starting download…")
              : megabytes(status.downloadedBytes ?? 0) +
                " of " +
                megabytes(status.downloadBytes!) +
                " (" +
                progress +
                "%)"}
          </small>
        </div>
      )}
      {state === "ready" && status.downloadBytes && (
        <p>
          {t("The update (")}
          {megabytes(status.downloadBytes)}
          {t(
            ") has been downloaded and verified. Installing it restarts the server. Your household, profiles and settings stay the same.",
          )}
        </p>
      )}
      {status.error && state !== "installing" && (
        <p role="alert">{t(status.error)}</p>
      )}
      {confirmPlayback && (
        <AdminNote tone="warning">
          <strong>{t("Someone is watching right now.")}</strong>{" "}
          {t("The update will briefly interrupt playback on every device.")}
          <div className="deployment-actions">
            <button
              className="button button--primary"
              type="button"
              disabled={!!pending}
              onClick={() => install(true)}
            >
              {t("Install anyway")}
            </button>
            <button
              className="button button--ghost"
              type="button"
              onClick={() => setConfirmPlayback(false)}
            >
              {t("Wait")}
            </button>
          </div>
        </AdminNote>
      )}
      <div className="deployment-actions">
        {state === "ready" && !confirmPlayback && (
          <button
            className="button button--primary"
            type="button"
            disabled={!!pending}
            onClick={() => install()}
          >
            <AdminIcon name="download" />
            {pending === "install"
              ? t("Starting installation…")
              : t("Install {0} now", latestVersion)}
          </button>
        )}
        {state === "available" && (
          <button
            className="button button--primary"
            type="button"
            disabled={!!pending}
            onClick={() =>
              void act("download", () => request("/download", "POST"))
            }
          >
            <AdminIcon name="download" />
            {pending === "download"
              ? t("Starting download…")
              : t("Download {0}", latestVersion)}
          </button>
        )}
        {(state === "available" || state === "ready") && (
          <button
            className="button button--ghost"
            type="button"
            disabled={!!pending}
            onClick={() =>
              void act("remind", () => request("/remind-later", "POST")).then(
                (value) =>
                  value &&
                  showToast(t("We'll remind you tomorrow."), "success"),
              )
            }
          >
            <AdminIcon name="clock" />
            {t("Remind me tomorrow")}
          </button>
        )}
        <button
          className="button button--ghost"
          type="button"
          disabled={!!pending || ACTIVE_STATES.has(state)}
          onClick={() => void act("check", () => request("/check", "POST"))}
        >
          {pending === "check" || state === "checking"
            ? t("Checking…")
            : t("Check for updates")}
        </button>
      </div>
      <fieldset className="admin-subsection">
        <legend>{t("Automatic updates")}</legend>
        <label className="admin-toggle">
          <input
            type="checkbox"
            checked={status.settings.autoDownload}
            disabled={!!pending}
            onChange={(event) =>
              saveSetting("autoDownload", event.target.checked)
            }
          />{" "}
          <span>
            <strong>{t("Download updates automatically")}</strong>
            <small>
              {t(
                "The server downloads and checks updates in the background. You choose when to install them unless you enable automatic installation below.",
              )}
            </small>
          </span>
        </label>
        <label className="admin-toggle">
          <input
            type="checkbox"
            checked={status.settings.nightlyInstall}
            disabled={!!pending}
            onChange={(event) =>
              saveSetting("nightlyInstall", event.target.checked)
            }
          />{" "}
          <span>
            <strong>{t("Install updates automatically at night")}</strong>
            <small>
              {t("Between")} {hour(status.nightlyWindow.startHour)} {t("and")}{" "}
              {hour(status.nightlyWindow.endHour)}{" "}
              {t(
                "server time, only when nobody is watching. The server downloads the update if needed and restores the previous version if installation fails.",
              )}
            </small>
          </span>
        </label>
      </fieldset>
      {error && <p role="alert">{t(error)}</p>}
    </section>
  );
}

/**
 * Reminder bar for the household owner. It reappears after "Remind me
 * tomorrow" until the update is installed.
 */
export function ServerUpdateReminder({ onReview }: { onReview?: () => void }) {
  const t = useTranslation();
  const { status, setStatus, unavailable } = useServerUpdates();
  const [hidden, setHidden] = useState(false);
  if (unavailable || hidden || !shouldRemind(status)) return null;
  const ready = status!.state === "ready";
  return (
    <div className="server-update-reminder" role="status">
      <AdminIcon name="download" />
      <p>
        <strong>
          StreamerAI {status!.latestVersion} {t("is available.")}
        </strong>{" "}
        {ready
          ? t("It is downloaded and ready to install.")
          : t("Review the update when it suits you.")}
      </p>
      <div>
        {onReview ? (
          <button
            className="button button--primary"
            type="button"
            onClick={onReview}
          >
            {t("Review update")}
          </button>
        ) : (
          <a className="button button--primary" href="/admin?tab=updates">
            {t("Review update")}
          </a>
        )}
        <button
          className="button button--ghost"
          type="button"
          onClick={() => {
            setHidden(true);
            void request("/remind-later", "POST")
              .then(setStatus)
              .catch(() => undefined);
          }}
        >
          {t("Remind me tomorrow")}
        </button>
      </div>
    </div>
  );
}
