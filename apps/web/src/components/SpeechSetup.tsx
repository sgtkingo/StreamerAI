import { useCallback, useEffect, useRef, useState } from "react";
import { safeErrorMessage, type StreamerApi } from "../api/client";
import { SpeechModelPanel, type ModelState } from "./SpeechModelPanel";

export function SpeechSetup({ api }: { api: StreamerApi }) {
  const [status, setStatus] = useState<Awaited<
    ReturnType<NonNullable<StreamerApi["getSpeechSetup"]>>
  > | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [fetchError, setFetchError] = useState("");
  const generation = useRef(0),
    mounted = useRef(false);
  const action = useRef(0);
  const invalidateRequests = useCallback(() => {
    generation.current++;
    action.current++;
  }, []);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  const clearTimerRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!api.getSpeechSetup) return;
    mounted.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => clearTimeout(timer);
    const refresh = async () => {
      clear();
      const id = ++generation.current;
      let wait = 30000;
      try {
        const value = await api.getSpeechSetup!();
        if (!mounted.current || id !== generation.current) return;
        setStatus(value);
        setFetchError("");
        wait = value.ready ? 0 : value.downloading ? 1000 : 30000;
      } catch (reason) {
        if (!mounted.current || id !== generation.current) return;
        setFetchError(safeErrorMessage(reason));
      }
      if (wait) timer = setTimeout(() => void refresh(), wait);
    };
    refreshRef.current = refresh;
    clearTimerRef.current = clear;
    const focus = () => {
      void refresh();
    };
    window.addEventListener("focus", focus);
    void refresh();
    return () => {
      mounted.current = false;
      invalidateRequests();
      clear();
      window.removeEventListener("focus", focus);
    };
  }, [api, invalidateRequests]);
  if (!api.getSpeechSetup || !api.prepareSpeech) return null;
  const pending = busy || status?.downloading === true;
  const ready = status?.ready === true;
  const failed = !pending && !ready && !!(error || status?.error);
  const download = status?.download;
  const starting = busy && !status?.downloading;
  const verifying = pending && !starting && download?.state === "verifying";
  const connecting = pending && (starting || download?.state === "connecting");
  const received = starting ? 0 : (download?.receivedBytes ?? 0);
  const total = download?.totalBytes || status?.modelBytes || 190085487;
  const heading = verifying
    ? "Verifying speech model…"
    : connecting
      ? "Connecting to download…"
      : "Downloading speech model…";
  const enable = () => {
    if (busy || status?.downloading) return;
    clearTimerRef.current();
    const id = ++generation.current,
      operation = ++action.current;
    setBusy(true);
    setError("");
    void api.prepareSpeech!()
      .then(() => {
        if (mounted.current && id === generation.current)
          return refreshRef.current();
      })
      .catch((reason) => {
        if (mounted.current && operation === action.current)
          setError(safeErrorMessage(reason));
      })
      .finally(() => {
        if (mounted.current && operation === action.current) setBusy(false);
      });
  };
  let state: ModelState;
  if (fetchError && !busy) {
    state = {
      phase: "offline",
      message: fetchError,
      retry: () => void refreshRef.current(),
    };
  } else if (!status) {
    state = { phase: "loading" };
  } else if (pending) {
    state = {
      phase: "transfer",
      heading,
      verifying,
      total,
      received: download && !connecting ? received : undefined,
      speed: verifying ? null : download?.bytesPerSecond,
      seconds: verifying ? null : download?.remainingSeconds,
    };
  } else if (ready) {
    state = { phase: "ready" };
  } else if (!status.runtime) {
    state = {
      phase: "unavailable",
      message: "Update your home server before you set up voice search.",
    };
  } else {
    state = {
      phase: failed ? "failed" : "idle",
      error: failed
        ? error ||
          "The download didn’t finish. Check your server’s internet connection and free disk space, then try again."
        : undefined,
      downloads: [
        {
          action: "Download the multilingual Whisper Small model",
          bytes: total,
        },
      ],
      enable,
    };
  }
  return <SpeechModelPanel kind="search" state={state} />;
}
