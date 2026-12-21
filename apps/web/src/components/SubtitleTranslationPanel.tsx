import { useEffect, useState } from "react";
import {
  SubtitleTranslationSettingsSchema,
  type SubtitleTranslationSettings,
} from "@streamer-ai/contracts";
import { safeErrorMessage, type StreamerApi } from "../api/client";
import { AdminStatus } from "./AdminUI";

export function SubtitleTranslationPanel({
  api,
  profileId,
}: {
  api: StreamerApi;
  profileId?: string;
}) {
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    if (!profileId || !api.getSubtitleTranslation || !api.getAgentModels)
      return;
    let active = true;
    void api
      .getAgentModels("ollama", profileId, "none")
      .then((catalog) => {
        if (active && catalog.status === "available")
          setModels(
            catalog.models
              .map((item) => item.id)
              .filter(
                (model) =>
                  SubtitleTranslationSettingsSchema.shape.model.safeParse(model)
                    .success,
              ),
          );
      })
      .catch(() => {
        /* The owner can still type a model name while Ollama is offline. */
      });
    return () => {
      active = false;
    };
  }, [api, profileId]);
  const [saved, setSaved] = useState<SubtitleTranslationSettings>();
  const [draft, setDraft] = useState<SubtitleTranslationSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!api.getSubtitleTranslation) return;
    let active = true;
    setError("");
    void api.getSubtitleTranslation().then(
      (value) => {
        if (active) {
          setDraft(value);
          setSaved(value);
        }
      },
      (reason) => {
        if (active) setError(safeErrorMessage(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [api, retry]);
  if (!api.getSubtitleTranslation || !api.saveSubtitleTranslation) return null;
  const save = async () => {
    if (!api.saveSubtitleTranslation || busy) return;
    const parsed = SubtitleTranslationSettingsSchema.safeParse(draft);
    if (!parsed.success) {
      setError("Use a local model name or leave the field blank.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const value = await api.saveSubtitleTranslation(parsed.data);
      setSaved(value);
      setDraft(value);
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="profile-page__section subtitle-translation"
      aria-labelledby="subtitle-translation-title"
    >
      <div className="harness-settings__header">
        <h2 id="subtitle-translation-title">AI subtitle translation</h2>
        <AdminStatus tone={saved?.enabled ? "success" : "neutral"}>
          {saved
            ? saved.enabled
              ? "Enabled"
              : "Off"
            : error
              ? "Unavailable"
              : "Loading…"}
        </AdminStatus>
      </div>
      <p className="settings-note">
        Choose a dedicated Ollama model or follow the selected agent. Changes
        apply to all profiles on the next playback.
      </p>
      {draft && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label className="admin-toggle">
            <input
              type="checkbox"
              checked={draft.enabled}
              disabled={busy}
              onChange={(event) =>
                setDraft({ ...draft, enabled: event.target.checked })
              }
            />
            <span>
              <strong>Translate missing subtitles</strong>
              <small>
                Use the lightning bolt in the player's Subtitles menu. When
                subtitles are off, the primary audio language is the translation
                target. The original stays available.
              </small>
            </span>
          </label>
          <label className="field">
            <span>Translation engine</span>
            <select
              disabled={busy}
              value={draft.engine ?? "ollama"}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  engine: event.target.value === "agent" ? "agent" : "ollama",
                })
              }
            >
              <option value="ollama">Dedicated local Ollama</option>
              <option value="agent">Selected agent (API or CLI)</option>
            </select>
          </label>
          {draft.engine === "agent" ? (
            <p className="settings-note">
              Starts only when you select the lightning bolt. Subtitle text and
              recent lines go to the current agent’s provider and may incur
              charges. Changing agents changes the destination. MCP and disabled
              agents cannot translate.
            </p>
          ) : (
            <label className="field">
              <span>Start translation</span>
              <select
                disabled={busy}
                value={draft.manualOnly ? "manual" : "auto"}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    manualOnly: event.target.value === "manual",
                  })
                }
              >
                <option value="auto">
                  Automatically for missing preferred subtitles
                </option>
                <option value="manual">Only with the lightning bolt</option>
              </select>
            </label>
          )}
          <datalist id="subtitle-local-models">
            {models.map((model) => (
              <option key={model} value={model} />
            ))}
          </datalist>
          <div className="settings-field-grid">
            {draft.engine !== "agent" && (
              <label className="field">
                <span>Ollama model</span>
                <input
                  type="text"
                  autoComplete="off"
                  disabled={busy}
                  maxLength={160}
                  list="subtitle-local-models"
                  placeholder="Use configured Ollama model"
                  value={draft.model}
                  onChange={(event) =>
                    setDraft({ ...draft, model: event.target.value })
                  }
                />
              </label>
            )}
            <label className="field">
              <span>Lines per batch</span>
              <select
                disabled={busy}
                value={draft.batchSize}
                onChange={(event) =>
                  setDraft({ ...draft, batchSize: Number(event.target.value) })
                }
              >
                {Array.from({ length: 16 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="settings-note">
            Smaller batches can shorten the wait on slower servers. Translation
            needs a text track and can make mistakes.
          </p>
          <button
            className="button button--secondary"
            type="submit"
            disabled={busy || JSON.stringify(saved) === JSON.stringify(draft)}
          >
            {busy ? "Saving…" : "Save subtitle settings"}
          </button>
        </form>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          {!draft && (
            <button type="button" onClick={() => setRetry(retry + 1)}>
              Retry
            </button>
          )}
        </p>
      )}
      <section className="harness-settings" aria-labelledby="whisper-title">
        <div className="harness-settings__header">
          <h3 id="whisper-title">Whisper audio transcription</h3>
          <AdminStatus tone="neutral">In development</AdminStatus>
        </div>
        <p className="settings-note">
          When no usable text track exists, Whisper could transcribe the audio
          before translation. We’re testing local corrections using earlier
          dialogue and the film synopsis. Audio transcription is unavailable
          during playback.
        </p>
      </section>
    </section>
  );
}
