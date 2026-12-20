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
    "For plot descriptions and new releases, send English keywords from the search to Wikipedia. Keywords can include names and years.",
  ],
  [
    "parseFilters",
    "Interpret search filters",
    "Ask the agent to identify genres, exclusions, dates and people in complex requests.",
  ],
  [
    "retrySuggestions",
    "Retry unmatched suggestions",
    "Ask for different titles once if the catalog cannot confirm any of the first suggestions.",
  ],
  [
    "playbackFallback",
    "Choose a replacement with AI",
    "If a selected source fails, ask the agent to pick another. When off, playback follows the ranked list. Manual AI pick stays available.",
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
  const { visible, settings, busy, save } = controller;
  if (!visible) return null;
  return (
    <label
      className="admin-toggle harness-settings__master"
      title="Use StreamerAI's prompts and search rules. Disable for a model with its own instructions."
    >
      <input
        type="checkbox"
        checked={settings?.enabled !== false}
        disabled={!settings || busy}
        onChange={(event) =>
          settings &&
          void save(
            { ...settings, enabled: event.target.checked },
            "Harness settings saved.",
          )
        }
      />
      <span>
        <strong>Using our harness</strong>
        <small>
          Apply StreamerAI search and playback rules to all providers. Changes
          save automatically for all profiles.
        </small>
      </span>
    </label>
  );
}
export function HarnessSettingsPanel({ api }: { api: StreamerApi }) {
  const controller = useHarnessSettings(api);
  const { settings, busy, error, save, setAttempt, notice, visible } =
    controller;
  if (!visible) return null;
  return (
    <section className="harness-settings" aria-labelledby="harness-heading">
      <div className="harness-settings__header">
        <h3 id="harness-heading">Harness</h3>
        <button
          type="button"
          className="text-button agent-restore"
          title="Turn on the harness and restore all four search and playback preferences."
          disabled={!settings || busy}
          onClick={() =>
            void save(DEFAULT_HARNESS_SETTINGS, "Harness defaults restored.")
          }
        >
          <RestoreIcon /> Restore defaults
        </button>
      </div>
      <HarnessSwitch controller={controller} />
      {settings?.enabled === false && (
        <p className="settings-note">
          Only the conversation and required JSON format are sent. Catalog
          validation stays on. Enable the harness to resume your previous
          settings.
        </p>
      )}
      <div
        className="harness-settings__options"
        aria-disabled={settings?.enabled === false}
      >
        {settings &&
          controls.map(([key, title, description]) => (
            <label key={key} className="admin-toggle" title={description}>
              <input
                type="checkbox"
                checked={settings.enabled !== false && settings[key]}
                disabled={busy || settings.enabled === false}
                onChange={(event) =>
                  void save(
                    { ...settings, [key]: event.target.checked },
                    "Harness settings saved.",
                  )
                }
              />
              <span>
                <strong>{title}</strong>
                <small>{description}</small>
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
              Try again
            </button>
          )}
        </div>
      )}
      <span className="settings-note" role="status">
        {busy
          ? "Saving…"
          : !settings && !error
            ? "Loading harness settings…"
            : notice}
      </span>
    </section>
  );
}
