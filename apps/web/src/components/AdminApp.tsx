import { useTranslation, LanguagePicker, LanguageProvider } from "../i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ViewerProfile } from "@streamer-ai/contracts";
import {
  apiClient,
  safeErrorMessage,
  type AgentSelection,
  type AuthStatus,
  type StreamerApi,
} from "../api/client";
import { Brand } from "./Brand";
import { AccountLogin } from "./AccountLogin";
import { AccountSettings } from "./AccountSettings";
import { AccountSecurity } from "./AccountSecurity";
import { EncryptedRecovery } from "./EncryptedRecovery";
import { MasterPinSetup } from "./MasterPinSetup";
import { AdminOnboarding } from "./onboarding/AdminOnboarding";
import { DigitSlotsInput } from "./DigitSlotsInput";
import {
  InstallationAccess,
  InstallationDevices,
  getInstallationStatus,
  beginHouseholdSetup,
  type InstallationStatus,
} from "./InstallationAccess";
import { ServiceManager } from "./ServiceManager";
import { clearPluginLink, readPluginLink } from "./pluginCatalog";
import { AgentBackendSettings } from "./AgentBackendSettings";
import { SubtitleTranslationPanel } from "./SubtitleTranslationPanel";
import { SpeechSetup } from "./SpeechSetup";
import { ConnectionSettings } from "./ConnectionSettings";
import { SupportPanel } from "./SupportPanel";
import { ReportsAdmin } from "./ReportsAdmin";
import { useToasts } from "./ToastProvider";
import { HouseholdMerges } from "./HouseholdMerges";
import { AdminHelp as InfoTip } from "./AdminUI";
import { SupportFaq } from "./SupportFaq";
import { ServerNetwork } from "./ServerNetwork";
import { ServerUpdateReminder, ServerUpdatesPanel } from "./ServerUpdates";
import { AdminIcon, AdminNote, AdminStatus } from "./AdminUI";
import { useUpdatePending, useUpdateSave, UpdateSaveError } from "./updateSave";

import { StorageSettings } from "./StorageSettings";

type AdminSection =
  | "household"
  | "cloud"
  | "profiles"
  | "devices"
  | "connection"
  | "services"
  | "agent"
  | "storage"
  | "backups"
  | "network"
  | "updates"
  | "security"
  | "reports"
  | "support";

const sectionCopy: Record<AdminSection, string> = {
  household:
    "Manage the profiles, settings and services your household shares.",
  cloud: "Connect your cloud account and check when your profiles last synced.",
  profiles:
    "Add profiles, reset PINs or delete a profile and its viewing history.",
  devices: "Approve new connections and manage who can use this home server.",
  connection: "Connect a new device or change how devices find this server.",
  storage:
    "Choose where to save downloads for everyone. To scan folders you already have, go to Services.",
  services: "Manage shared services and browse the Marketplace.",
  agent: "Choose an agent and set up search and voice input for everyone.",
  backups:
    "Choose how often to back up your household and where to keep the encrypted copies.",
  network: "Check local ports and change them on the server computer.",
  updates:
    "The server checks each update’s signature before installing it. If the update fails, the server restores the previous version.",
  security:
    "Manage the Master PIN that unlocks administration, profiles and backups.",
  support: "Find answers, check what went wrong or report a problem.",
  reports:
    "Review reports from this server and choose which ones to publish on GitHub.",
};
const navGroups: { label: string; items: AdminSection[] }[] = [
  {
    label: "Your household",
    items: ["household", "cloud", "profiles"],
  },
  { label: "Device access", items: ["connection", "devices"] },
  {
    label: "Configuration",
    items: [
      "services",
      "agent",
      "storage",
      "backups",
      "network",
      "updates",
      "security",
    ],
  },
  { label: "Help", items: ["support", "reports"] },
];

function sectionLabel(item: AdminSection) {
  return item === "storage"
    ? "Storage & Downloads"
    : item === "reports"
      ? "Reports and bugs"
      : item[0]!.toUpperCase() + item.slice(1);
}

export function AdminApp({ api = apiClient }: { api?: StreamerApi }) {
  return (
    <LanguageProvider bindDocument>
      <AdminScreen api={api} />
    </LanguageProvider>
  );
}

