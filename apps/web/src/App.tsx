import {
  useTranslation,
  LanguagePicker,
  LanguageProvider,
  LanguageScope,
  useLanguage,
} from "./i18n";
import { useCallback, useEffect, useState } from "react";
import type { ViewerProfile } from "@streamer-ai/contracts";
import {
  apiClient,
  ApiConnectionError,
  type AuthStatus,
  type ProfileDraft,
  type StreamerApi,
} from "./api/client";
import { AppShell } from "./components/AppShell";
import { ToastProvider } from "./components/ToastProvider";
import { UpdateNotice } from "./components/UpdateNotice";
import { WebShutdown } from "./components/WebShutdown";
import { ConnectionRecovery } from "./components/ConnectionRecovery";
import { DownloadProvider } from "./components/DownloadManager";
import { ServerUpdateReminder } from "./components/ServerUpdates";
import { Brand } from "./components/Brand";
import {
  clearPairingSession,
  takeServerInvitation,
} from "./components/client-pairing-session";
import { ProfileChooser } from "./components/ProfileChooser";
import { Onboarding } from "./components/onboarding/Onboarding";
import { safeErrorMessage } from "./api/client";
import { ThemeProvider } from "./theme/ThemeProvider";
import { ProfilePinDialog } from "./components/ProfilePin";
import {
  InstallationAccess,
  type InstallationStatus,
} from "./components/InstallationAccess";

export interface AppProps {
  api?: StreamerApi;
  forceOnboarding?: boolean;
}

export function App(props: AppProps) {
  const [restartLabel, setRestartLabel] = useState("");
  const [stopped, setStopped] = useState(false);
  const stop = useCallback(() => setStopped(true), []);
  return (
    <>
      {!stopped && (
        <ToastProvider>
          <UpdateNotice />
          <LanguageProvider>
            <ViewerApp {...props} onExit={setRestartLabel} />
          </LanguageProvider>
        </ToastProvider>
      )}
      {restartLabel && (
        <WebShutdown
          label={restartLabel}
          stopped={stopped}
          onStop={stop}
          onRestart={() => {
            window.history.replaceState({}, "", "/");
            setRestartLabel("");
            setStopped(false);
          }}
        />
      )}
    </>
  );
}

