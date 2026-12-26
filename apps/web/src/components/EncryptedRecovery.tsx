import { translate, useTranslation } from "../i18n";
import { useEffect, useState } from "react";
import { getInstallationStatus } from "./InstallationAccess";
import { useToasts } from "./ToastProvider";
import { DigitSlotsInput } from "./DigitSlotsInput";
import { AdminHelp as InfoTip } from "./AdminUI";
import { MasterPinDialog } from "./MasterPinDialog";
import { AdminIcon, AdminNote, AdminStatus } from "./AdminUI";
import { UpdateSaveError, useUpdateSave, useUpdatePending } from "./updateSave";
import { trackUpdateWrite } from "../update-writes";

const base = "/api/v1/account/encrypted-household";
function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const operation = performCall<T>(path, method, body);
  return method === "GET" ? operation : trackUpdateWrite(operation);
}
async function performCall<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(base + path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers:
      body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as {
      error?: { code?: string };
    } | null;
    const code = data?.error?.code;
    throw new Error(
      code === "MASTER_PIN_REQUIRED"
        ? translate("Complete household setup before creating a backup.")
        : code === "HOUSEHOLD_AUTHENTICATION_FAILED" ||
            code === "INVALID_MASTER_PIN"
          ? translate(
              "We couldn’t open this backup. Enter the 8-digit Master PIN you used when you made it.",
            )
          : code === "HOUSEHOLD_RESTORE_REQUIRES_EMPTY_ACCOUNT"
            ? translate(
                "You can only restore a backup to a new household with no profiles.",
              )
            : translate(
                "Check that you chose the right file and that you’re connected to the server, then try again.",
              ),
    );
  }
  return response.json() as Promise<T>;
}
function download(filename: string, content: string) {
  const url = URL.createObjectURL(
    new Blob([content], { type: "application/octet-stream" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
interface Status {
  cloudConfigured: boolean;
  cloudBackup?: {
    status: "pending" | "saving" | "current" | "error";
    lastSavedAt: string | null;
    error: string | null;
  };
}
interface Preview {
  profiles: { name: string; pinEnabled?: boolean }[];
  credentials: string[];
  limitations: string[];
}

function BackupActionIcon({ restore = false }: { restore?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 16v4h16v-4" />
      {restore ? (
        <path d="M12 16V4m-5 5 5-5 5 5" />
      ) : (
        <path d="M12 4v12m-5-5 5 5 5-5" />
      )}
    </svg>
  );
}

export function EncryptedRecovery({
  restoreOnly = false,
  autoLoadCloud = false,
  clientMasterPinDialog = false,
  intro = true,
  onRestored,
}: {
  restoreOnly?: boolean;
  /** restoreOnly: false when the surrounding screen already explains the import. */
  intro?: boolean;
  autoLoadCloud?: boolean;
  clientMasterPinDialog?: boolean;
  onRestored?: () => void | Promise<void>;
}) {
  const t = useTranslation();
  const [status, setStatus] = useState<Status | null>(null);
  const [pin, setPin] = useState("");
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [envelope, setEnvelope] = useState<unknown>(null);
  const [cloudRevision, setCloudRevision] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [restoreOpen, setRestoreOpen] = useState(restoreOnly);
  const { showToast } = useToasts();
  useUpdatePending(busy);
  useUpdateSave(restoreOpen && Boolean(pin || envelope), async () => {
    throw new UpdateSaveError(
      t(
        "Finish restoring your backup or close the form before updating. We won’t import the backup automatically.",
      ),
    );
  });
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const installation = await getInstallationStatus();
        if (
          installation.enabled &&
          installation.role !== "owner" &&
          !installation.setupAuthorized
        )
          return;
        const result = await call<Status>("");
        if (active) setStatus(result);
        if (autoLoadCloud) {
          const copy = await call<{
            revision: number;
            envelope: unknown | null;
          }>("/cloud");
          if (!copy.envelope)
            throw new Error(t("There is no cloud backup to restore."));
          if (active) {
            setEnvelope(copy.envelope);
            setCloudRevision(copy.revision);
          }
        }
      } catch {
        if (active && restoreOnly)
          setError(
            t(
              "We can’t restore backups right now. Check your connection to the home server.",
            ),
          );
      }
    };
    void refresh();
    const timer = restoreOnly
      ? null
      : setInterval(() => void refresh(), 30_000);
    return () => {
      active = false;
      if (timer) clearInterval(timer);
    };
  }, [t, restoreOnly, autoLoadCloud]);
  if (!status)
    return restoreOnly ? (
      <p role={error ? "alert" : "status"}>
        {error || t("Loading backup recovery…")}
      </p>
    ) : null;
  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : t("Recovery unavailable."),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className={
        restoreOnly ? "profile-page__section" : "account-security__subsection"
      }
      id="account-encrypted-recovery"
    >
      {!restoreOnly && (
        <>
          <div className="admin-card-heading">
            <h2>
              {t("Household backups")}{" "}
              <InfoTip label={t("What’s in a household backup?")}>
                {t(
                  "The encrypted file includes profiles, viewing data and sign-in details for services that support transfers. To restore it, you’ll need an empty household and the original Master PIN.",
                )}
              </InfoTip>
            </h2>
            <AdminStatus>
              <AdminIcon name="lock" />
              {t("Encrypted")}
            </AdminStatus>
          </div>
          <p>
            {t(
              "Save an encrypted copy of your profiles and viewing history. Keep the Master PIN you use today. You’ll need it to restore this copy on a new server.",
            )}
          </p>
          <div className="deployment-card household-backup-cloud admin-subsection">
            <div className="admin-card-heading">
              <h3>
                <AdminIcon name="cloud" />
                {t("Automatic cloud backup")}
              </h3>
              <AdminStatus
                tone={
                  !status.cloudConfigured
                    ? "neutral"
                    : status.cloudBackup?.status === "current"
                      ? "success"
                      : status.cloudBackup?.status === "error"
                        ? "danger"
                        : "warning"
                }
              >
                {!status.cloudConfigured
                  ? t("Not connected")
                  : status.cloudBackup?.status === "current"
                    ? t("Current")
                    : status.cloudBackup?.status === "saving"
                      ? t("Saving")
                      : status.cloudBackup?.status === "error"
                        ? t("Needs attention")
                        : t("Waiting")}
              </AdminStatus>
            </div>
            <p
              role="status"
              className={
                status.cloudBackup?.status === "current"
                  ? "cloud-backup-current"
                  : undefined
              }
            >
              {!status.cloudConfigured ? (
                t(
                  "Connect an online account to enable automatic cloud backups.",
                )
              ) : status.cloudBackup?.status === "current" ? (
                <>
                  <AdminIcon name="success" />{" "}
                  {t("Your encrypted backup is up to date. Last saved")}{" "}
                  {new Date(status.cloudBackup.lastSavedAt!).toLocaleString(
                    t.locale,
                  )}
                  .
                </>
              ) : status.cloudBackup?.status === "saving" ? (
                t("Saving your encrypted backup to the cloud…")
              ) : status.cloudBackup?.status === "error" ? (
                t("Cloud backup needs attention: {0}", status.cloudBackup.error)
              ) : (
                t("Your next automatic backup will be saved to the cloud.")
              )}
            </p>
          </div>
          <div className="household-backup-actions">
            <button
              className="household-backup-action"
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const data = await call<unknown>("/export", "POST", {});
                  download("streamerai-household.json", JSON.stringify(data));
                  showToast(t("Encrypted file ready to download."), "success");
                  setNotice(t("This file is protected with your Master PIN."));
                })
              }
            >
              <BackupActionIcon />
              <span>{t("Create")}</span>
              <small aria-hidden="true">{t("Download encrypted backup")}</small>
            </button>
            <button
              className="household-backup-action"
              type="button"
              disabled={busy}
              aria-expanded={restoreOpen}
              aria-controls="account-household-restore"
              onClick={() => setRestoreOpen((open) => !open)}
            >
              <BackupActionIcon restore />
              <span>{t("Restore")}</span>
              <small aria-hidden="true">
                {t("Review a file or cloud backup")}
              </small>
            </button>
          </div>
        </>
      )}
      {restoreOpen && (
        <div
          id="account-household-restore"
          className="household-backup-restore"
        >
          {restoreOnly ? (
            intro && (
              <p>
                {t("Enter the Master PIN you used when you made this backup.")}{" "}
                <InfoTip label={t("What is a Master PIN?")}>
                  {t(
                    "Your 8-digit code unlocks any profile and protects local backups.",
                  )}
                </InfoTip>
              </p>
            )
          ) : (
            <h3>{t("Restore to an empty household")}</h3>
          )}
          {!restoreOnly && (
            <AdminNote tone="warning">
              {t("Restore is available for an")}{" "}
              <strong>{t("empty household")}</strong>
              {t(
                ". Review the backup contents before confirming. Use the Master PIN that protected that backup.",
              )}{" "}
            </AdminNote>
          )}
          {status.cloudConfigured && !autoLoadCloud && (
            <button
              className="button button--secondary"
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const copy = await call<{
                    revision: number;
                    envelope: unknown | null;
                  }>("/cloud");
                  if (!copy.envelope)
                    throw new Error(
                      t("There is no cloud backup to restore yet."),
                    );
                  setEnvelope(copy.envelope);
                  setCloudRevision(copy.revision);
                  setPreview(null);
                  setPin("");
                  setNotice(
                    t(
                      "Cloud backup ready. Enter the original Master PIN to see what’s inside.",
                    ),
                  );
                })
              }
            >
              {t("Restore from cloud backup")}
            </button>
          )}
          {!autoLoadCloud && (
            <label className="field">
              <span>{t("Encrypted household file")}</span>
              <input
                type="file"
                accept=".json,application/json"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  setPreview(null);
                  setEnvelope(null);
                  setCloudRevision(null);
                  setPin("");
                  setError("");
                  if (!file) return;
                  if (file.size > 16 * 1024 * 1024) {
                    setError(t("The household file is too large."));
                    return;
                  }
                  void file
                    .text()
                    .then((text) => setEnvelope(JSON.parse(text) as unknown))
                    .catch(() =>
                      setError(
                        t(
                          "We couldn’t read this file. Choose a StreamerAI household backup.",
                        ),
                      ),
                    );
                }}
              />
            </label>
          )}
          {clientMasterPinDialog ? (
            <>
              <button
                className="button button--secondary"
                type="button"
                disabled={busy}
                onClick={() => setPinDialogOpen(true)}
              >
                {pin
                  ? t("Change backup Master PIN")
                  : t("Enter backup Master PIN")}
              </button>
              {pin && <p role="status">{t("Backup Master PIN entered.")}</p>}
              {pinDialogOpen && (
                <MasterPinDialog
                  title={t("Enter the backup Master PIN")}
                  description={t(
                    "Enter the Master PIN you used when you made this backup.",
                  )}
                  onSubmit={(value) => {
                    setPin(value);
                    setPreview(null);
                    setPinDialogOpen(false);
                  }}
                  onCancel={() => setPinDialogOpen(false)}
                />
              )}
            </>
          ) : (
            <DigitSlotsInput
              label={t("Master PIN for this backup")}
              value={pin}
              onChange={(value) => {
                setPin(value);
                setPreview(null);
              }}
            />
          )}
          <button
            className="button button--secondary"
            type="button"
            disabled={busy || !envelope || !/^\d{8}$/.test(pin)}
            onClick={() =>
              void run(async () =>
                setPreview(
                  await call<Preview>("/preview", "POST", {
                    envelope,
                    recoveryKey: pin,
                  }),
                ),
              )
            }
          >
            {t("Review contents")}
          </button>
          {preview && (
            <div className="deployment-card">
              <h3>{t("Review recovery")}</h3>
              <p>
                {t("Profiles:")}{" "}
                {preview.profiles.map((profile) => profile.name).join(", ")}
              </p>
              <p>
                {preview.credentials.length}{" "}
                {t("portable service credentials.")}
              </p>
              <ul>
                {preview.limitations.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p>
                {t(
                  "Existing household data will not be merged or overwritten.",
                )}
              </p>
              <button
                className="button button--secondary"
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await call("/restore", "POST", {
                      envelope,
                      recoveryKey: pin,
                      ...(cloudRevision === null ? {} : { cloudRevision }),
                      confirm: "restore-into-empty-household",
                    });
                    setPin("");
                    setEnvelope(null);
                    setCloudRevision(null);
                    setPreview(null);
                    setNotice(
                      t(
                        "Household restored. Reload the app to choose a profile.",
                      ),
                    );
                    await onRestored?.();
                  })
                }
              >
                {t("Restore to this empty household")}
              </button>
            </div>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
