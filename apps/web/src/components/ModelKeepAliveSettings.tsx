import { type Translate, useTranslation } from "../i18n";
import { useEffect, useId, useState } from "react";
import {
  DEFAULT_MODEL_KEEP_ALIVE_MINUTES,
  MODEL_KEEP_ALIVE_MINUTES,
  type ModelKeepAlive,
} from "@streamer-ai/contracts";
import { RestoreIcon } from "./RestoreIcon";
import { safeErrorMessage, type StreamerApi } from "../api/client";

function duration(t: Translate, minutes: number) {
  if (minutes >= 60)
    return minutes === 60 ? t("1 hour") : t("{0} hours", minutes / 60);
  return minutes === 1 ? t("1 minute") : t("{0} minutes", minutes);
}

export function useModelKeepAlive(api: StreamerApi, enabled: boolean) {
  const [saved, setSaved] = useState<ModelKeepAlive | null>(null);
  const [minutes, setMinutes] = useState<ModelKeepAlive["minutes"]>(
    DEFAULT_MODEL_KEEP_ALIVE_MINUTES,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || !api.getModelKeepAlive) return;
    let active = true;
    setError("");
    void api.getModelKeepAlive().then(
      (value) => {
        if (!active) return;
        setSaved(value);
        setMinutes(value.minutes);
      },
      (reason) => {
        if (active) setError(safeErrorMessage(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [api, attempt, enabled]);

  const dirty = enabled && !!saved && saved.minutes !== minutes;

  async function save() {
    if (!dirty) return true;
    if (busy || !api.saveModelKeepAlive) return false;
    setBusy(true);
    setError("");
    try {
      const result = await api.saveModelKeepAlive({ minutes });
      setSaved(result);
      setMinutes(result.minutes);
      return true;
    } catch (reason) {
      setError(safeErrorMessage(reason));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return {
    visible: enabled && !!api.getModelKeepAlive && !!api.saveModelKeepAlive,
    saved,
    minutes,
    dirty,
    busy,
    error,
    save,
    retry: () => setAttempt((n) => n + 1),
    change: (value: ModelKeepAlive["minutes"]) => {
      setMinutes(value);
      setError("");
    },
  };
}

export function ModelKeepAliveSettings({
  timer,
  provider,
  disabled,
}: {
  timer: ReturnType<typeof useModelKeepAlive>;
  provider: "builtin" | "ollama" | null;
  disabled: boolean;
}) {
  const t = useTranslation();
  const id = useId();
  const { saved, minutes, error, change } = timer;
  const busy = timer.busy || disabled;
  if (!timer.visible) return null;
  return (
    <div
      className="agent-backend__effort agent-backend__keep-alive"
      aria-disabled={!provider}
      title={t(
        "Choose how long llama.cpp or Ollama keeps the model in memory after the last request.",
      )}
    >
      <label htmlFor={id}>
        {t("Sleep timer")}{" "}
        <strong>{provider && saved ? duration(t, minutes) : "—"}</strong>
      </label>
      <input
        id={id}
        type="range"
        min={0}
        step={1}
        max={MODEL_KEEP_ALIVE_MINUTES.length - 1}
        value={MODEL_KEEP_ALIVE_MINUTES.indexOf(minutes)}
        aria-label={t("Sleep timer")}
        aria-valuetext={duration(t, minutes)}
        aria-describedby={id + "-description"}
        disabled={!provider || !saved || busy}
        onChange={(event) => {
          change(MODEL_KEEP_ALIVE_MINUTES[Number(event.target.value)]!);
        }}
      />
      <div className="agent-backend__range-labels">
        <span>{t("1 min")}</span>
        <span>{t("4 hours")}</span>
      </div>
      <p id={id + "-description"}>
        {provider
          ? t(
              "A longer timer makes follow-up questions faster but keeps memory in use for longer. This applies to all local profiles.",
            )
          : t("The sleep timer works with llama.cpp and Ollama only.")}
        {provider === "ollama" &&
          " " + t("Ollama uses the new timer from your next request.")}
      </p>
      <div className="agent-backend__card-actions">
        <button
          type="button"
          className="text-button agent-restore"
          title={t(
            "Keep the model loaded for 15 minutes after the last request.",
          )}
          disabled={
            !provider ||
            !saved ||
            busy ||
            minutes === DEFAULT_MODEL_KEEP_ALIVE_MINUTES
          }
          onClick={() => change(DEFAULT_MODEL_KEEP_ALIVE_MINUTES)}
        >
          <RestoreIcon /> {t("Restore default")}
        </button>
      </div>
      {error && (
        <p role="alert">
          {error}{" "}
          {!saved && (
            <button type="button" className="text-button" onClick={timer.retry}>
              {t("Try again")}
            </button>
          )}
        </p>
      )}
      <span className="settings-note" role="status">
        {timer.busy
          ? t("Saving…")
          : !saved && !error
            ? t("Loading sleep timer…")
            : timer.dirty && provider
              ? t("Unsaved sleep timer")
              : ""}
      </span>
    </div>
  );
}