function ViewerApp({
  api = apiClient,
  forceOnboarding = false,
  onExit,
}: AppProps & { onExit: (label: string) => void }) {
  const t = useTranslation();
  const deviceLocale = useLanguage();
  const [setupState, setSetupState] = useState<
    "loading" | "required" | "complete"
  >(forceOnboarding ? "required" : "loading");
  const [playbackEnabled, setPlaybackEnabled] = useState(false);
  const [profiles, setProfiles] = useState<ViewerProfile[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const [activeProfile, setActiveProfile] = useState<ViewerProfile | null>(
    null,
  );
  const [rerunProfile, setRerunProfile] = useState<ViewerProfile | null>(null);
  const [profilesError, setProfilesError] = useState("");
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [installation, setInstallation] = useState<InstallationStatus | null>(
    null,
  );
  const [authError, setAuthError] = useState("");
  const [disconnected, setDisconnected] = useState(false);
  const [authVersion, setAuthVersion] = useState(0);
  const [lockedProfile, setLockedProfile] = useState<ViewerProfile | null>(
    null,
  );

  const updateProfile = useCallback((updated: ViewerProfile) => {
    setActiveProfile((current) =>
      current?.id === updated.id
        ? { ...current, appearance: updated.appearance }
        : current,
    );
    setProfiles((current) =>
      current.map((item) =>
        item.id === updated.id
          ? { ...item, appearance: updated.appearance }
          : item,
      ),
    );
  }, []);

  const updateProfileDetails = useCallback((updated: ViewerProfile) => {
    setActiveProfile((current) =>
      current?.id === updated.id
        ? { ...updated, appearance: current.appearance }
        : current,
    );
    setProfiles((current) =>
      current.map((item) =>
        item.id === updated.id
          ? { ...updated, appearance: item.appearance }
          : item,
      ),
    );
  }, []);

  const loadProfiles = useCallback(async () => {
    setProfilesLoading(true);
    try {
      const response = await api.getProfiles();
      setProfiles(response.items);
      setProfilesError("");
      return response.items;
    } catch (error) {
      setProfilesError(safeErrorMessage(error));
      return null;
    } finally {
      setProfilesLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (forceOnboarding || disconnected) return;
    let active = true;
    const initialize = async () => {
      setAuthError("");
      if (api.getInstallationStatus) {
        try {
          const status = await api.getInstallationStatus();
          if (!active) return;
          setInstallation(status);
          if (status.enabled && !status.paired) return;
          takeServerInvitation();
        } catch {
          if (active)
            setAuthError(
              "The home server cannot be reached. Check its address and try again.",
            );
          return;
        }
      }
      let accountEnabled = false;
      if (api.getAuthStatus) {
        try {
          const status = await api.getAuthStatus();
          if (!active) return;
          setAuth(status);
          accountEnabled = status.enabled;
          if (status.enabled && !status.authenticated) return;
          if (status.householdRestoreRequired) {
            setSetupState("complete");
            return;
          }
        } catch (reason) {
          if (active) setAuthError(safeErrorMessage(reason));
          return;
        }
      }
      const accountProfiles = accountEnabled ? await loadProfiles() : undefined;
      if (!active) return;
      if (
        accountEnabled &&
        (!accountProfiles || accountProfiles.length === 0)
      ) {
        setSetupState("complete");
        return;
      }
      try {
        const status = await api.getSetupStatus();
        if (!active) return;
        setPlaybackEnabled(status.playback);
        setSetupState(
          status.complete
            ? "complete"
            : accountEnabled
              ? "loading"
              : "required",
        );
        if (status.complete || accountEnabled) {
          const items = accountProfiles ?? (await loadProfiles());
          if (active && items?.length === 0)
            setSetupState(accountEnabled ? "complete" : "required");
          if (active && accountEnabled && !items) setSetupState("complete");
          if (active && !status.complete && items?.length) {
            const initialProfile = items[0]!;
            if (initialProfile.pinEnabled) setSetupState("complete");
            else {
              setRerunProfile(initialProfile);
              setSetupState("required");
            }
          }
        }
      } catch (reason) {
        if (!active) return;
        if (reason instanceof ApiConnectionError)
          setAuthError(safeErrorMessage(reason));
        else setSetupState("required");
      }
    };
    void initialize();
    return () => {
      active = false;
    };
  }, [api, forceOnboarding, loadProfiles, authVersion, disconnected]);

  const resetSession = useCallback(() => {
    setActiveProfile(null);
    setRerunProfile(null);
    setLockedProfile(null);
    setProfiles([]);
    setProfilesError("");
    setAuth(null);
    setInstallation(null);
    setSetupState("loading");
    setAuthVersion((value) => value + 1);
  }, []);

  const disconnectServer = api.disconnectServer;
  const disconnect =
    disconnectServer &&
    (async () => {
      await disconnectServer(installation?.clientId);
      clearPairingSession();
      // Trusted local servers grant access automatically on the next request.
      setDisconnected(!installation?.enabled);
      resetSession();
    });

  useEffect(() => {
    const expire = resetSession;
    window.addEventListener("streamer:auth-required", expire);
    const refreshHousehold = () => setAuthVersion((value) => value + 1);
    window.addEventListener("streamer:household-changed", refreshHousehold);
    return () => {
      window.removeEventListener("streamer:auth-required", expire);
      window.removeEventListener(
        "streamer:household-changed",
        refreshHousehold,
      );
    };
  }, [resetSession]);

  useEffect(() => {
    if (disconnected) return;
    const lock = () => {
      setActiveProfile(null);
      setRerunProfile(null);
      setLockedProfile(null);
      void loadProfiles();
    };
    window.addEventListener("streamer:profile-locked", lock);
    return () => window.removeEventListener("streamer:profile-locked", lock);
  }, [loadProfiles, disconnected]);

  const selectProfile = (profile: ViewerProfile) => {
    if (profile.pinEnabled) {
      setLockedProfile(profile);
      return;
    }
    if (profile.onboardingComplete) setActiveProfile(profile);
    else setRerunProfile(profile);
  };

  const completeOnboarding = (draft: ProfileDraft) => {
    const selectedId = rerunProfile?.id;
    if (rerunProfile) {
      const completed: ViewerProfile = {
        ...rerunProfile,
        name: draft.name.trim() || t("Viewer"),
        locale: draft.locale,
        genres: draft.preferences,
        playback: draft.playback,
        appearance: draft.appearance,
        onboardingComplete: true,
      };
      setActiveProfile(completed);
      setProfiles((current) =>
        current.map((item) => (item.id === completed.id ? completed : item)),
      );
    }
    setSetupState("complete");
    setRerunProfile(null);
    void api
      .getSetupStatus(selectedId ?? "default")
      .then((status) => setPlaybackEnabled(status.playback))
      .catch(() => undefined);
    void loadProfiles().then((items) => {
      const updated = items?.find((item) => item.id === selectedId);
      if (updated) setActiveProfile(updated);
    });
  };

  const renderScreen = () => {
    if (disconnected)
      return (
        <main className="installation-screen">
          <LanguagePicker />
          <Brand />
          <h1>{t("Disconnected from server")}</h1>
          <button
            type="button"
            className="button button--primary"
            onClick={() => setDisconnected(false)}
          >
            {t("Reconnect")}
          </button>
        </main>
      );
    if (!forceOnboarding && installation?.enabled && !installation.paired)
      return (
        <InstallationAccess
          api={api}
          status={installation}
          onConnected={() => {
            setInstallation(null);
            setAuthVersion((version) => version + 1);
          }}
        />
      );
    if (!forceOnboarding && authError)
      return (
        <main className="installation-screen">
          <LanguagePicker />
          <h1>{t("Home server unavailable")}</h1>
          <p role="alert">{t(authError)}</p>
          <button
            className="button button--primary"
            type="button"
            onClick={() => setAuthVersion((value) => value + 1)}
          >
            {t("Try again")}
          </button>
          <a className="button button--secondary" href="/admin">
            {t("Open household administration")}
          </a>
        </main>
      );
    if (
      !forceOnboarding &&
      auth &&
      (!auth.authenticated ||
        auth.householdRestoreRequired ||
        auth.householdReady === false ||
        auth.masterPinSetupRequired)
    )
      return (
        <main className="installation-screen">
          <LanguagePicker />
          <Brand />
          <h1>{t("Your household is not ready yet")}</h1>
          <p>
            {t(
              "Open household administration to create a household or restore its backup. Devices connect to this server after setup is complete.",
            )}
          </p>
          <a className="button button--primary" href="/admin">
            {t("Open household administration")}
          </a>
        </main>
      );
    if (setupState === "loading") {
      return (
        <main className="startup-status" aria-live="polite" aria-busy="true">
          <BrandLoading />
          <p>{t("Connecting to your home server…")}</p>
        </main>
      );
    }

    if (setupState !== "complete" || rerunProfile) {
      return (
        <Onboarding
          key={rerunProfile?.id ?? "initial"}
          api={api}
          existingProfile={rerunProfile ?? undefined}
          onCancel={rerunProfile ? () => setRerunProfile(null) : undefined}
          onComplete={completeOnboarding}
          allowRestore={false}
          profileOnly={!forceOnboarding}
        />
      );
    }

    if (!activeProfile) {
      if (profilesLoading && !lockedProfile)
        return (
          <main className="startup-status" aria-live="polite" aria-busy="true">
            <Brand className="brand--loading" />
            <p>{t("Loading profiles…")}</p>
          </main>
        );
      return (
        <>
          <ProfileChooser
            profiles={profiles}
            error={profilesError}
            onRetry={() => {
              void loadProfiles();
            }}
            onSelect={selectProfile}
            onDisconnect={disconnect}
            serverRole={installation?.role}
            onCreate={async (name) => {
              const created = await api.createProfile({
                name,
                locale: deviceLocale,
              });
              setProfiles((current) => [...current, created]);
              setRerunProfile(created);
            }}
            accountName={
              auth?.enabled ? (auth.account?.email ?? undefined) : undefined
            }
          />
          {lockedProfile && (
            <ProfilePinDialog
              api={api}
              profile={lockedProfile}
              onCancel={() => setLockedProfile(null)}
              onUnlocked={async () => {
                const items = await loadProfiles();
                const selected = items?.find(
                  (item) => item.id === lockedProfile.id,
                );
                if (!selected) throw new Error(t("Profile unavailable"));
                if (selected.onboardingComplete) setActiveProfile(selected);
                else setRerunProfile(selected);
                setLockedProfile(null);
              }}
            />
          )}
        </>
      );
    }

    return (
      <DownloadProvider
        key={activeProfile.id}
        api={api}
        profileId={activeProfile.id}
      >
        <AppShell
          key={activeProfile.id}
          api={api}
          profile={activeProfile}
          onProfileUpdated={updateProfileDetails}
          onExit={(label) => {
            if (activeProfile.pinEnabled)
              void api.lockProfile?.(activeProfile.id).catch(() => undefined);
            onExit(label);
          }}
          onSwitchAccount={() => {
            if (activeProfile.pinEnabled)
              void api.lockProfile?.(activeProfile.id).catch(() => undefined);
            setActiveProfile(null);
            if (auth?.enabled) void loadProfiles();
            window.history.pushState({}, "", "/");
          }}
          onDeleteProfile={async () => {
            await api.deleteProfile(activeProfile.id);
            setProfiles((current) =>
              current.filter((item) => item.id !== activeProfile.id),
            );
            setActiveProfile(null);
            window.history.pushState({}, "", "/");
          }}
          onRerunOnboarding={() => setRerunProfile(activeProfile)}
          onIntegrationsChanged={() => {
            void api
              .getSetupStatus(activeProfile.id)
              .then((status) => setPlaybackEnabled(status.playback))
              .catch(() => undefined);
          }}
          playbackEnabled={playbackEnabled}
        />
        {installation?.role === "owner" && <ServerUpdateReminder />}
      </DownloadProvider>
    );
  };

  const screen = renderScreen();
  const onboarding =
    (setupState === "required" || rerunProfile) && !disconnected && !authError;
  return (
    <ThemeProvider
      api={api}
      profile={activeProfile}
      onProfileUpdated={updateProfile}
    >
      {onboarding ? (
        screen
      ) : (
        <LanguageScope
          locale={
            activeProfile?.locale ?? lockedProfile?.locale ?? deviceLocale
          }
        >
          {screen}
        </LanguageScope>
      )}
      {!forceOnboarding && !disconnected && api === apiClient && (
        <ConnectionRecovery
          onRecovered={() => {
            if (
              !activeProfile &&
              (authError || profilesError || setupState !== "complete")
            )
              setAuthVersion((value) => value + 1);
          }}
        />
      )}
    </ThemeProvider>
  );
}

function BrandLoading() {
  return <Brand className="brand--loading" />;
}
