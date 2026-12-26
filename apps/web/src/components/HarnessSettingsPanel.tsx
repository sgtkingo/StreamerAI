import { useTranslation } from "../i18n";
import { useEffect, useState } from "react";
import {
  DEFAULT_HARNESS_SETTINGS,
  type HarnessSettings,
} from "@streamer-ai/contracts";
import { safeErrorMessage, type StreamerApi } from "../api/client";
import { RestoreIcon } from "./RestoreIcon";

const controls = [
  [
    "wikipedia",
    "Search Wikipedia",
    "When you describe a plot or look for a new release, StreamerAI sends English keywords from your search to Wikipedia. These can include names and years.",
  ],
  [
    "parseFilters",
    "Find filters in my search",
    "The agent picks out genres, dates, people and anything you want to leave out. Try “comedies from the 90s without romance”.",
  ],
  [
    "retrySuggestions",
    "Try again if no titles match",
    "If none of the suggestions are in the catalog, ask the agent for a different list once.",
  ],
  [
    "playbackFallback",
    "Let AI pick another source",
    "If a source fails, the agent picks another. Turn this off to follow the ranked list instead. You can still ask AI to choose manually.",
  ],
] as const;

function useHarnessSettings(api: StreamerApi) {
  const [settings, setSettings] = useState<HarnessSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!api.getHarnessSettings) return;
    let active = true;
    setError("");
    void api.getHarnessSettings().then(
      (value) => {
        if (active) setSettings(value);
      },
      (reason) => {
        if (active) setError(safeErrorMessage(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [api, attempt]);

  const save = async (value: HarnessSettings, message: string) => {
    if (busy || !api.saveHarnessSettings) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setSettings(await api.saveHarnessSettings(value));
      setNotice(message);
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  return {
    settings,
    busy,
    error,
    save,
    setAttempt,
    notice,
    visible: !!api.getHarnessSettings && !!api.saveHarnessSettings,
  };
}
type Controller = ReturnType<typeof useHarnessSettings>;
function HarnessSwitch({ controller }: { controller: Controller }) {
  const t = useTranslation();
  const { visible, settings, busy, save } = controller;
  if (!visible) return null;
  return (
    <label
      className="admin-toggle harness-settings__master"
      title={t(
        "Give the agent StreamerAI’s search and playback instructions. Turn this off if your model has its own instructions.",
      )}
    >
      <input
        type="checkbox"
        checked={settings?.enabled !== false}
        disabled={!settings || busy}
        onChange={(event) =>
          settings &&
          void save(
            { ...settings, enabled: event.target.checked },
            t("Harness settings saved."),
          )
        }
      />
      <span>
        <strong>{t("Using our harness")}</strong>
        <small>
          {t(
            "Guide how the agent searches and picks what to play, whichever provider you use. Changes save automatically for all profiles.",
          )}
        </small>
      </span>
    </label>
  );
}
export function HarnessSettingsPanel({ api }: { api: StreamerApi }) {
  const t = useTranslation();
  const controller = useHarnessSettings(api);
  const { settings, busy, error, save, setAttempt, notice, visible } =
    controller;
  if (!visible) return null;
  return (
    <section className="harness-settings" aria-labelledby="harness-heading">
      <div className="harness-settings__header">
        <h3 id="harness-heading">{t("Harness")}</h3>
        <button
          type="button"
          className="text-button agent-restore"
          title={t(
            "Turn the harness back on and reset all four options to their defaults.",
          )}
          disabled={!settings || busy}
          onClick={() =>
            void save(DEFAULT_HARNESS_SETTINGS, t("Harness defaults restored."))
          }
        >
          <RestoreIcon /> {t("Restore defaults")}
        </button>
      </div>
      <HarnessSwitch controller={controller} />
      {settings?.enabled === false && (
        <p className="settings-note">
          {t(
            "The agent only receives the conversation and the required reply format (JSON). StreamerAI still checks titles against the catalog. Turn the harness back on to use your previous settings.",
          )}
        </p>
      )}
      <div
        className="harness-settings__options"
        aria-disabled={settings?.enabled === false}
      >
        {settings &&
          controls.map(([key, title, description]) => (
            <label key={key} className="admin-toggle" title={t(description)}>
              <input
                type="checkbox"
                checked={settings.enabled !== false && settings[key]}
                disabled={busy || settings.enabled === false}
                onChange={(event) =>
                  void save(
                    { ...settings, [key]: event.target.checked },
                    t("Harness settings saved."),
                  )
                }
              />
              <span>
                <strong>{t(title)}</strong>
                <small>{t(description)}</small>
              </span>
            </label>
          ))}
      </div>
      {error && (
        <div role="alert">
          {error}{" "}
          {!settings && (
            <button
              type="button"
              className="text-button"
              onClick={() => setAttempt((n) => n + 1)}
            >
              {t("Try again")}
            </button>
          )}
        </div>
      )}
      <span className="settings-note" role="status">
        {busy
          ? t("Saving…")
          : !settings && !error
            ? t("Loading harness settings…")
            : notice}
      </span>
    </section>
  );
}
