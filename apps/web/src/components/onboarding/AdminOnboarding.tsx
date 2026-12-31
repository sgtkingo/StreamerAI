import { LanguagePicker, type Translate, useTranslation } from "../../i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { StreamerApi } from "../../api/client";
import { safeErrorMessage } from "../../api/client";
import { Brand } from "../Brand";
import { Icon } from "../Icon";
import { ServiceManager } from "../ServiceManager";
import { LocalAiStep } from "./LocalAiStep";
import { SubtitleStep } from "./SubtitleStep";
import { SetupProgress } from "./SetupProgress";
import { SetupSummary } from "./SetupSummary";

const steps = [
  "Welcome",
  "Household",
  "Services",
  "AI agent",
  "Subtitles and voice",
  "Backups",
  "Devices",
  "Finish",
] as const;
const FINISH = steps.length - 1;
const STEP_STORAGE_KEY = "streamerai.adminOnboardingStep";

interface AdminOnboardingProps {
  api: StreamerApi;
  /** Any profile of the household; shared services are stored per household. */
  profileId: string;
  householdName: string;
  /** Administration editors reused as steps, so both stay identical. */
  household: ReactNode;
  backups: ReactNode;
  devices: ReactNode;
  /** Called after the server records the onboarding as complete. */
  onComplete: (destination: "admin" | "player") => void;
}

interface Summary {
  services: string;
  subtitles: string | null;
  failed: {
    services: boolean;
    agent: boolean;
    backups: boolean;
    subtitles: boolean;
  };
  agent: string | null;
  backups: string | null;
}

function intervalLabel(t: Translate, minutes: number): string {
  if (minutes % 1440 === 0)
    return minutes === 1440 ? t("daily") : t("every {0} days", minutes / 1440);
  if (minutes % 60 === 0)
    return minutes === 60 ? t("hourly") : t("every {0} hours", minutes / 60);
  return t("every {0} minutes", minutes);
}

