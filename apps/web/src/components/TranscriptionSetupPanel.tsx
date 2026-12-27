import { AdminIcon } from "./AdminUI";
import { DownloadConfirmation } from "./DownloadConfirmation";
import { useTranslation } from "../i18n";
import { useEffect, useState } from "react";
import type { TranscriptionSetup } from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { SpeechModelPanel, type ModelState } from "./SpeechModelPanel";

export function TranscriptionSetupPanel({ api }: { api: StreamerApi }) {
  const t = useTranslation();
  const [status, setStatus] = useState<TranscriptionSetup>();
  const [error, setError] = useState(false);
  const [starting, setStarting] = useState<
    "install" | "update" | "remove" | null
  >(null);
  const [confirm, setConfirm] = useState<"update" | "remove" | null>(null);
  const [actionFailed, setActionFailed] = useState(false);
  useEffect(() => {
    if (!api.getTranscriptionSetup || starting || error) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const next = await api.getTranscriptionSetup!();
        if (!active) return;
        setStatus(next);
        setError(false);
        if (["downloading", "verifying", "installing"].includes(next.state))
          timer = setTimeout(() => void refresh(), 1000);
      } catch {
        if (active) setError(true);
      }
    };
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, starting, error]);

  const prepare = async (
    action: "install" | "update" | "remove" = "install",
  ) => {
    setConfirm(null);
    setActionFailed(false);
    setStarting(action);
    setError(false);
    try {
      setStatus(
        action === "remove"
          ? await api.removeTranscriptionModel!()
          : await api.prepareTranscription!(action === "update"),
      );
    } catch {
      if (action === "install") setError(true);
      else setActionFailed(true);
    } finally {
      setStarting(null);
    }
  };
  if (!api.getTranscriptionSetup || !api.prepareTranscription) return null;
  const ready = status?.ready;
  const failed = status?.state === "error";
  const pending =
    starting ||
    (!!status &&
      ["downloading", "installing", "verifying"].includes(status.state));
  const downloading = status?.state === "downloading";
  let state: ModelState;
  if (error) {
    state = {
      phase: "offline",
      message: t("Could not reach the server."),
      retry: () => setError(false),
    };
  } else if (!status || starting === "remove") {
    state = { phase: "loading" };
  } else if (!status.supported) {
    state = {
      phase: "unavailable",
      message: t("Requires a Windows or Linux x64 server."),
    };
  } else if (pending) {
    state = {
      phase: "transfer",
      heading:
        status.state === "installing"
          ? t("Installing faster-whisper…")
          : status.state === "verifying"
            ? t("Checking the model…")
            : t("Downloading faster-whisper…"),
      verifying: status.state === "verifying",
      total: starting === "update" ? status.modelBytes : status.totalBytes,
      received: downloading ? status.receivedBytes : undefined,
    };
  } else if (ready) {
    state = { phase: "ready" };
  } else {
    state = {
      phase: failed ? "failed" : "idle",
      error: failed
        ? t(
            "Setup failed. Check the server connection and free space, then retry.",
          )
        : undefined,
      downloads: [
        {
          action: t("Download the multilingual Small model"),
          bytes: status.modelBytes,
        },
        {
          action: t("Download the faster-whisper runtime"),
          bytes: status.totalBytes - status.modelBytes,
        },
      ],
      enable: () => void prepare(),
    };
  }
  const update = t("Update Faster-whisper Small");
  const remove = t("Delete Faster-whisper Small");
  return (
    <SpeechModelPanel kind="transcription" state={state}>
      {!pending &&
        !error &&
        status?.supported &&
        (ready || status.installed) && (
          <>
            <div className="speech-model__tools">
              {ready && (
                <button
                  className="button button--ghost"
                  type="button"
                  aria-label={update}
                  title={t(
                    "Download the supported Faster-whisper Small model again",
                  )}
                  onClick={() => setConfirm("update")}
                >
                  <AdminIcon name="updates" />
                </button>
              )}
              {api.removeTranscriptionModel && (
                <button
                  className="button button--ghost admin-danger-button"
                  type="button"
                  aria-label={remove}
                  title={remove}
                  onClick={() => setConfirm("remove")}
                >
                  <AdminIcon name="trash" />
                </button>
              )}
            </div>
            {actionFailed ? (
              <p role="alert">
                {t(
                  "Could not change the transcription model. Wait for any active transcription to finish and try again.",
                )}
              </p>
            ) : (
              status.updateFailed && (
                <p role="alert">
                  {t("Update failed. The previous model is still installed.")}
                </p>
              )
            )}
            {confirm === "update" && ready && (
              <DownloadConfirmation
                downloads={[
                  {
                    action: t(
                      "Download the supported Faster-whisper Small model again",
                    ),
                    bytes: status.modelBytes,
                  },
                ]}
                note={t(
                  "New transcriptions pause during the update. The current model stays in place until the download is verified.",
                )}
                onDecision={(ok) => {
                  if (ok) void prepare("update");
                  else setConfirm(null);
                }}
              />
            )}
            {confirm === "remove" && (
              <div role="group" aria-label={t("Confirm model deletion")}>
                <p>
                  {t(
                    "Delete the transcription model and its runtime? Saved subtitles and voice search will still work.",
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
                    onClick={() => void prepare("remove")}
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
