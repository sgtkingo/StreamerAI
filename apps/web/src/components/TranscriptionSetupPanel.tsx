import { useTranslation } from "../i18n";
import { useEffect, useState } from "react";
import type { TranscriptionSetup } from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { SpeechModelPanel, type ModelState } from "./SpeechModelPanel";

export function TranscriptionSetupPanel({ api }: { api: StreamerApi }) {
  const t = useTranslation();
  const [status, setStatus] = useState<TranscriptionSetup>();
  const [error, setError] = useState(false);
  const [starting, setStarting] = useState(false);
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

  const prepare = async () => {
    setStarting(true);
    setError(false);
    try {
      setStatus(await api.prepareTranscription!());
    } catch {
      setError(true);
    } finally {
      setStarting(false);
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
  } else if (!status) {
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
      total: status.totalBytes,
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
  return <SpeechModelPanel kind="transcription" state={state} />;
}
