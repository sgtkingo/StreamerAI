import { useTranslation } from "../i18n";
import { useEffect, useState } from "react";
import type { ViewerProfile } from "@streamer-ai/contracts";
import type { AccountOverview, StreamerApi } from "../api/client";
import { safeErrorMessage } from "../api/client";
import { AccountLogin } from "./AccountLogin";
import { AccountId } from "./AccountId";
import { useToasts } from "./ToastProvider";
import { AdminIcon, AdminNote, AdminStatus } from "./AdminUI";
import { AdminHelp as InfoTip } from "./AdminUI";

export function AccountSettings({
  api,
  section = "all",
}: {
  api: StreamerApi;
  profile?: ViewerProfile;
  section?: "account" | "cloud" | "all";
}) {
  const t = useTranslation();
  const [overview, setOverview] = useState<AccountOverview | null>(null);
  const [error, setError] = useState("");
  const { showToast } = useToasts();
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);
  const [linking, setLinking] = useState(false);
  useEffect(() => {
    if (!api.getAccount) return;
    let active = true;
    const refresh = () =>
      void api.getAccount!()
        .then((result) => {
          if (active) {
            setOverview(result);
            setError("");
          }
        })
        .catch((reason: unknown) => {
          if (active) setError(safeErrorMessage(reason));
        });
    refresh();
    const timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("streamer:household-changed", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("streamer:household-changed", refresh);
    };
  }, [api, retry]);
  const run = async (operation: () => Promise<void>) => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await operation();
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      {section !== "cloud" && (
        <section className="profile-page__section">
          <p className="eyebrow">{t("Household identity")}</p>
          <h2>{overview?.account.name || t("Your StreamerAI account")}</h2>
          {overview ? (
            <>
              <div className="admin-identity">
                <AdminStatus tone="success">
                  {t("Stored on this server")}
                </AdminStatus>
                {overview.account.email && (
                  <span>{overview.account.email}</span>
                )}
              </div>
              <AccountId
                label="Household ID"
                value={overview.householdId ?? null}
              />
              <AccountId
                value={
                  overview.account.cloudLinked
                    ? (overview.account.cloudAccountId ?? null)
                    : overview.account.id
                }
              />
              <div className="admin-facts">
                <div>
                  <AdminIcon name="services" />
                  <div>
                    <strong>{t("Shared services")}</strong>
                    <p>
                      {t(
                        "Everyone in this household can use these connections.",
                      )}
                    </p>
                  </div>
                </div>
                <div>
                  <AdminIcon name="profiles" />
                  <div>
                    <strong>{t("Personal viewing spaces")}</strong>
                    <p>
                      {t(
                        "Each profile keeps its own history, preferences and place in a video.",
                      )}
                    </p>
                  </div>
                </div>
              </div>
            </>
          ) : (
            !error && <p role="status">{t("Loading account…")}</p>
          )}
          {error && (
            <p className="account-inline-error" role="alert">
              {error}{" "}
              <button
                className="text-button"
                type="button"
                onClick={() => setRetry((value) => value + 1)}
              >
                {t("Try again")}
              </button>
            </p>
          )}
        </section>
      )}
      {section === "cloud" && !overview && (
        <section className="profile-page__section">
          {error ? (
            <p role="alert">
              {error}{" "}
              <button
                className="text-button"
                type="button"
                onClick={() => setRetry((value) => value + 1)}
              >
                {t("Try again")}
              </button>
            </p>
          ) : (
            <p role="status">{t("Loading cloud settings…")}</p>
          )}
        </section>
      )}
      {section !== "account" && overview && (
        <section className="profile-page__section">
          <h2>{t("Cloud management")}</h2>
          {section === "cloud" && error && <p role="alert">{error}</p>}
          <section
            className="admin-subsection"
            aria-labelledby="cloud-connection-title"
          >
            <div className="admin-card-heading">
              <h3 id="cloud-connection-title">
                <AdminIcon name="cloud" />
                {t("Cloud connection")}{" "}
                <InfoTip
                  label={t("What changes when I connect a cloud account?")}
                >
                  {t(
                    "You’ll link this household to your online account. Your household and Master PIN stay the same.",
                  )}
                </InfoTip>
              </h3>
              <AdminStatus
                tone={overview.account.cloudLinked ? "success" : "neutral"}
              >
                {overview.account.cloudLinked
                  ? t("Connected")
                  : overview.cloudConfigured === false
                    ? t("Unavailable")
                    : t("Local only")}
              </AdminStatus>
            </div>
            <p>
              {t(
                "Connect to the cloud to manage your household remotely, sync profiles and back up automatically. Your household, profiles and Master PIN stay on this server.",
              )}
            </p>
            {overview.account.cloudLinked ? (
              <>
                <p className="admin-connection-detail">
                  {t("Cloud services are connected.")}
                  {overview.account.email && (
                    <>
                      {" "}
                      {t("Signed in as")}{" "}
                      <strong>{overview.account.email}</strong>.
                    </>
                  )}
                </p>
                {api.disconnectCloud && (
                  <div className="deployment-actions">
                    <button
                      className="button button--secondary"
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        void run(async () => {
                          await api.disconnectCloud!();
                          setOverview(await api.getAccount!());
                          showToast(
                            t(
                              "Cloud disconnected. Your household and profiles are still available on this server.",
                            ),
                            "success",
                          );
                          window.dispatchEvent(
                            new Event("streamer:household-changed"),
                          );
                        })
                      }
                    >
                      {t("Disconnect cloud")}
                    </button>
                    <span className="settings-note">
                      {t(
                        "You can still use this household and the devices you’ve paired.",
                      )}
                    </span>
                  </div>
                )}
              </>
            ) : !linking &&
              overview.cloudConfigured !== false &&
              api.startDeviceAuthorization ? (
              <div className="deployment-actions">
                <button
                  className="button button--primary"
                  type="button"
                  onClick={() => setLinking(true)}
                >
                  <AdminIcon name="cloud" />
                  {t("Connect cloud")}
                </button>
              </div>
            ) : null}
            {linking && (
              <AccountLogin
                api={api}
                compact
                adoptLocalAccount
                onCancel={() => setLinking(false)}
                onAuthenticated={() => {
                  setLinking(false);
                  window.dispatchEvent(new Event("streamer:household-changed"));
                }}
              />
            )}
            {overview.cloudConfigured === false &&
              !overview.account.cloudLinked && (
                <AdminNote>
                  {t(
                    "Cloud services aren’t set up on this server. You can still use your household locally.",
                  )}
                </AdminNote>
              )}
          </section>
          {overview.account.cloudLinked && overview.sync?.configured && (
            <section
              className="admin-subsection"
              aria-labelledby="cloud-sync-title"
            >
              <div className="admin-card-heading">
                <h3 id="cloud-sync-title">
                  <AdminIcon name="backups" />
                  {t("Profile synchronization")}{" "}
                  <InfoTip label={t("Synchronization and backups")}>
                    {t(
                      "Sync keeps your profiles and viewing progress up to date. To manage encrypted copies of your household, go to Backups.",
                    )}
                  </InfoTip>
                </h3>
                <AdminStatus
                  tone={
                    overview.sync.error || overview.sync.status === "error"
                      ? "danger"
                      : overview.sync.status === "idle" &&
                          overview.sync.lastSyncedAt
                        ? "success"
                        : "warning"
                  }
                >
                  {overview.sync.error || overview.sync.status === "error"
                    ? t("Needs attention")
                    : overview.sync.status === "idle"
                      ? overview.sync.lastSyncedAt
                        ? t("Up to date")
                        : t("Ready to sync")
                      : overview.sync.status === "syncing"
                        ? t("Syncing")
                        : overview.sync.status === "pending"
                          ? t("Changes queued")
                          : t("Paused")}
                </AdminStatus>
              </div>
              <p>
                {t(
                  "This server syncs profiles, your library and viewing progress with your cloud account.",
                )}
              </p>
              <p className="settings-note">
                {overview.sync.lastSyncedAt
                  ? t(
                      "Last synchronized {0}.",
                      new Date(overview.sync.lastSyncedAt).toLocaleString(
                        t.locale,
                      ),
                    )
                  : t("Waiting for the first sync to finish.")}
              </p>
              {overview.sync.error && (
                <AdminNote tone="warning">
                  {t(
                    "Sync hasn’t finished. Your viewing data is still on this server.",
                  )}
                </AdminNote>
              )}
            </section>
          )}
          {overview.manageUrl && (
            <section
              className="admin-subsection"
              aria-labelledby="cloud-portal-title"
            >
              <h3 id="cloud-portal-title">
                <AdminIcon name="household" />
                {t("Manage your households")}{" "}
                <InfoTip label={t("When should I use the account portal?")}>
                  {t(
                    "Use the portal to manage ownership, sign-in options and transfers. Stay here to manage profiles, devices and services on this server.",
                  )}
                </InfoTip>
              </h3>
              <p>
                {t(
                  "In the portal you can transfer profiles, manage household ownership and review merge requests. The owner receiving a profile must approve the transfer. Your local service sign-in details stay on this server.",
                )}
              </p>
              <div className="deployment-actions">
                <a
                  className="button button--secondary"
                  href={overview.manageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("Open account portal")} <AdminIcon name="arrow" />
                </a>
                <span className="settings-note">{t("Opens in a new tab")}</span>
              </div>
            </section>
          )}
        </section>
      )}
    </>
  );
}
