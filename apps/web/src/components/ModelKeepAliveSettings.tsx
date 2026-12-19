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
  provider: "builtin" | "ollama";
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
    <div className="agent-backend__effort agent-backend__keep-alive">
      <label htmlFor={id}>
        Keep model loaded <strong>{saved ? duration(minutes) : "—"}</strong>
      </label>
      <input
        id={id}
        type="range"
        min={0}
        step={1}
        max={MODEL_KEEP_ALIVE_MINUTES.length - 1}
        value={MODEL_KEEP_ALIVE_MINUTES.indexOf(minutes)}
        aria-label="Keep model loaded"
        aria-valuetext={duration(minutes)}
        aria-describedby={id + "-description"}
        disabled={!saved || busy}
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
        A longer idle time speeds up follow-ups and keeps RAM or VRAM reserved
        for longer. Applies to StreamerAI Inference and Ollama for all profiles.
        {provider === "ollama" &&
          " Ollama applies changes on the next request."}
      </p>
      <div className="agent-backend__card-actions">
        <button
          type="button"
          className="button button--ghost"
          disabled={!saved || busy || saved.minutes === minutes}
          onClick={() => void save(minutes)}
        >
          Save idle time
        </button>
        <button
          type="button"
          className="text-button"
          disabled={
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
