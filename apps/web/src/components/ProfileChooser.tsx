import { LanguagePicker, useLanguage, useTranslation } from "../i18n";
import { ProfileAvatar } from "./ProfileAvatar";
import { useEffect, useRef, useState } from "react";
import type { ViewerProfile } from "@streamer-ai/contracts";
import { AdminIcon } from "./AdminUI";
import { SupportPanel } from "./SupportPanel";
import { Brand } from "./Brand";
import { useToasts } from "./ToastProvider";
import { useTheme } from "../theme/ThemeProvider";
import { ThemeSelect } from "../theme/ThemeSelect";
import { safeErrorMessage } from "../api/client";

interface ProfileChooserProps {
  profiles: ViewerProfile[];
  onSelect: (profile: ViewerProfile) => void;
  onCreate?: (name: string) => Promise<void>;
  error?: string;
  onRetry?: () => void;
  accountName?: string;
  onDisconnect?: () => Promise<void>;
  serverRole?: "owner" | "viewer" | null;
  onSignOut?: () => Promise<void>;
}

export function ProfileChooser({
  profiles,
  onSelect,
  onCreate,
  error,
  onRetry,
  accountName,
  onDisconnect,
  serverRole,
  onSignOut,
}: ProfileChooserProps) {
  const t = useTranslation();
  const locale = useLanguage();
  const theme = useTheme();
  const disconnectDialog = useRef<HTMLDialogElement>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState("");
  const reportDialog = useRef<HTMLDialogElement>(null);
  const chooseServer = (
    window as Window & {
      streamerDesktop?: { chooseServer?: () => Promise<void> };
    }
  ).streamerDesktop?.chooseServer;
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [createError, setCreateError] = useState("");
  const { showToast } = useToasts();
  const retryRef = useRef(onRetry);
  const lastErrorToastRef = useRef("");
  retryRef.current = onRetry;

  useEffect(() => {
    if (!error) {
      lastErrorToastRef.current = "";
      return;
    }
    if (lastErrorToastRef.current === error) return;
    lastErrorToastRef.current = error;
    showToast(error, "error", {
      action: retryRef.current
        ? { label: t("Try again"), onClick: () => retryRef.current?.() }
        : undefined,
    });
  }, [t, error, showToast]);

  useEffect(() => {
    if (createError) {
      showToast(createError, "error");
    }
  }, [createError, showToast]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onCreate || !name.trim() || pending) return;
    setPending(true);
    setCreateError("");
    try {
      await onCreate(name.trim());
      setAdding(false);
      setName("");
    } catch (reason) {
      setCreateError(
        reason instanceof Error
          ? reason.message
          : t("Profile could not be created."),
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="profile-chooser">
      <div className="profile-chooser__header">
        <Brand />
        {onSignOut && (
          <button
            className="text-button"
            type="button"
            onClick={() =>
              void onSignOut().catch((reason: unknown) =>
                showToast(safeErrorMessage(reason), "error"),
              )
            }
          >
            {t("Sign out")}
          </button>
        )}
        <div className="profile-chooser__header-actions">
          <button
            className="topbar__report"
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              reportDialog.current?.showModal();
              reportDialog.current?.querySelector("textarea")?.focus();
            }}
          >
            <AdminIcon name="reports" />
            {t("Report a bug")}
          </button>
          <LanguagePicker />
          <ThemeSelect
            locale={locale}
            compact
            selection="primary"
            value={theme.appearance.mode}
            onChange={(mode) =>
              theme.setThemeFamily(mode === "cinematic" ? "cinematic" : "auto")
            }
          />
        </div>
      </div>
      {theme.storageError && (
        <p className="settings-note" role="alert">
          {theme.storageError}
        </p>
      )}
      <div className="profile-chooser__content">
        <p className="eyebrow">{t("Your private cinema")}</p>
        <h1>{t("Who's watching?")}</h1>
        <p>
          {t(
            "Choose a profile to keep its discoveries, Library and watch history separate.",
          )}
        </p>
        <div
          className="profile-chooser__grid"
          aria-label={t("Choose a profile")}
        >
          {Array.from({ length: 5 }, (_, index) => {
            const profile = profiles[index];
            if (profile)
              return (
                <button
                  className="profile-medallion"
                  type="button"
                  key={profile.id}
                  onClick={() => onSelect(profile)}
                >
                  <span className="profile-medallion__portrait">
                    <ProfileAvatar
                      name={profile.name}
                      avatar={profile.avatar}
                    />
                  </span>
                  <span>{profile.name}</span>
                  {profile.pinEnabled && <small>{t("PIN protected")}</small>}
                  {!profile.onboardingComplete && (
                    <small>{t("Finish setup")}</small>
                  )}
                </button>
              );
            if (onCreate && index === profiles.length)
              return (
                <button
                  className="profile-medallion profile-medallion--add"
                  type="button"
                  key="add"
                  onClick={() => setAdding(true)}
                >
                  <span
                    className="profile-medallion__portrait"
                    aria-hidden="true"
                  >
                    <AdminIcon name="plus" />
                  </span>
                  <span>{t("Add profile")}</span>
                </button>
              );
            return (
              <div
                className="profile-medallion profile-medallion--empty"
                key={index}
                aria-hidden="true"
              >
                <span className="profile-medallion__portrait">·</span>
                <span>{t("Available")}</span>
              </div>
            );
          })}
        </div>
        <small>
          {profiles.length} {t("of 5 profiles")}
          {accountName ? ` · ${accountName}` : ""}
        </small>
        <div className="profile-chooser__tools">
          <a href="/admin">
            <AdminIcon name="household" />
            {t("Open household administration")}
          </a>
          {chooseServer && (
            <button
              type="button"
              onClick={() =>
                void chooseServer().catch(() =>
                  showToast(t("Could not open server selection."), "error"),
                )
              }
            >
              <AdminIcon name="connection" />
              {t("Choose home server")}
            </button>
          )}
          {!chooseServer &&
            navigator.userAgent.includes("StreamerAI-AndroidChooser/1") && (
              <a href="streamerai://choose-server">
                <AdminIcon name="connection" />
                {t("Choose home server")}
              </a>
            )}
          {onDisconnect && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                setDisconnectError("");
                disconnectDialog.current?.showModal();
              }}
            >
              <AdminIcon name="disconnect" />
              {t("Disconnect from server")}
            </button>
          )}
        </div>
        {onDisconnect && (
          <dialog
            ref={disconnectDialog}
            className="profile-chooser__form profile-disconnect"
            aria-labelledby="disconnect-title"
            aria-describedby="disconnect-description"
            onCancel={(event) => {
              if (disconnecting) event.preventDefault();
            }}
          >
            <h2 id="disconnect-title">{t("Disconnect from server?")}</h2>
            <p id="disconnect-description">
              {serverRole === "owner"
                ? t(
                    "To restore administrator access on this device, use your Master PIN in household administration.",
                  )
                : serverRole === "viewer"
                  ? t("You’ll need to pair this device again to watch.")
                  : t(
                      "You can reconnect to this local server at any time.",
                    )}{" "}
              {t(
                "Your profiles, downloads and other devices won’t be affected.",
              )}
            </p>
            {disconnectError && <p role="alert">{disconnectError}</p>}
            <div className="profile-chooser__actions">
              <button
                type="button"
                className="button button--secondary"
                disabled={disconnecting}
                onClick={() => disconnectDialog.current?.close()}
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={disconnecting}
                onClick={async () => {
                  setDisconnecting(true);
                  setDisconnectError("");
                  try {
                    await onDisconnect();
                  } catch (reason) {
                    setDisconnectError(safeErrorMessage(reason));
                  } finally {
                    setDisconnecting(false);
                  }
                }}
              >
                {disconnecting ? t("Disconnecting…") : t("Disconnect")}
              </button>
            </div>
          </dialog>
        )}
        <dialog
          ref={reportDialog}
          aria-label={t("Report a bug")}
          className="profile-report"
        >
          <button
            type="button"
            className="profile-report__close"
            aria-label={t("Close report")}
            onClick={() => reportDialog.current?.close()}
          >
            <AdminIcon name="close" />
          </button>
          <SupportPanel scope="chooser" />
        </dialog>
      </div>
      {adding && (
        <div className="profile-chooser__overlay" role="presentation">
          <form
            className="profile-chooser__form"
            onSubmit={(event) => void create(event)}
            aria-label={t("Create profile")}
            role="dialog"
            aria-modal="true"
            onKeyDown={(event) => {
              if (event.key === "Escape") setAdding(false);
            }}
          >
            <h2>{t("Add a profile")}</h2>
            <p>{t("Give this viewer a name, then complete their setup.")}</p>
            <label className="field">
              <span>{t("Profile name")}</span>
              <input
                autoFocus
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <div className="profile-chooser__actions">
              <button
                className="button button--ghost"
                type="button"
                onClick={() => setAdding(false)}
              >
                {t("Cancel")}
              </button>
              <button
                className="button button--primary"
                type="submit"
                disabled={!name.trim() || pending}
              >
                {pending ? t("Creating…") : t("Create profile")}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