function AdminScreen({ api }: { api: StreamerApi }) {
  const t = useTranslation();
  const setupSession = useRef<Promise<unknown> | null>(null);
  const [installation, setInstallation] = useState<InstallationStatus | null>(
    null,
  );
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [profiles, setProfiles] = useState<ViewerProfile[]>([]);
  const [globalAgent, setGlobalAgent] = useState<AgentSelection | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const { showToast } = useToasts();
  const [pairingCode, setPairingCode] = useState(
    () => new URLSearchParams(window.location.search).get("code") ?? "",
  );
  const [section, setSection] = useState<AdminSection>(
    window.location.pathname.startsWith("/admin/pair")
      ? "devices"
      : Object.hasOwn(
            sectionCopy,
            new URLSearchParams(window.location.search).get("tab") ?? "",
          )
        ? (new URLSearchParams(window.location.search).get(
            "tab",
          ) as AdminSection)
        : window.location.hash === "#support"
          ? "support"
          : "household",
  );
  const selectSection = (next: AdminSection) => {
    setSection(next);
    const url = new URL(window.location.href);
    if (next !== "services") clearPluginLink(url);
    if (/^\/admin\/pair\/?$/.test(url.pathname)) {
      url.pathname = "/admin";
      url.searchParams.delete("code");
      setPairingCode("");
    }
    url.searchParams.set("tab", next);
    url.hash = "";
    window.history.replaceState({}, "", url);
  };
  const clearPairingLink = useCallback((code: string) => {
    const url = new URL(window.location.href);
    if (
      !/^\/admin\/pair\/?$/.test(url.pathname) ||
      url.searchParams.get("code") !== code
    )
      return;
    url.pathname = "/admin";
    url.searchParams.delete("code");
    url.searchParams.set("tab", "devices");
    window.history.replaceState(window.history.state, "", url);
    setPairingCode("");
  }, []);
  const reload = () => setRevision((value) => value + 1);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void (async () => {
      let status = await (api.getInstallationStatus?.() ??
        getInstallationStatus());
      if (
        status.enabled &&
        status.setupAvailable &&
        !status.setupAuthorized &&
        status.role !== "owner"
      ) {
        setupSession.current ??= (
          api.beginHouseholdSetup?.() ?? beginHouseholdSetup()
        ).finally(() => {
          setupSession.current = null;
        });
        await setupSession.current;
        status = await (api.getInstallationStatus?.() ??
          getInstallationStatus());
      }
      if (!active) return;
      setInstallation(status);
      if (status.enabled && status.role !== "owner" && !status.setupAuthorized)
        return;
      const account = await api.getAuthStatus?.();
      if (!active || !account) return;
      setAuth(account);
      if (
        account.authenticated &&
        account.householdReady !== false &&
        !account.householdRestoreRequired
      ) {
        const result = await api.getProfiles();
        if (active) setProfiles(result.items);
      }
    })()
      .catch((reason) => {
        if (active) setError(safeErrorMessage(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    window.addEventListener("streamer:household-changed", reload);
    window.addEventListener("streamer:auth-required", reload);
    return () => {
      active = false;
      window.removeEventListener("streamer:household-changed", reload);
      window.removeEventListener("streamer:auth-required", reload);
    };
  }, [api, revision]);

  if (loading)
    return (
      <main className="startup-status">
        <Brand />
        <p role="status">{t("Opening household administration…")}</p>
      </main>
    );
  if (error)
    return (
      <main className="installation-screen admin-state">
        <LanguagePicker />
        <h1>{t("Your household, fully under your control")}</h1>
        <p role="alert">{error}</p>
        <button className="button button--primary" onClick={reload}>
          {t("Try again")}
        </button>
      </main>
    );
  if (!installation) return null;
  const recovering = window.location.pathname.startsWith("/admin/recover");
  if (recovering && installation.cloudLinked === false)
    return (
      <main className="installation-screen admin-state">
        <LanguagePicker />
        <h1>{t("Master PIN recovery")}</h1>
        <p>
          {t(
            "This household isn’t connected to a cloud account. You’ll need the current Master PIN to change it.",
          )}
        </p>
        <a href="/admin">{t("Back to administration")}</a>
      </main>
    );
  if (recovering && installation.cloudRecoveryAuthorized)
    return (
      <main className="installation-screen admin-state">
        <LanguagePicker />
        <MasterPinSetup
          title={t("Reset your household Master PIN")}
          description={t(
            "We’ve confirmed you own this household. Choose a new Master PIN for this server. You’ll still need the original PIN to open older backups.",
          )}
          onSave={async (pin) => {
            await api.resetMasterPin!(pin, pin);
            window.location.assign("/admin");
          }}
        />
      </main>
    );
  if (recovering && installation.claimed)
    return (
      <main className="admin-recovery">
        <AccountLogin
          api={api}
          compact
          adminLogin
          onAuthenticated={reload}
          onCancel={() => window.location.assign("/admin")}
        />
      </main>
    );
  if (
    installation.enabled &&
    installation.role !== "owner" &&
    !installation.setupAuthorized
  )
    return (
      <InstallationAccess
        api={api}
        status={installation}
        administration
        onConnected={reload}
      />
    );
  if (!auth)
    return (
      <main className="installation-screen admin-state">
        <LanguagePicker />
        <p>{t("Household status is unavailable.")}</p>
        <button onClick={reload}>{t("Try again")}</button>
      </main>
    );
  if (auth.householdSelectionRequired)
    return <CloudHouseholdSelection api={api} onSelected={reload} />;
  const isNew =
    auth.householdReady === false &&
    !auth.householdSetupStarted &&
    !auth.householdRestoreRequired &&
    !auth.householdPinRequired;
  if (!auth.authenticated || isNew)
    return (
      <AccountLogin
        api={api}
        allowLocal
        allowCloud={auth.cloudConfigured}
        onAuthenticated={reload}
        onRestoreBackup={() => {
          setImporting(true);
          reload();
        }}
      />
    );
  if (importing || auth.householdRestoreRequired)
    return (
      <main className="account-login">
        <LanguagePicker />
        <Brand />
        <section
          className="account-login__card household-import"
          aria-labelledby="household-import-title"
        >
          <p className="eyebrow">{t("Your cinema, together")}</p>
          <h1 id="household-import-title">
            {auth.householdRestoreRequired
              ? t("Restore your cloud household")
              : t("Import your household")}
          </h1>
          <p>
            {auth.householdRestoreRequired
              ? t("Enter the Master PIN that protects your cloud backup.")
              : t(
                  "Choose your encrypted household file and enter the Master PIN that protected it.",
                )}{" "}
            {t("All profiles are restored together.")}
          </p>
          <EncryptedRecovery
            restoreOnly
            intro={false}
            autoLoadCloud={auth.householdRestoreRequired}
            onRestored={() => {
              setImporting(false);
              reload();
            }}
          />
          {!auth.householdRestoreRequired && (
            <button
              className="button button--ghost household-import__back"
              type="button"
              onClick={() => setImporting(false)}
            >
              {t("Create a new household instead")}
            </button>
          )}
        </section>
      </main>
    );
  if (auth.masterPinSetupRequired && api.setupMasterPin)
    return (
      <main className="installation-screen">
        <LanguagePicker />
        <MasterPinSetup
          onSave={async (pin) => {
            await api.setupMasterPin!(pin, pin);
            reload();
          }}
        />
      </main>
    );
  if (auth.householdPinRequired && api.verifyMasterPin)
    return (
      <LegacyHouseholdPin
        api={api}
        cloudLinked={auth.account?.cloudLinked === true}
        onVerified={reload}
      />
    );
  const first = profiles[0];
  const householdName =
    installation.householdName ?? auth.account?.name ?? t("Your household");
  if (installation.adminOnboardingPending)
    return (
      <AdminOnboarding
        api={api}
        profileId={first?.id ?? "default"}
        householdName={householdName}
        household={
          <HouseholdName
            api={api}
            name={householdName}
            onSaved={(name) =>
              setInstallation({ ...installation, householdName: name })
            }
          />
        }
        backups={<AdminBackupSchedule api={api} />}
        devices={<InstallationDevices />}
        onComplete={(destination) => {
          if (destination === "player") {
            window.location.assign("/");
            return;
          }
          setInstallation({ ...installation, adminOnboardingPending: false });
          selectSection(
            readPluginLink(window.location.search) ? "services" : "household",
          );
        }}
      />
    );
  return (
    <div className="admin-shell">
      <header className="admin-header">
        <Brand />
        <span className="admin-header__context">
          <span>{t("Household administration")}</span>
          <strong>
            {installation.householdName ??
              auth.account?.name ??
              t("Your household")}
          </strong>
        </span>
        <LanguagePicker />
        <button
          className="admin-header__report"
          type="button"
          onClick={() => {
            selectSection("support");
            requestAnimationFrame(() =>
              document
                .getElementById("settings-support")
                ?.scrollIntoView?.({ behavior: "smooth", block: "start" }),
            );
          }}
        >
          <svg
            aria-hidden="true"
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M8 8V6a4 4 0 0 1 8 0v2M12 8v13M5 11H3m18 0h-2M5 16H3m18 0h-2M6 7 4 5m14 2 2-2" />
            <rect x="5" y="8" width="14" height="13" rx="6" />
          </svg>
          {t("Report a bug")}
        </button>
        <a className="admin-header__player" href="/">
          {t("Open player")} <AdminIcon name="arrow" />
        </a>
      </header>
      <div className="admin-layout">
        <nav className="admin-nav" aria-label={t("Household administration")}>
          <label className="admin-nav__mobile">
            <AdminIcon name={section} />
            <select
              aria-label={t("Administration section")}
              value={section}
              onChange={(event) =>
                selectSection(event.currentTarget.value as AdminSection)
              }
            >
              {navGroups.map((group) => (
                <optgroup key={group.label} label={t(group.label)}>
                  {group.items.map((item) => (
                    <option key={item} value={item}>
                      {t(sectionLabel(item))}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          {navGroups.map((group) => (
            <div className="admin-nav__group" key={group.label}>
              <p>{t(group.label)}</p>
              {group.items.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-current={section === item ? "page" : undefined}
                  onClick={() => selectSection(item)}
                >
                  <AdminIcon name={item} />
                  <span>{t(sectionLabel(item))}</span>
                </button>
              ))}
            </div>
          ))}
          <div className="admin-nav__footer">
            <AdminStatus
              tone={installation.householdReady ? "success" : "warning"}
            >
              {installation.householdReady
                ? t("Household ready")
                : t("Setup pending")}
            </AdminStatus>
            <span>{t("Managed on this server")}</span>
          </div>
        </nav>
        <main className="admin-content" data-admin-section={section}>
          <div className="admin-page-heading">
            {installation.enabled &&
              (section === "connection" || section === "devices") && (
                <button
                  type="button"
                  className="button button--secondary admin-access-link"
                  onClick={() =>
                    selectSection(
                      section === "connection" ? "devices" : "connection",
                    )
                  }
                >
                  <AdminIcon
                    name={section === "connection" ? "devices" : "pair"}
                  />
                  {section === "connection"
                    ? t("Manage devices")
                    : t("Pair a device")}
                </button>
              )}
            <p className="eyebrow">
              {t("Administration")} <span aria-hidden="true">/</span>{" "}
              {t(sectionLabel(section))}
            </p>
            <h1>
              <AdminIcon name={section} /> {t(sectionLabel(section))}
            </h1>
            {sectionCopy[section] && <p>{t(sectionCopy[section])}</p>}
          </div>
          {section !== "updates" && (
            <ServerUpdateReminder onReview={() => selectSection("updates")} />
          )}
          {section === "network" && <ServerNetwork />}
          {section === "updates" && <ServerUpdatesPanel />}
          {section === "storage" && <StorageSettings api={api} />}
          {section === "household" && (
            <>
              <div
                className="admin-overview"
                aria-label={t("Household overview")}
              >
                <div>
                  <AdminIcon name="profiles" />
                  <span>
                    {t("Profiles")}
                    <strong>
                      {profiles.length}
                      <small> / 5</small>
                    </strong>
                  </span>
                </div>
                <div>
                  <AdminIcon name="security" />
                  <span>
                    {t("Master PIN")}
                    <strong>
                      {installation.masterPinEnabled
                        ? t("Enabled")
                        : t("Not configured")}
                    </strong>
                  </span>
                </div>
                <div>
                  <AdminIcon name="cloud" />
                  <span>
                    {t("Cloud management")}
                    <strong>
                      {auth.account?.cloudLinked
                        ? t("Connected")
                        : t("Local only")}
                    </strong>
                  </span>
                </div>
              </div>
              <HouseholdName
                api={api}
                name={
                  installation.householdName ??
                  auth.account?.name ??
                  "Household"
                }
                onSaved={reload}
              />
              <AccountSettings api={api} section="account" />
              <HouseholdMerges api={api} onCompleted={reload} />
              {api.setAdminOnboarding && (
                <section className="profile-page__section">
                  <h2>{t("Household setup")}</h2>
                  <p>
                    {t(
                      "Walk through services, the AI agent, backups and devices again. Nothing changes until you save a step.",
                    )}
                  </p>
                  <div className="deployment-actions">
                    <button
                      className="button button--secondary"
                      type="button"
                      onClick={() =>
                        void api.setAdminOnboarding!("pending").then(
                          () =>
                            setInstallation({
                              ...installation,
                              adminOnboardingPending: true,
                            }),
                          (reason) =>
                            showToast(safeErrorMessage(reason), "error"),
                        )
                      }
                    >
                      {t("Run household setup again")}
                    </button>
                  </div>
                </section>
              )}
              <AdminNote>
                <strong>{t("Your household lives here.")}</strong>{" "}
                {t(
                  "Your profiles, settings and services stay on this server. Devices you’ve already paired can still connect if the cloud is down.",
                )}
              </AdminNote>
            </>
          )}
          {section === "cloud" && <AccountSettings api={api} section="cloud" />}
          {section === "profiles" && (
            <>
              <AdminPinResetRequests api={api} />
              <AdminProfiles api={api} profiles={profiles} onChanged={reload} />
            </>
          )}
          {section === "devices" && (
            <InstallationDevices
              initialCode={/^\d{6}$/.test(pairingCode) ? pairingCode : ""}
              onPairingResolved={clearPairingLink}
            />
          )}
          {section === "connection" && (
            <ConnectionSettings
              api={api}
              pairedAccess={installation.enabled}
              onOpenCloud={() => selectSection("cloud")}
            >
              <InstallationDevices requestsOnly />
            </ConnectionSettings>
          )}
          {section === "services" &&
            (first ? (
              <ServiceManager
                api={api}
                profileId={first.id}
                onCloud={() => selectSection("cloud")}
              />
            ) : (
              <p>{t("Create a profile before connecting services.")}</p>
            ))}
          {section === "agent" && (
            <>
              {first ? (
                <section className="profile-page__section">
                  <h2>{t("AI agent")}</h2>
                  <AgentBackendSettings
                    api={api}
                    profileId={first.id}
                    onSelectionChange={setGlobalAgent}
                    admin
                  />
                </section>
              ) : (
                <p>{t("Create a profile before choosing an agent.")}</p>
              )}
              <SubtitleTranslationPanel
                api={api}
                profileId={first?.id}
                globalAgent={first ? globalAgent : null}
              />
              <SpeechSetup api={api} />
            </>
          )}
          {section === "security" && (
            <AccountSecurity
              api={api}
              masterPinEnabled={installation.masterPinEnabled}
            />
          )}
          {section === "backups" && (
            <>
              <div className="profile-page__section">
                <EncryptedRecovery />
              </div>
              <AdminBackupSchedule api={api} />
            </>
          )}
          {section === "reports" && <ReportsAdmin />}
          {section === "support" && (
            <>
              <SupportFaq />
              <SupportPanel />
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function HouseholdName({
  api,
  name,
  onSaved,
}: {
  api: StreamerApi;
  name: string;
  onSaved: (name: string) => void;
}) {
  const t = useTranslation();
  const [value, setValue] = useState(name);
  const [savedName, setSavedName] = useState(name);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { showToast } = useToasts();
  const save = async (forUpdate = false) => {
    if (!api.renameHousehold || pending || !value.trim())
      throw new UpdateSaveError(
        t("Name your household before starting the update."),
      );
    setPending(true);
    setError("");
    try {
      await api.renameHousehold(value.trim());
      setSavedName(value.trim());
      showToast(t("Household renamed."), "success");
      if (!forUpdate) onSaved(value.trim());
    } catch (reason) {
      setError(safeErrorMessage(reason));
      throw reason;
    } finally {
      setPending(false);
    }
  };
  useUpdatePending(pending);
  useUpdateSave(value.trim() !== savedName, () => save(true));
  if (!api.renameHousehold) return null;
  return (
    <section className="profile-page__section">
      <h2>{t("Household name")}</h2>
      <p>
        {t("Pick a name you’ll recognise if you use more than one server.")}
      </p>
      <form
        className="form-stack"
        data-update-autosave
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || !value.trim()) return;
          void save().catch(() => undefined);
        }}
      >
        <label className="field">
          <span>{t("Household name")}</span>
          <input
            value={value}
            maxLength={80}
            required
            disabled={pending}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <div className="deployment-actions">
          <button
            className="button button--primary"
            disabled={pending || !value.trim() || value.trim() === savedName}
          >
            <AdminIcon name="check" />
            {pending ? t("Saving name…") : t("Save household name")}
          </button>
          <span className="settings-note">
            {t(
              "Your household and the connected cloud account can see this name.",
            )}
          </span>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  );
}

function CloudHouseholdSelection({
  api,
  onSelected,
}: {
  api: StreamerApi;
  onSelected: () => void;
}) {
  const t = useTranslation();
  const [data, setData] = useState<Awaited<
    ReturnType<NonNullable<StreamerApi["getCloudHouseholds"]>>
  > | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void api
      .getCloudHouseholds?.()
      .then(setData)
      .catch((reason) => setError(safeErrorMessage(reason)));
  }, [api]);
  const choose = (input: { householdId: string } | { create: true }) => {
    setPending(true);
    setError("");
    void api.selectCloudHousehold!(input)
      .then(onSelected)
      .catch((reason) => setError(safeErrorMessage(reason)))
      .finally(() => setPending(false));
  };
  return (
    <main className="installation-screen admin-state admin-household-selection">
      <LanguagePicker />
      <h1>{t("Choose your household")}</h1>
      <p>{t("Select the household to restore on this server.")}</p>
      {!data && !error && <p role="status">{t("Loading households…")}</p>}
      <div className="admin-household-options">
        {data?.households.map((item) => (
          <button
            className="button button--secondary"
            key={item.id}
            disabled={pending}
            onClick={() => choose({ householdId: item.id })}
          >
            {item.name}
          </button>
        ))}
      </div>
      {data?.canCreate && (
        <button
          className="button button--primary"
          disabled={pending}
          onClick={() => choose({ create: true })}
        >
          {t("Create a new household")}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

function LegacyHouseholdPin({
  api,
  onVerified,
  cloudLinked,
}: {
  api: StreamerApi;
  onVerified: () => void;
  cloudLinked: boolean;
}) {
  const t = useTranslation();
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  return (
    <main className="installation-screen admin-state">
      <LanguagePicker />
      <h1>{t("Finish household setup")}</h1>
      <p>
        {t(
          "Enter this household's current Master PIN once to enable automatic encrypted backups.",
        )}
      </p>
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || !/^\d{8}$/.test(pin)) return;
          setPending(true);
          void api.verifyMasterPin!(pin)
            .then(onVerified)
            .catch((reason) => setError(safeErrorMessage(reason)))
            .finally(() => setPending(false));
        }}
      >
        <DigitSlotsInput
          label={t("Current Master PIN")}
          value={pin}
          onChange={setPin}
          disabled={pending}
        />
        <button
          className="button button--primary"
          disabled={pending || !/^\d{8}$/.test(pin)}
        >
          {t("Continue")}
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
      {cloudLinked && (
        <p>
          <a href="/admin/recover">{t("Forgot PIN?")}</a>{" "}
          <InfoTip label={t("How to recover your Master PIN")}>
            {t(
              "Confirm ownership with your connected cloud account to reset the Master PIN on this server. Existing backup files keep their original PIN.",
            )}
          </InfoTip>
        </p>
      )}
    </main>
  );
}

function AdminProfiles({
  api,
  profiles,
  onChanged,
}: {
  api: StreamerApi;
  profiles: ViewerProfile[];
  onChanged: () => void;
}) {
  const t = useTranslation();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<{
    id: string;
    action: "reset" | "delete";
  } | null>(null);
  const { showToast } = useToasts();
  const run = async (action: () => Promise<unknown>, message: string) => {
    setPending(true);
    setError("");
    try {
      await action();
      setConfirm(null);
      showToast(message, "success");
      onChanged();
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="profile-page__section">
      <div className="admin-card-heading">
        <h2>{t("Household profiles")}</h2>
        <AdminStatus>
          {profiles.length} {t("of 5 profiles")}
        </AdminStatus>
      </div>
      <p>
        {t("Every profile and its viewing data belongs to this household.")}
      </p>
      {profiles.map((profile) => (
        <article className="admin-profile" key={profile.id}>
          <div className="admin-profile__identity">
            <span className="admin-avatar" aria-hidden="true">
              {profile.name.trim().slice(0, 1).toUpperCase()}
            </span>
            <div>
              <strong>{profile.name}</strong>
              <div className="admin-profile__meta">
                <AdminStatus tone={profile.pinEnabled ? "success" : "neutral"}>
                  {profile.pinEnabled
                    ? t("Profile PIN enabled")
                    : t("No profile PIN")}
                </AdminStatus>
                <InfoTip label={t("Profile access for {0}", profile.name)}>
                  {t(
                    "A profile PIN limits who can open this profile. The household Master PIN can always unlock it too.",
                  )}
                </InfoTip>
              </div>
            </div>
          </div>
          <div className="deployment-actions">
            {profile.pinEnabled && api.resetProfilePin && (
              <button
                className="button button--secondary"
                disabled={pending}
                onClick={() => setConfirm({ id: profile.id, action: "reset" })}
              >
                <AdminIcon name="lock" />
                {t("Reset profile PIN")}
              </button>
            )}
            <button
              className="button button--ghost admin-danger-button"
              disabled={pending}
              onClick={() => setConfirm({ id: profile.id, action: "delete" })}
            >
              <AdminIcon name="trash" />
              {t("Delete profile")}
            </button>
          </div>
          {confirm?.id === profile.id && (
            <div
              className="deployment-card admin-confirmation"
              role="alertdialog"
              aria-label={
                confirm.action === "reset"
                  ? t("Reset profile PIN?")
                  : t("Delete profile?")
              }
            >
              <p>
                {confirm.action === "reset"
                  ? t(
                      "Remove the PIN for {0}? Their viewing data will be kept.",
                      profile.name,
                    )
                  : t(
                      "Delete {0} and this profile's viewing data?",
                      profile.name,
                    )}
              </p>
              <div className="deployment-actions">
                <button
                  className={`button button--primary${confirm.action === "delete" ? " admin-danger-button" : ""}`}
                  disabled={pending}
                  onClick={() =>
                    void run(
                      () =>
                        confirm.action === "reset"
                          ? api.resetProfilePin!(profile.id)
                          : api.deleteProfile(profile.id),
                      confirm.action === "reset"
                        ? t("Profile PIN reset.")
                        : t("Profile deleted."),
                    )
                  }
                >
                  {pending ? t("Working…") : t("Confirm")}
                </button>
                <button
                  className="button button--ghost"
                  onClick={() => setConfirm(null)}
                >
                  {t("Cancel")}
                </button>
              </div>
            </div>
          )}
        </article>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function AdminBackupSchedule({ api }: { api: StreamerApi }) {
  const t = useTranslation();
  const [schedule, setSchedule] = useState({
    enabled: true,
    intervalMinutes: 1440,
    cloudEnabled: true,
  });
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState<typeof schedule | null>(null);
  const dirty =
    saved !== null &&
    (saved.enabled !== schedule.enabled ||
      saved.cloudEnabled !== schedule.cloudEnabled ||
      saved.intervalMinutes !== schedule.intervalMinutes);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { showToast } = useToasts();
  const save = async () => {
    if (
      !api.saveBackupSchedule ||
      !ready ||
      pending ||
      schedule.intervalMinutes < 15 ||
      schedule.intervalMinutes > 10080
    )
      throw new UpdateSaveError(
        t(
          "Choose how often to back up your household, from every 15 minutes to once a week.",
        ),
      );
    setPending(true);
    setError("");
    try {
      const value = await api.saveBackupSchedule(schedule);
      setSchedule(value);
      setSaved(value);
      showToast(t("Backup schedule saved."), "success");
    } catch (reason) {
      setError(safeErrorMessage(reason));
      throw reason;
    } finally {
      setPending(false);
    }
  };
  useUpdatePending(pending);
  useUpdateSave(dirty, save);
  useEffect(() => {
    if (!api.getBackupSchedule) return;
    void api
      .getBackupSchedule()
      .then((value) => {
        setSchedule(value);
        setSaved(value);
        setReady(true);
      })
      .catch((reason) => setError(safeErrorMessage(reason)));
  }, [api]);
  if (!api.getBackupSchedule) return null;
  return (
    <section className="profile-page__section">
      <div className="admin-card-heading">
        <h2>
          {t("Automatic backup schedule")}{" "}
          <InfoTip label={t("About automatic backups")}>
            {t(
              "Your Master PIN protects both local and cloud backups. You can download a copy any time between automatic backups.",
            )}
          </InfoTip>
        </h2>
        <AdminStatus
          tone={!ready ? "neutral" : saved?.enabled ? "success" : "warning"}
        >
          {!ready
            ? t("Loading…")
            : saved?.enabled
              ? t("Scheduled")
              : t("Local backups paused")}
        </AdminStatus>
      </div>
      <p>
        {t(
          "This server saves encrypted backups locally. Connect a cloud account to keep a copy online too.",
        )}
      </p>
      <form
        className="form-stack"
        data-update-autosave
        onSubmit={(event) => {
          event.preventDefault();
          if (
            !ready ||
            pending ||
            !dirty ||
            schedule.intervalMinutes < 15 ||
            schedule.intervalMinutes > 10080
          )
            return;
          void save().catch(() => undefined);
        }}
      >
        <fieldset className="admin-subsection">
          <legend>{t("On this server")}</legend>
          <label className="admin-toggle">
            <input
              type="checkbox"
              checked={schedule.enabled}
              disabled={!ready || pending}
              onChange={(event) =>
                setSchedule({ ...schedule, enabled: event.target.checked })
              }
            />{" "}
            <span>
              <strong>{t("Create automatic local backups")}</strong>
              <small>
                {t(
                  "Save a backup on this server as often as you choose below.",
                )}
              </small>
            </span>
          </label>
          <label className="field">
            <span>{t("Backup interval (minutes)")}</span>
            <input
              type="number"
              aria-label={t("Backup interval (minutes)")}
              min={15}
              max={10080}
              value={schedule.intervalMinutes}
              disabled={!ready || pending}
              onChange={(event) =>
                setSchedule({
                  ...schedule,
                  intervalMinutes: Number(event.target.value),
                })
              }
            />
          </label>
          <p className="settings-note">
            {t("Choose between 15 minutes and 7 days (10,080 minutes).")}
          </p>
        </fieldset>
        <fieldset className="admin-subsection">
          <legend>{t("In the cloud")}</legend>
          <label className="admin-toggle">
            <input
              type="checkbox"
              checked={schedule.cloudEnabled}
              disabled={!ready || pending}
              onChange={(event) =>
                setSchedule({ ...schedule, cloudEnabled: event.target.checked })
              }
            />{" "}
            <span>
              <strong>{t("Keep a copy in the cloud")}</strong>
              <small>
                {t(
                  "You’ll need a connected cloud account and internet access.",
                )}
              </small>
            </span>
          </label>
        </fieldset>
        <div className="deployment-actions">
          <button
            className="button button--primary"
            disabled={
              !ready ||
              pending ||
              !dirty ||
              schedule.intervalMinutes < 15 ||
              schedule.intervalMinutes > 10080
            }
          >
            <AdminIcon name="check" />
            {pending ? t("Saving schedule…") : t("Save backup schedule")}
          </button>
          {dirty && (
            <AdminStatus tone="warning">{t("Unsaved changes")}</AdminStatus>
          )}
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function AdminPinResetRequests({ api }: { api: StreamerApi }) {
  const t = useTranslation();
  const [requests, setRequests] = useState<
    Awaited<
      ReturnType<NonNullable<StreamerApi["getProfilePinResetRequests"]>>
    >["requests"]
  >([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!api.getProfilePinResetRequests) return;
    let active = true;
    const refresh = () =>
      void api.getProfilePinResetRequests!()
        .then((value) => {
          if (active) setRequests(value.requests);
        })
        .catch((reason) => {
          if (active) setError(safeErrorMessage(reason));
        });
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api]);
  if (!requests.length && !error) return null;
  const decide = async (id: string, approve: boolean) => {
    setPending(true);
    setError("");
    try {
      await api.decideProfilePinReset!(id, approve);
      setRequests((current) => current.filter((item) => item.id !== id));
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="profile-page__section">
      <div className="admin-card-heading">
        <h2>{t("Profile access requests")}</h2>
        <AdminStatus tone="warning">
          {requests.length} {t("awaiting approval")}
        </AdminStatus>
      </div>
      <p>{t("Approve only requests from someone in your household.")}</p>
      {requests.map((item) => (
        <div className="deployment-card" key={item.id}>
          <strong>{item.profileName}</strong>
          <p>
            {item.purpose === "unlock"
              ? t("Unlock profile")
              : item.purpose === "change"
                ? t("Change or remove profile PIN")
                : t("Reset profile PIN")}{" "}
            {t("· Requested from")} {item.deviceName}
          </p>
          <div className="deployment-actions">
            <button
              className="button button--primary"
              disabled={pending}
              onClick={() => void decide(item.id, true)}
            >
              {t("Approve")}{" "}
              {item.purpose === "unlock"
                ? t("profile access")
                : item.purpose === "change"
                  ? t("PIN change or removal")
                  : t("PIN reset")}
            </button>
            <button
              className="button button--secondary"
              disabled={pending}
              onClick={() => void decide(item.id, false)}
            >
              {t("Deny")}
            </button>
          </div>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
