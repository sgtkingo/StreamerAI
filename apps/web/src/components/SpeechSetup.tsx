import { useTranslation } from "../i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { safeErrorMessage, type StreamerApi } from "../api/client";
import { AdminIcon } from "./AdminUI";
import { DownloadConfirmation } from "./DownloadConfirmation";
import { SpeechModelPanel, type ModelState } from "./SpeechModelPanel";

export function SpeechSetup({ api }: { api: StreamerApi }) {
  const t = useTranslation();
  const [status, setStatus] = useState<Awaited<
    ReturnType<NonNullable<StreamerApi["getSpeechSetup"]>>
  > | null>(null);
  const [confirm, setConfirm] = useState<"update" | "remove" | null>(null);
  const [busy, setBusy] = useState<"install" | "update" | "remove" | null>(
      null,
    ),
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
  const pending = !!busy || status?.downloading === true;
  const ready = status?.ready === true;
  const failed = !pending && !ready && !!(error || status?.error);
  const download = status?.download;
  const starting = busy && !status?.downloading;
  const verifying = pending && !starting && download?.state === "verifying";
  const connecting = pending && (starting || download?.state === "connecting");
  const received = starting ? 0 : (download?.receivedBytes ?? 0);
  const total = download?.totalBytes || status?.modelBytes || 190085487;
  const heading = verifying
    ? t("Verifying speech model…")
    : connecting
      ? t("Connecting to download…")
      : t("Downloading speech model…");
  const enable = (mode: "install" | "update" | "remove" = "install") => {
    if (busy || status?.downloading) return;
    clearTimerRef.current();
    generation.current++;
    const operation = ++action.current;
    setBusy(mode);
    setError("");
    void (
      mode === "remove"
        ? api.removeSpeechModel!()
        : api.prepareSpeech!(mode === "update")
    )
      .then(() => {
        if (mounted.current && operation === action.current)
          return refreshRef.current();
      })
      .catch((reason) => {
        if (mounted.current && operation === action.current)
          setError(safeErrorMessage(reason));
      })
      .finally(() => {
        if (mounted.current && operation === action.current) setBusy(null);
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
  } else if (busy === "remove") {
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
      message: t("Update your home server before you set up voice search."),
    };
  } else {
    state = {
      phase: failed ? "failed" : "idle",
      error: failed
        ? error ||
          t(
            "The download didn’t finish. Check your server’s internet connection and free disk space, then try again.",
          )
        : undefined,
      downloads: [
        {
          action: t("Download the multilingual Whisper Small model"),
          bytes: total,
        },
      ],
      enable,
    };
  }
  const manage = !pending && !fetchError && (ready || status?.installed);
  const updateLabel = t("Update Whisper Small");
  const removeLabel = t("Delete Whisper Small");
  return (
    <SpeechModelPanel kind="search" state={state}>
      {manage && (
        <>
          {ready && (error || status?.error === "SPEECH_UPDATE_FAILED") && (
            <p role="alert">
              {error ||
                t("Update failed. The previous model is still installed.")}
            </p>
          )}
          <div className="speech-model__tools">
            {ready && (
              <button
                className="button button--ghost"
                type="button"
                aria-label={updateLabel}
                title={t("Download the supported Whisper Small model again")}
                onClick={() => setConfirm("update")}
              >
                <AdminIcon name="updates" />
              </button>
            )}
            {api.removeSpeechModel && (
              <button
                className="button button--ghost admin-danger-button"
                type="button"
                aria-label={removeLabel}
                title={t("Delete the voice search model from this server")}
                onClick={() => setConfirm("remove")}
              >
                <AdminIcon name="trash" />
              </button>
            )}
          </div>
          {confirm === "update" && ready && (
            <DownloadConfirmation
              downloads={[
                {
                  action: t(
                    "Download the Whisper Small version supported by this server",
                  ),
                  bytes: total,
                },
              ]}
              note={t(
                "Voice search pauses during the update. The current model is replaced only after the download is verified.",
              )}
              onDecision={(ok) => {
                setConfirm(null);
                if (ok) enable("update");
              }}
            />
          )}
          {confirm === "remove" && (
            <div role="group" aria-label={t("Confirm model deletion")}>
              <p>
                {t(
                  "Delete Whisper Small? Voice search will stop on all paired devices until you download it again. Subtitle transcription will still work.",
                )}
              </p>
              <div className="speech-model__tools">
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => setConfirm(null)}
                >
                  {t("Cancel")}
                </button>
                <button
                  type="button"
                  className="button button--ghost admin-danger-button"
                  onClick={() => {
                    setConfirm(null);
                    enable("remove");
                  }}
                >
                  {t("Delete model")}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </SpeechModelPanel>
  );
}
