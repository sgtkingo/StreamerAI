import { useEffect, useState } from "react";
import type {
  SubtitleTranslationAdmin,
  SubtitleLookupSettings,
  TranscriptionSetup,
} from "@streamer-ai/contracts";
import type { AgentSelection, StreamerApi } from "../../api/client";
import { useTranslation } from "../../i18n";
import { DownloadConfirmation, downloadSize } from "../DownloadConfirmation";
import { Icon } from "../Icon";

type Speech = Awaited<ReturnType<NonNullable<StreamerApi["getSpeechSetup"]>>>;
type Setup = {
  lookup?: SubtitleLookupSettings;
  agent?: AgentSelection;
  translation?: SubtitleTranslationAdmin;
  configured: boolean;
  transcription?: TranscriptionSetup;
  speech?: Speech;
};

async function loadSetup(api: StreamerApi, profileId: string): Promise<Setup> {
  const optional = async <T,>(read: () => Promise<T> | undefined) => {
    try {
      return await read();
    } catch {
      return undefined;
    }
  };
  const [agent, settings, transcription, speech, lookup] = await Promise.all([
    optional(() => api.getAgentSelection(profileId)),
    optional(() => api.getSubtitleTranslation?.(true)),
    optional(() => api.getTranscriptionSetup?.()),
    optional(() => api.getSpeechSetup?.()),
    optional(() => api.getSubtitleLookup?.()),
  ]);
  if (!settings)
    return { agent, transcription, speech, lookup, configured: false };
  const { configured, dictionary: _dictionary, ...translation } = settings;
  return {
    agent,
    lookup,
    translation,
    transcription,
    speech,
    configured: configured ?? settings.enabled,
  };
}

function isLocal(agent?: AgentSelection) {
  // "local" mode also includes subscription CLIs. Only the built-in server
  // and non-cloud Ollama models get automatic translation on first setup.
  return (
    agent?.mode === "api" &&
    (agent.provider === "builtin" ||
      (agent.provider === "ollama" &&
        !/cloud/i.test(agent.effectiveModel || agent.model || "")))
  );
}

function Choice({
  title,
  description,
  badge,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  description: string;
  badge?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="subtitle-choice">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={title}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      {badge && <span className="subtitle-choice__badge">{badge}</span>}
    </label>
  );
}

