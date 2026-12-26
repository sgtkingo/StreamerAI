import { useEffect, useState } from "react";
import {
  SubtitleTranslationSettingsSchema,
  type SubtitleTranslationSettings,
} from "@streamer-ai/contracts";
import {
  safeErrorMessage,
  type AgentSelection,
  type StreamerApi,
} from "../api/client";
import { MovieGlossaryPanel } from "./MovieGlossaryPanel";
import { TranscriptionSetupPanel } from "./TranscriptionSetupPanel";
import { AdminIcon, AdminStatus } from "./AdminUI";

const providerNames = {
  builtin: "Built-in",
  ollama: "Ollama",
  custom: "Custom",
  openai: "OpenAI",
  anthropic: "Anthropic",
  gemini: "Gemini",
  grok: "Grok",
  kimi: "Kimi",
  deepseek: "DeepSeek",
  codex: "Codex",
  claude: "Claude",
};

function describeAgent(agent?: AgentSelection | null) {
  if (!agent) return "Uses the global API or CLI connection";
  if (agent.mode === "disabled") return "Global agent is off";
  if (agent.mode === "mcp") return "MCP doesn’t support translation";
  return [
    providerNames[agent.provider],
    agent.mode === "local" ? "CLI" : "API",
    agent.effectiveModel || agent.model,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function SubtitleTranslationPanel({
  api,
  profileId,
  globalAgent,
}: {
  globalAgent?: AgentSelection | null;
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
  const [justSaved, setJustSaved] = useState(false);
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
  const agent = draft?.engine === "agent";
  const useContext = draft?.titleContext ?? !agent;
  const unavailable =
    globalAgent &&
    (!globalAgent.available ||
      globalAgent.mode === "disabled" ||
      globalAgent.mode === "mcp");
  const invalidModel =
    !agent &&
    draft &&
    !SubtitleTranslationSettingsSchema.shape.model.safeParse(draft.model)
      .success;
  const dirty =
    saved &&
    draft &&
    (saved.enabled !== draft.enabled ||
      (saved.engine ?? "ollama") !== (draft.engine ?? "ollama") ||
      saved.batchSize !== draft.batchSize ||
      saved.titleContext !== draft.titleContext ||
      saved.wikipedia !== draft.wikipedia ||
      saved.movieGlossary !== draft.movieGlossary ||
      (!agent &&
        (saved.model !== draft.model.trim() ||
          !!saved.manualOnly !== !!draft.manualOnly)));
  function change(patch: Partial<SubtitleTranslationSettings>) {
    setError("");
    setJustSaved(false);
    setDraft((current) => {
      if (!current) return current;
      if (patch.engine && patch.engine !== (current.engine ?? "ollama")) {
        return {
          ...current,
          ...patch,
          titleContext: undefined,
          wikipedia: undefined,
          movieGlossary: undefined,
        };
      }
      return { ...current, ...patch };
    });
  }
  const save = async () => {
    if (!api.saveSubtitleTranslation || busy || !dirty || invalidModel) return;
    // In agent mode, keep the last saved local settings, not hidden edits.
    const value = agent
      ? {
          ...saved,
          enabled: draft.enabled,
          engine: draft.engine,
          batchSize: draft.batchSize,
          titleContext: draft.titleContext,
          wikipedia: draft.wikipedia,
          movieGlossary: draft.movieGlossary,
        }
      : draft;
    const parsed = SubtitleTranslationSettingsSchema.safeParse(value);
    if (!parsed.success) {
      setError("Check your subtitle settings and try again.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.saveSubtitleTranslation(parsed.data);
      setSaved(result);
      setDraft(result);
      setJustSaved(true);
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
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="subtitle-header">
          <span className="subtitle-icon">
            <AdminIcon name="captions" />
          </span>
          <div className="admin-card-heading">
            <h2 id="subtitle-translation-title">AI subtitle translation</h2>
            {draft ? (
              <label className="subtitle-switch">
                {draft.enabled ? "Enabled" : "Off"}
                <input
                  className="connection-switch"
                  type="checkbox"
                  aria-label="Translate missing subtitles"
                  checked={draft.enabled}
                  disabled={busy}
                  onChange={(event) =>
                    change({ enabled: event.target.checked })
                  }
                />
              </label>
            ) : (
              <AdminStatus>{error ? "Unavailable" : "Loading…"}</AdminStatus>
            )}
          </div>
          <p>
            Translate an existing text track when your preferred subtitle
            language is missing.
          </p>
        </div>
        {draft && (
          <>
            <fieldset disabled={busy}>
              <legend>Translation engine</legend>
              <div className="subtitle-engines">
                <label>
                  <AdminIcon name="devices" />
                  <span>
                    Dedicated local Ollama
                    <small id="subtitle-local-note">
                      Runs on your home server
                    </small>
                  </span>
                  <input
                    type="radio"
                    name="subtitle-engine"
                    aria-label="Dedicated local Ollama"
                    aria-describedby="subtitle-local-note"
                    checked={!agent}
                    onChange={() => change({ engine: "ollama" })}
                  />
                </label>
                <label>
                  <AdminIcon name="agent" />
                  <span>
                    Same as global agent
                    <small id="subtitle-agent-note">
                      {describeAgent(globalAgent)}
                    </small>
                  </span>
                  <input
                    type="radio"
                    name="subtitle-engine"
                    aria-label="Same as global agent"
                    aria-describedby="subtitle-agent-note"
                    checked={agent}
                    onChange={() => change({ engine: "agent" })}
                  />
                </label>
              </div>
            </fieldset>
            <div className="subtitle-fields">
              {agent ? (
                <div className="subtitle-manual">
                  <span>Start translation</span>
                  <span>Manual only</span>
                </div>
              ) : (
                <>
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
                      aria-invalid={!!invalidModel}
                      aria-describedby={
                        invalidModel ? "subtitle-model-error" : undefined
                      }
                      onChange={(event) =>
                        change({ model: event.target.value })
                      }
                    />
                    <datalist id="subtitle-local-models">
                      {models.map((model) => (
                        <option key={model} value={model} />
                      ))}
                    </datalist>
                  </label>
                  <fieldset disabled={busy}>
                    <legend>Start translation</legend>
                    <div className="subtitle-start">
                      <label>
                        <input
                          type="radio"
                          name="subtitle-start"
                          checked={!draft.manualOnly}
                          onChange={() => change({ manualOnly: false })}
                        />
                        Automatic
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="subtitle-start"
                          checked={!!draft.manualOnly}
                          onChange={() => change({ manualOnly: true })}
                        />
                        Manual
                      </label>
                    </div>
                  </fieldset>
                </>
              )}
              <label className="field">
                <span>Lines per batch</span>
                <select
                  disabled={busy}
                  value={draft.batchSize}
                  aria-describedby="subtitle-batch-hint"
                  onChange={(event) =>
                    change({ batchSize: Number(event.target.value) })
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
            {draft.enabled && (
              <fieldset disabled={busy}>
                <legend>Names and terminology</legend>
                <div className="subtitle-engines">
                  <label>
                    <span>
                      Use title context
                      <small>
                        Share the title, year, synopsis and episode with the
                        translator. It keeps a glossary for this playback.
                      </small>
                    </span>
                    <input
                      type="checkbox"
                      aria-label="Use title context"
                      checked={useContext}
                      onChange={(event) =>
                        change({ titleContext: event.target.checked })
                      }
                    />
                  </label>
                  <label>
                    <span>
                      Look up names on Wikipedia
                      <small>
                        Send the title, year and language codes to Wikipedia.
                        Dialogue stays out of the lookup. Requires Wikipedia in
                        Harness.
                      </small>
                    </span>
                    <input
                      type="checkbox"
                      aria-label="Look up names on Wikipedia"
                      disabled={!useContext}
                      checked={useContext && !!draft.wikipedia}
                      onChange={(event) =>
                        change({ wikipedia: event.target.checked })
                      }
                    />
                  </label>
                </div>
                {api.getMovieGlossary && (
                  <MovieGlossaryPanel
                    load={api.getMovieGlossary}
                    enabled={!!draft.movieGlossary}
                    useContext={useContext}
                    onChange={(movieGlossary) => change({ movieGlossary })}
                  />
                )}
              </fieldset>
            )}
            {invalidModel && (
              <div role="alert" id="subtitle-model-error">
                Use a local model name or leave the field blank.
              </div>
            )}
            <div className="subtitle-help">
              <AdminIcon name="bolt" />
              <div>
                {agent && unavailable && (
                  <strong role="status">
                    Connect an API or CLI under AI agent above to use this
                    engine.
                  </strong>
                )}
                {agent || draft.manualOnly
                  ? "Use the yellow bolt in the player’s Subtitles menu."
                  : "Starts automatically if your preferred subtitles are missing."}{" "}
                {agent
                  ? "Sending subtitles and recent lines to the provider may incur charges."
                  : "With subtitles off, use the bolt to translate into the primary audio language."}
                <span id="subtitle-batch-hint">
                  Smaller batches can show the first lines sooner.
                </span>
              </div>
            </div>
          </>
        )}
        {error && (
          <div role="alert">
            {error}{" "}
            {!draft && (
              <button
                className="text-button"
                type="button"
                onClick={() => setRetry(retry + 1)}
              >
                Retry
              </button>
            )}
          </div>
        )}
        {draft && (
          <div className="subtitle-actions">
            <span role="status">
              {dirty ? (
                <AdminStatus tone="warning">Unsaved changes</AdminStatus>
              ) : justSaved ? (
                <AdminStatus tone="success">Settings saved</AdminStatus>
              ) : (
                <AdminIcon name="profiles" />
              )}
              All profiles · Applies on next playback
            </span>
            {dirty && (
              <button
                className="button button--ghost"
                disabled={busy}
                type="button"
                onClick={() => {
                  setDraft(saved);
                  setError("");
                }}
              >
                Discard
              </button>
            )}
            <button
              className="button button--primary"
              type="submit"
              disabled={busy || !dirty || !!invalidModel}
            >
              {busy ? "Saving…" : "Save subtitle settings"}
            </button>
          </div>
        )}
      </form>
      <TranscriptionSetupPanel api={api} />
    </section>
  );
}
