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
        This harness uses the home server’s Ollama connection independently of
        the search agent. Changes apply to all profiles on the next playback.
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
                Use the language selected for the title or audio track. If a
                full translation is missing, send short batches of existing
                subtitle text to Ollama. The original stays available in the
                player.
              </small>
            </span>
          </label>
          <datalist id="subtitle-local-models">
            {models.map((model) => (
              <option key={model} value={model} />
            ))}
          </datalist>
          <div className="settings-field-grid">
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
            Use an installed local model. Smaller batches can shorten the wait
            on slower servers. Translation needs a text track and can make
            mistakes.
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
    </section>
  );
}
