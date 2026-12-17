import { useEffect, useState } from "react";
import {
  DEFAULT_HARNESS_SETTINGS,
  type HarnessSettings,
} from "@streamer-ai/contracts";
import { safeErrorMessage, type StreamerApi } from "../api/client";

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

export function HarnessSettingsPanel({ api }: { api: StreamerApi }) {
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

  if (!api.getHarnessSettings || !api.saveHarnessSettings) return null;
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
  return (
    <section className="harness-settings" aria-labelledby="harness-heading">
      <div className="harness-settings__header">
        <h3 id="harness-heading">Harness</h3>
        <button
          type="button"
          className="text-button"
          disabled={!settings || busy}
          onClick={() =>
            void save(DEFAULT_HARNESS_SETTINGS, "Harness defaults restored.")
          }
        >
          Restore defaults
        </button>
      </div>
      <p className="settings-note">
        Changes save automatically for all profiles. All four options are on by
        default.
      </p>
      {settings &&
        controls.map(([key, title, description]) => (
          <label key={key} className="admin-toggle">
            <input
              type="checkbox"
              checked={settings[key]}
              disabled={busy}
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
