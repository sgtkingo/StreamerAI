import { useEffect, useId, useState } from "react";
import {
  DEFAULT_MODEL_KEEP_ALIVE_MINUTES,
  MODEL_KEEP_ALIVE_MINUTES,
  type ModelKeepAlive,
} from "@streamer-ai/contracts";
import { safeErrorMessage, type StreamerApi } from "../api/client";

function duration(minutes: number) {
  if (minutes >= 60) return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

export function ModelKeepAliveSettings({
  api,
  provider,
}: {
  api: StreamerApi;
  provider: "builtin" | "ollama" | null;
}) {
  const id = useId();
  const [saved, setSaved] = useState<ModelKeepAlive | null>(null);
  const [minutes, setMinutes] = useState<ModelKeepAlive["minutes"]>(
    DEFAULT_MODEL_KEEP_ALIVE_MINUTES,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!api.getModelKeepAlive) return;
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
  }, [api, attempt]);

  if (!api.getModelKeepAlive || !api.saveModelKeepAlive) return null;

  async function save(value: ModelKeepAlive["minutes"]) {
    if (!saved || busy || !api.saveModelKeepAlive) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.saveModelKeepAlive({ minutes: value });
      setSaved(result);
      setMinutes(result.minutes);
      setNotice("Idle time saved.");
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="agent-backend__effort agent-backend__keep-alive"
      aria-disabled={!provider}
      title="Time before llama.cpp or Ollama frees model memory after the last request."
    >
      <label htmlFor={id}>
        Sleep timer{" "}
        <strong>{provider && saved ? duration(minutes) : "—"}</strong>
      </label>
      <input
        id={id}
        type="range"
        min={0}
        step={1}
        max={MODEL_KEEP_ALIVE_MINUTES.length - 1}
        value={MODEL_KEEP_ALIVE_MINUTES.indexOf(minutes)}
        aria-label="Sleep timer"
        aria-valuetext={duration(minutes)}
        aria-describedby={id + "-description"}
        disabled={!provider || !saved || busy}
        onChange={(event) => {
          setMinutes(MODEL_KEEP_ALIVE_MINUTES[Number(event.target.value)]!);
          setNotice("");
          setError("");
        }}
      />
      <div className="agent-backend__range-labels">
        <span>1 min</span>
        <span>4 hours</span>
      </div>
      <p id={id + "-description"}>
        {provider
          ? "Keep model loaded for faster follow-ups. This reserves memory on the server."
          : "Only llama.cpp and Ollama support the sleep timer."}
        {provider === "ollama" &&
          " Ollama applies changes on the next request."}
      </p>
      <div className="agent-backend__card-actions">
        <button
          type="button"
          className="button button--ghost"
          title="Apply this idle time to all local profiles."
          disabled={!provider || !saved || busy || saved.minutes === minutes}
          onClick={() => void save(minutes)}
        >
          Save idle time
        </button>
        <button
          type="button"
          className="text-button"
          title="Keep the model loaded for 15 minutes after the last request."
          disabled={
            !provider ||
            !saved ||
            busy ||
            (saved.minutes === DEFAULT_MODEL_KEEP_ALIVE_MINUTES &&
              minutes === saved.minutes)
          }
          onClick={() => void save(DEFAULT_MODEL_KEEP_ALIVE_MINUTES)}
        >
          Restore default
        </button>
      </div>
      {error && (
        <p role="alert">
          {error}{" "}
          {!saved && (
            <button
              type="button"
              className="text-button"
              onClick={() => setAttempt((n) => n + 1)}
            >
              Try again
            </button>
          )}
        </p>
      )}
      <span className="settings-note" role="status">
        {busy ? "Saving…" : !saved && !error ? "Loading idle time…" : notice}
      </span>
    </div>
  );
}
