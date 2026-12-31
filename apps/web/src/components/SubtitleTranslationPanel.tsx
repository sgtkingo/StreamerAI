import { type Translate, useTranslation } from "../i18n";
import { useEffect, useState } from "react";
import {
  SubtitleTranslationAdminSchema,
  type SubtitleTranslationAdmin,
} from "@streamer-ai/contracts";
import {
  safeErrorMessage,
  type AgentSelection,
  type StreamerApi,
} from "../api/client";
import { SubtitleFeatures } from "./SubtitleFeatures";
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

function describeAgent(t: Translate, agent?: AgentSelection | null) {
  if (!agent) return t("Uses the global API or CLI connection");
  if (agent.mode === "disabled") return t("Global agent is off");
  if (agent.mode === "mcp") return t("MCP doesn’t support translation");
  return [
    t(providerNames[agent.provider]),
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
  const t = useTranslation();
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
                  SubtitleTranslationAdminSchema.shape.model.safeParse(model)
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
  const [saved, setSaved] = useState<SubtitleTranslationAdmin>();
  const [draft, setDraft] = useState<SubtitleTranslationAdmin>();
  const [justSaved, setJustSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const busy = saving || reading;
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
  const manual = agent ? !draft?.agentAuto : !!draft?.manualOnly;
  function setManual(value: boolean) {
    change(agent ? { agentAuto: !value } : { manualOnly: value });
  }
  const useContext = draft?.titleContext !== false;
  const unavailable =
    globalAgent &&
    (!globalAgent.available ||
      globalAgent.mode === "disabled" ||
      globalAgent.mode === "mcp");
  const invalidModel =
    !agent &&
    draft &&
    !SubtitleTranslationAdminSchema.shape.model.safeParse(draft.model).success;
  const dirty =
    saved &&
    draft &&
    (saved.enabled !== draft.enabled ||
      (saved.engine ?? "ollama") !== (draft.engine ?? "ollama") ||
      (agent && !!saved.agentAuto !== !!draft.agentAuto) ||
      !!saved.translateDuringTranscription !==
        !!draft.translateDuringTranscription ||
      saved.batchSize !== draft.batchSize ||
      saved.titleContext !== draft.titleContext ||
      saved.wikipedia !== draft.wikipedia ||
      saved.movieGlossary !== draft.movieGlossary ||
      !!saved.customDictionary !== !!draft.customDictionary ||
      saved.dictionary !== draft.dictionary ||
      (!agent &&
        (saved.model !== draft.model.trim() ||
          !!saved.manualOnly !== !!draft.manualOnly)));
  function change(patch: Partial<SubtitleTranslationAdmin>) {
    setError("");
    setJustSaved(false);
    setDraft((current) => {
      if (!current) return current;
      if (patch.engine && patch.engine !== (current.engine ?? "ollama")) {
        return {
          ...current,
          ...patch,
          translateDuringTranscription: saved?.translateDuringTranscription
            ? false
            : undefined,
          // Require a new opt-in before sharing uploaded terms with another engine.
          customDictionary: current.dictionary ? false : undefined,
        };
      }
      if (patch.dictionary === null && !saved?.dictionary)
        return { ...current, ...patch, dictionary: undefined };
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
          agentAuto: draft.agentAuto,
          translateDuringTranscription: draft.translateDuringTranscription,
          engine: draft.engine,
          batchSize: draft.batchSize,
          titleContext: draft.titleContext,
          wikipedia: draft.wikipedia,
          movieGlossary: draft.movieGlossary,
          customDictionary: draft.customDictionary,
          dictionary: draft.dictionary,
        }
      : { ...draft, agentAuto: saved.agentAuto };
    // Do not resend the dictionary for an unrelated settings change.
    const parsed = SubtitleTranslationAdminSchema.safeParse({
      ...value,
      dictionary:
        draft.dictionary === saved.dictionary ? undefined : draft.dictionary,
    });
    if (!parsed.success) {
      setError(t("Check your subtitle settings and try again."));
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await api.saveSubtitleTranslation(parsed.data);
      setSaved(result);
      setDraft(result);
      setJustSaved(true);
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setSaving(false);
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
            <h2 id="subtitle-translation-title">
              {t("AI subtitle translation")}
            </h2>
            {draft ? (
              <label className="subtitle-switch">
                {draft.enabled ? t("Enabled") : t("Off")}
                <input
                  className="connection-switch"
                  type="checkbox"
                  aria-label={t("Translate missing subtitles")}
                  checked={draft.enabled}
                  disabled={busy}
                  onChange={(event) =>
                    change({ enabled: event.target.checked })
                  }
                />
              </label>
            ) : (
              <AdminStatus>
                {error ? t("Unavailable") : t("Loading…")}
              </AdminStatus>
            )}
          </div>
          <p>
            {t(
              "Translate an existing text track when your preferred subtitle language is missing.",
            )}{" "}
            {t(
              "The server saves the translated SRT for the next time you watch. You can resume an unfinished translation.",
            )}
          </p>
        </div>
        {draft && (
          <>
            <fieldset disabled={busy}>
              <legend>{t("Translation engine")}</legend>
              <div className="subtitle-engines">
                <label>
                  <AdminIcon name="devices" />
                  <span>
                    {t("Dedicated local Ollama")}
                    <small id="subtitle-local-note">
                      {t("Runs on your home server")}
                    </small>
                  </span>
                  <input
                    type="radio"
                    name="subtitle-engine"
                    aria-label={t("Dedicated local Ollama")}
                    aria-describedby="subtitle-local-note"
                    checked={!agent}
                    onChange={() => change({ engine: "ollama" })}
                  />
                </label>
                <label>
                  <AdminIcon name="agent" />
                  <span>
                    {t("Same as global agent")}
                    <small id="subtitle-agent-note">
                      {describeAgent(t, globalAgent)}
                    </small>
                  </span>
                  <input
                    type="radio"
                    name="subtitle-engine"
                    aria-label={t("Same as global agent")}
                    aria-describedby="subtitle-agent-note"
                    checked={agent}
                    onChange={() => change({ engine: "agent" })}
                  />
                </label>
              </div>
            </fieldset>
            <div className="subtitle-fields">
              {!agent && (
                <label className="field">
                  <span>{t("Ollama model")}</span>
                  <input
                    type="text"
                    autoComplete="off"
                    disabled={busy}
                    maxLength={160}
                    list="subtitle-local-models"
                    placeholder={t("Use configured Ollama model")}
                    value={draft.model}
                    aria-invalid={!!invalidModel}
                    aria-describedby={
                      invalidModel ? "subtitle-model-error" : undefined
                    }
                    onChange={(event) => change({ model: event.target.value })}
                  />
                  <datalist id="subtitle-local-models">
                    {models.map((model) => (
                      <option key={model} value={model} />
                    ))}
                  </datalist>
                </label>
              )}
              <fieldset
                disabled={busy}
                className={agent ? "subtitle-agent-start" : undefined}
              >
                <legend>{t("Start translation")}</legend>
                <div className="subtitle-start">
                  <label>
                    <input
                      type="radio"
                      name="subtitle-start"
                      checked={!manual}
                      onChange={() => setManual(false)}
                    />
                    {t("Auto")}
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="subtitle-start"
                      checked={!!manual}
                      onChange={() => setManual(true)}
                    />
                    {t("Manual")}
                  </label>
                </div>
              </fieldset>
              <label className="field">
                <span>{t("Lines per batch")}</span>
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
              <>
                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={!!draft.translateDuringTranscription}
                    onChange={(event) =>
                      change({
                        translateDuringTranscription: event.target.checked,
                      })
                    }
                  />
                  {t(
                    "Translate during transcription using the title’s preferred subtitle language",
                  )}
                </label>
                <SubtitleFeatures
                  api={api}
                  draft={draft}
                  useContext={useContext}
                  change={change}
                  busy={busy}
                  setReading={setReading}
                />
              </>
            )}
            {invalidModel && (
              <div role="alert" id="subtitle-model-error">
                {t("Use a local model name or leave the field blank.")}
              </div>
            )}
            <div className="subtitle-help">
              <AdminIcon name="bolt" />
              <div>
                {agent && unavailable && (
                  <strong role="status">
                    {t(
                      "Connect an API or CLI under AI agent above to use this engine.",
                    )}
                  </strong>
                )}
                {manual
                  ? t("Use the yellow bolt in the player’s Subtitles menu.")
                  : t(
                      "Starts automatically if your preferred subtitles are missing.",
                    )}{" "}
                {agent
                  ? t(
                      "Your provider may charge for translating the entire subtitle track even if you only watch a few seconds.",
                    )
                  : t(
                      "With subtitles off, use the bolt to translate into the primary audio language.",
                    )}
                <span id="subtitle-batch-hint">
                  {t("Smaller batches can show the first lines sooner.")}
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
                {t("Retry")}
              </button>
            )}
          </div>
        )}
        {draft && (
          <div className="subtitle-actions">
            <span role="status">
              {dirty ? (
                <AdminStatus tone="warning">{t("Unsaved changes")}</AdminStatus>
              ) : justSaved ? (
                <AdminStatus tone="success">{t("Settings saved")}</AdminStatus>
              ) : (
                <AdminIcon name="profiles" />
              )}
              {t("All profiles · Applies on next playback")}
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
                {t("Discard")}
              </button>
            )}
            <button
              className="button button--primary"
              type="submit"
              disabled={busy || !dirty || !!invalidModel}
            >
              {reading
                ? t("Reading CSV…")
                : saving
                  ? t("Saving…")
                  : t("Save subtitle settings")}
            </button>
          </div>
        )}
      </form>
      <TranscriptionSetupPanel api={api} />
    </section>
  );
}