/** First-run household setup for the owner: everything every profile shares. */
export function AdminOnboarding({
  api,
  profileId,
  householdName,
  household,
  backups,
  devices,
  onComplete,
}: AdminOnboardingProps) {
  const t = useTranslation();
  // Survives administration reloads (e.g. after pairing a device) in this tab.
  const [step, setStepState] = useState(() => {
    try {
      const saved = sessionStorage.getItem(STEP_STORAGE_KEY);
      const index = steps.findIndex((label) => label === saved);
      if (index >= 0) return index;
      // Previous versions stored numeric indices without the subtitle step.
      const legacy = Number(saved);
      return Number.isInteger(legacy) && legacy > 0 && legacy < FINISH
        ? legacy + (legacy >= 4 ? 1 : 0)
        : 0;
    } catch {
      return 0;
    }
  });
  const setStep = (next: number) => {
    setStepState(next);
    setError("");
    setSummary(null);
    setEditing(false);
    try {
      sessionStorage.setItem(STEP_STORAGE_KEY, steps[next]!);
    } catch {
      // The step is a convenience; setup works without storage.
    }
  };
  const [savingSubtitles, setSavingSubtitles] = useState(false);
  const [agentEnabled, setAgentEnabled] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [completing, setCompleting] = useState(false);
  const [error, setError] = useState("");
  const contentRef = useRef<HTMLElement>(null);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const edit = (index: number) => {
    setStep(index);
    setEditing(true);
  };

  useEffect(() => {
    contentRef.current?.querySelector<HTMLElement>("h1")?.focus();
  }, [step]);

  useEffect(() => {
    if (step !== FINISH) return;
    let active = true;
    // Each lookup is optional for the summary; one failure must not hide the rest.
    const attempt = <T,>(load: () => Promise<T>): Promise<T> =>
      Promise.resolve().then(load);
    void Promise.allSettled([
      attempt(() => api.getIntegrations(profileId)),
      attempt(() => api.getAgentSelection(profileId)),
      attempt(() => api.getBackupSchedule?.() ?? Promise.resolve(null)),
      attempt(() => api.getSubtitleLookup?.() ?? Promise.resolve(null)),
    ]).then(([integrations, agent, schedule, lookup]) => {
      if (!active) return;
      const activeItems =
        integrations.status === "fulfilled"
          ? integrations.value.items.filter(
              (item) =>
                item.configured &&
                !item.disabled &&
                (item.category !== "subtitle" || item.selected !== false) &&
                !item.planned &&
                item.category !== "inference" &&
                item.category !== "sync",
            )
          : [];
      const names = (subtitle: boolean) =>
        activeItems
          .filter((item) => (item.category === "subtitle") === subtitle)
          .map((item) =>
            item.id === "local-subtitles" ? t("Local files") : item.name,
          )
          .join(", ");
      setSummary({
        services: names(false),
        subtitles:
          lookup.status === "fulfilled" && lookup.value?.enabled === false
            ? null
            : names(true),
        failed: {
          services: integrations.status === "rejected",
          subtitles:
            integrations.status === "rejected" || lookup.status === "rejected",
          agent:
            agent.status === "rejected" ||
            (agent.value.mode !== "disabled" &&
              agent.value.mode !== "mcp" &&
              !agent.value.available),
          backups: schedule.status === "rejected",
        },
        agent:
          agent.status === "fulfilled" &&
          agent.value.mode !== "disabled" &&
          (agent.value.mode === "mcp" || agent.value.available)
            ? (agent.value.effectiveModel ??
              agent.value.model ??
              agent.value.provider)
            : null,
        backups:
          schedule.status === "fulfilled" && schedule.value?.enabled
            ? t(
                "Encrypted, {0}",
                intervalLabel(t, schedule.value.intervalMinutes),
              )
            : null,
      });
    });
    return () => {
      active = false;
    };
  }, [t, api, profileId, step, revision]);

  const complete = async (destination: "admin" | "player") => {
    if (completing) return;
    setCompleting(true);
    setError("");
    try {
      await api.setAdminOnboarding?.("complete");
      try {
        sessionStorage.removeItem(STEP_STORAGE_KEY);
      } catch {
        // Nothing to clean up without storage.
      }
      onComplete(destination);
    } catch (reason) {
      setError(safeErrorMessage(reason));
      setCompleting(false);
    }
  };

  return (
    <div className="onboarding-shell admin-onboarding">
      <header className="onboarding-header">
        <Brand />
        <LanguagePicker />
        {step !== FINISH && (
          <nav
            className="onboarding-header__actions"
            aria-label={t("Setup actions")}
          >
            <button
              className="text-button"
              type="button"
              onClick={() => setStep(FINISH)}
              disabled={completing || savingSubtitles}
            >
              {editing ? t("Back to summary") : t("Finish later")}
            </button>
          </nav>
        )}
      </header>

      <div className="onboarding-layout">
        <SetupProgress
          steps={steps}
          step={step}
          title={t("Household setup")}
          note={t("Shared by every profile")}
          disabled={completing || savingSubtitles}
          onSelect={setStep}
        />
        <main className="onboarding-main" ref={contentRef}>
          {step === 0 && (
            <div className="step-copy step-copy--welcome">
              <p className="eyebrow">{t("Household administration")}</p>
              <h1 tabIndex={-1}>
                {t("Your home server.")}
                <br />
                {t("Ready to set up.")}
              </h1>
              <p className="step-lead">
                {t(
                  "In a few steps you choose what the whole household shares: streaming services, the AI agent, backups and the screens that watch from this server.",
                )}
              </p>
              <div className="trust-note">
                <span className="trust-icon" aria-hidden="true">
                  <Icon name="household" size={22} />
                </span>
                <div>
                  <strong>{t("Set it up once for everyone.")}</strong>
                  <p>
                    {t(
                      "Services and the AI agent apply to every profile. Each profile keeps its own Library, history and preferences. Credentials stay on this server and are never saved in the browser.",
                    )}
                  </p>
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="step-copy">
              <p className="eyebrow">{t("Your household")}</p>
              <h1 tabIndex={-1}>{t("Name your household.")}</h1>
              <p className="step-lead">
                {t(
                  "The name appears in the apps on your TV and computers when they look for this server.",
                )}
              </p>
              {household}
            </div>
          )}

          {step === 2 && (
            <div className="step-copy">
              <p className="eyebrow">{t("Bring your services")}</p>
              <h1 tabIndex={-1}>
                {t("Connect once.")}
                <br />
                {t("Every profile benefits.")}
              </h1>
              <p className="step-lead">
                {t(
                  "Add services in Marketplace. Connected subtitle sources are searched automatically for every profile. Manage lookup in Administration → Services.",
                )}
              </p>
              <ServiceManager api={api} profileId={profileId} setup />
              <p className="privacy-line">
                <Icon name="security" size={16} />{" "}
                {t(
                  "Credentials are verified by your home server and are never saved in browser storage.",
                )}
              </p>
            </div>
          )}

          {step === 3 && (
            <LocalAiStep
              api={api}
              profileId={profileId}
              enabled={agentEnabled}
              onEnabledChange={setAgentEnabled}
              household
            />
          )}

          {step === 4 && (
            <SubtitleStep
              api={api}
              profileId={profileId}
              busy={savingSubtitles}
              setBusy={setSavingSubtitles}
              back={() => setStep(step - 1)}
              next={() => setStep(step + 1)}
            />
          )}

          {step === 5 && (
            <div className="step-copy">
              <p className="eyebrow">{t("Peace of mind")}</p>
              <h1 tabIndex={-1}>{t("Keep your household safe.")}</h1>
              <p className="step-lead">
                {t(
                  "Backups protect profiles, viewing data and service connections with your Master PIN. Keep the Master PIN somewhere safe: a backup cannot be opened without it.",
                )}
              </p>
              {backups}
            </div>
          )}

          {step === 6 && (
            <div className="step-copy">
              <p className="eyebrow">{t("Bring your screens")}</p>
              <h1 tabIndex={-1}>
                {t("Watch on every")}
                <br />
                {t("screen at home.")}
              </h1>
              <p className="step-lead">
                {t(
                  "Install the StreamerAI app on a TV, phone or another computer. It finds this server on your network and shows a six-digit code to enter here. You can pair more devices later in Administration → Devices.",
                )}
              </p>
              {devices}
            </div>
          )}

          {step === FINISH && (
            <div className="step-copy step-copy--finish">
              <p className="eyebrow">{t("Setup summary")}</p>
              <h1 tabIndex={-1}>
                {summary && Object.values(summary.failed).some(Boolean) ? (
                  t("Review {0}", householdName)
                ) : (
                  <>
                    {householdName} {t("is ready.")}
                  </>
                )}
              </h1>
              <p className="step-lead">
                {t(
                  "Next, open the player to create your profile. Everyone else can add their own profile from the apps.",
                )}
              </p>
              <SetupSummary
                disabled={completing}
                retry={() => {
                  setSummary(null);
                  setRevision((n) => n + 1);
                }}
                items={[
                  {
                    icon: "services",
                    title: t("Services"),
                    value: summary?.services,
                    empty: t("Connect later in Administration"),
                    failed: summary?.failed.services,
                    edit: () => edit(2),
                  },
                  {
                    icon: "captions",
                    title: t("Subtitle lookup"),
                    value: summary?.subtitles,
                    empty:
                      summary?.subtitles === null
                        ? t("Automatic lookup is off")
                        : t("Add a subtitle source in Services"),
                    failed: summary?.failed.subtitles,
                    off: summary?.subtitles === null,
                    edit: () => edit(2),
                  },
                  {
                    icon: "agent",
                    title: t("AI agent"),
                    value: summary?.agent,
                    empty: t("Search works without one"),
                    failed: summary?.failed.agent,
                    edit: () => edit(3),
                  },
                  {
                    icon: "backups",
                    title: t("Backups"),
                    value: summary?.backups,
                    empty: t("Automatic backups are off"),
                    off: true,
                    failed: summary?.failed.backups,
                    edit: () => edit(5),
                  },
                ]}
              />
              {error && (
                <p
                  className="inline-message inline-message--error"
                  role="alert"
                >
                  <Icon name="error" /> {error}
                </p>
              )}
            </div>
          )}

          {step !== 4 && (
            <div className="step-actions">
              {step > 0 && !editing && (
                <button
                  className="button button--ghost"
                  type="button"
                  onClick={() => setStep(step - 1)}
                  disabled={completing}
                >
                  {t("Back")}
                </button>
              )}
              {step === FINISH && (
                <button
                  className="button button--secondary"
                  type="button"
                  onClick={() => void complete("admin")}
                  disabled={completing}
                >
                  {t("Go to administration")}
                </button>
              )}
              <button
                className="button button--primary"
                type="button"
                disabled={completing}
                onClick={() =>
                  step === FINISH
                    ? void complete("player")
                    : setStep(editing ? FINISH : step + 1)
                }
              >
                {step === FINISH
                  ? completing
                    ? t("Opening…")
                    : t("Open the player")
                  : editing
                    ? t("Review changes")
                    : step === 0
                      ? t("Start setup")
                      : t("Continue")}
                {!completing && <Icon name="forward" />}
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