export function SubtitleStep({
  api,
  profileId,
  busy,
  setBusy,
  back,
  next,
}: {
  api: StreamerApi;
  profileId: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  back: () => void;
  next: () => void;
}) {
  const t = useTranslation();
  const [setup, setSetup] = useState<Setup>();
  const [lookupEnabled, setLookupEnabled] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [auto, setAuto] = useState(false);
  const [glossary, setGlossary] = useState(false);
  const [transcribe, setTranscribe] = useState(false);
  const [voice, setVoice] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    void loadSetup(api, profileId).then((result) => {
      if (!active) return;
      const { agent, translation, configured } = result;
      const local = !!agent?.available && isLocal(agent);
      const dedicated = !!translation && translation.engine !== "agent";
      setEnabled(configured ? !!translation?.enabled : local);
      setAuto(
        configured
          ? dedicated
            ? !translation?.manualOnly
            : !!translation?.agentAuto
          : local,
      );
      setGlossary(
        translation?.titleContext !== false &&
          translation?.movieGlossary !== false,
      );
      setLookupEnabled(!!result.lookup?.enabled);
      setSetup(result);
    });
    return () => {
      active = false;
    };
  }, [api, profileId, retry]);

  const { translation, agent, transcription, speech } = setup ?? {};
  const dedicated = !!translation && translation.engine !== "agent";
  const canTranslate =
    !!translation &&
    !!api.saveSubtitleTranslation &&
    (dedicated ||
      (!!agent?.available &&
        agent.mode !== "disabled" &&
        agent.mode !== "mcp"));
  const local = dedicated || isLocal(agent);
  const model = dedicated
    ? translation.model || "Ollama"
    : agent?.effectiveModel || agent?.model || agent?.provider;
  const transcribing =
    !!transcription &&
    ["downloading", "verifying", "installing"].includes(transcription.state);
  const canTranscribe = !!(
    transcription?.supported &&
    api.prepareTranscription &&
    !transcription.ready &&
    !transcribing
  );
  const canSpeak = !!(
    speech?.runtime &&
    api.prepareSpeech &&
    !speech.ready &&
    !speech.downloading
  );
  const downloads = [];
  if (transcribe && canTranscribe && transcription)
    downloads.push({
      action: t("Download Faster-whisper Small and its runtime"),
      bytes: transcription.totalBytes,
    });
  if (voice && canSpeak && speech)
    downloads.push({
      action: t("Download the multilingual Whisper Small model"),
      bytes: speech.modelBytes,
    });
  const total = downloads.reduce((sum, d) => sum + d.bytes, 0);

  async function save() {
    if (busy || !setup) return;
    setBusy(true);
    setConfirm(false);
    setFailure(false);
    try {
      if (
        setup.lookup &&
        api.saveSubtitleLookup &&
        setup.lookup.enabled !== lookupEnabled
      ) {
        const lookup = await api.saveSubtitleLookup({
          ...setup.lookup,
          enabled: lookupEnabled,
        });
        setSetup((prev) => prev && { ...prev, lookup });
      }
      if (canTranslate && translation && api.saveSubtitleTranslation) {
        const oldAuto = dedicated
          ? !translation.manualOnly
          : !!translation.agentAuto;
        const oldGlossary =
          translation.titleContext !== false &&
          translation.movieGlossary !== false;
        const updated: SubtitleTranslationAdmin = { ...translation, enabled };
        if (enabled && (auto !== oldAuto || !setup.configured)) {
          if (dedicated) updated.manualOnly = !auto;
          else updated.agentAuto = auto;
        }
        if (enabled && (glossary !== oldGlossary || !setup.configured)) {
          updated.movieGlossary = glossary;
          if (glossary) updated.titleContext = true;
          else if (!setup.configured) updated.titleContext = false;
        }
        // Persist an explicit opt-out even when the server default is off.
        if (
          (!setup.configured && local) ||
          enabled !== translation.enabled ||
          (enabled && (auto !== oldAuto || glossary !== oldGlossary))
        ) {
          await api.saveSubtitleTranslation(updated);
          setSetup(
            (prev) =>
              prev && { ...prev, translation: updated, configured: true },
          );
        }
      }
      // Both prepare endpoints acknowledge the job before the server downloads
      // the files. Never repeat a successful request if the other one fails.
      const started = await Promise.allSettled([
        transcribe && canTranscribe
          ? api.prepareTranscription!().then((status) => {
              setTranscribe(false);
              setSetup((prev) => prev && { ...prev, transcription: status });
            })
          : undefined,
        voice && canSpeak
          ? api.prepareSpeech!().then((status) => {
              setVoice(false);
              setSetup(
                (prev) =>
                  prev && {
                    ...prev,
                    speech: {
                      ...speech!,
                      ready: status.ready,
                      downloading: !status.ready,
                    },
                  },
              );
            })
          : undefined,
      ]);
      if (started.some((r) => r.status === "rejected")) setFailure(true);
      else next();
    } catch {
      setFailure(true);
    } finally {
      setBusy(false);
    }
  }
  const unavailable =
    setup &&
    ((api.getSubtitleLookup && !setup.lookup) ||
      !translation ||
      !transcription ||
      !speech ||
      !agent);
  return (
    <>
      <div className="step-copy">
        <p className="eyebrow">{t("Shared by every profile")}</p>
        <h1 tabIndex={-1}>{t("AI subtitles and voice search")}</h1>
        <p className="step-lead">
          {t(
            "Choose what your household can use. You can change these settings later in Administration.",
          )}
        </p>
        {!setup ? (
          <p role="status">{t("Checking…")}</p>
        ) : (
          <>
            <fieldset
              className="subtitle-choices"
              disabled={busy}
              aria-label={t("Subtitles and voice")}
            >
              {api.getSubtitleLookup && (
                <Choice
                  title={t("Automatically find subtitles")}
                  checked={lookupEnabled}
                  disabled={!setup.lookup || !api.saveSubtitleLookup}
                  onChange={setLookupEnabled}
                  description={t(
                    "If the video lacks full subtitles in your preferred language, your server searches connected subtitle services. These services may receive the title, year, episode and requested language, even for local files.",
                  )}
                />
              )}
              <Choice
                title={t("Translate missing subtitles")}
                checked={enabled && canTranslate}
                disabled={!canTranslate}
                onChange={setEnabled}
                description={
                  canTranslate
                    ? t(
                        "Use {0} to translate an existing subtitle track. No extra model is needed.",
                        model ?? "",
                      )
                    : t(
                        "Choose an available AI agent in the previous step to translate subtitles.",
                      )
                }
              />
              {canTranslate && (
                <>
                  {!local && (
                    <p className="subtitle-choices__warning">
                      {t(
                        "Your provider may charge for translating the entire subtitle track even if you only watch a few seconds.",
                      )}
                    </p>
                  )}
                  {enabled && (
                    <div className="subtitle-choices__translation">
                      <label>
                        {t("Start translation")}
                        <select
                          value={auto ? "auto" : "manual"}
                          onChange={(event) =>
                            setAuto(event.target.value === "auto")
                          }
                        >
                          <option value="auto">{t("Auto")}</option>
                          <option value="manual">{t("Manual")}</option>
                        </select>
                      </label>
                      <small>
                        {auto
                          ? t(
                              "Starts automatically if your preferred subtitles are missing.",
                            )
                          : t(
                              "Use the yellow bolt in the player’s Subtitles menu.",
                            )}
                      </small>
                      <Choice
                        title={t("Offline movie glossary")}
                        description={t(
                          "Use the built-in dictionaries for names and terms. The agent also receives the title, year and synopsis when available.",
                        )}
                        checked={glossary}
                        onChange={setGlossary}
                      />
                    </div>
                  )}
                </>
              )}
              <Choice
                title={t("Whisper audio transcription")}
                description={t(
                  "Create subtitles from the soundtrack on your server with Faster-whisper Small.",
                )}
                checked={!!transcription?.ready || transcribing || transcribe}
                disabled={!canTranscribe}
                onChange={setTranscribe}
                badge={
                  transcription?.ready
                    ? t("Installed")
                    : transcribing
                      ? t("Downloading…")
                      : canTranscribe
                        ? downloadSize(transcription!.totalBytes)
                        : t("Unavailable")
                }
              />
              <Choice
                title={t("Voice search")}
                description={t(
                  "Search by speaking. Whisper Small processes your voice on this server.",
                )}
                checked={!!speech?.ready || !!speech?.downloading || voice}
                disabled={!canSpeak}
                onChange={setVoice}
                badge={
                  speech?.ready
                    ? t("Installed")
                    : speech?.downloading
                      ? t("Downloading…")
                      : canSpeak
                        ? downloadSize(speech!.modelBytes)
                        : t("Unavailable")
                }
              />
            </fieldset>
            {downloads.length > 0 && (
              <p role="status" className="subtitle-choices__total">
                <Icon name="download" size={16} /> {t("Total download")} ·{" "}
                {downloadSize(total)}
              </p>
            )}
            {unavailable && (
              <p className="inline-message" role="status">
                {t("Some options couldn’t be checked. You can still continue.")}{" "}
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    setSetup(undefined);
                    setRetry((n) => n + 1);
                  }}
                >
                  {t("Try again")}
                </button>
              </p>
            )}
            {failure && (
              <p role="alert" className="inline-message inline-message--error">
                {t(
                  "Setup didn’t finish. Try again or skip this step and check Administration → Agent.",
                )}
              </p>
            )}
          </>
        )}
      </div>
      <div className="step-actions">
        <button
          type="button"
          className="button button--ghost"
          disabled={busy}
          onClick={back}
        >
          {t("Back")}
        </button>
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={next}
        >
          {t("Skip")}
        </button>
        {setup && (
          <button
            type="button"
            className="button button--primary"
            disabled={busy}
            onClick={() => (downloads.length ? setConfirm(true) : void save())}
          >
            {busy ? t("Saving…") : t("Continue")} <Icon name="forward" />
          </button>
        )}
      </div>
      {confirm && (
        <DownloadConfirmation
          downloads={downloads}
          note={t(
            "Downloads run in the background. You can continue setup and check progress in Administration → Agent.",
          )}
          onDecision={(ok) => {
            if (ok) void save();
            else setConfirm(false);
          }}
        />
      )}
    </>
  );
}
