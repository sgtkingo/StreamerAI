import { useEffect, useState } from "react";
import type { TranscriptionSetup } from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { AdminIcon, AdminStatus } from "./AdminUI";
import { DownloadConfirmation } from "./DownloadConfirmation";

const mb = (bytes: number) => Math.round(bytes / 1e6) + " MB";

export function TranscriptionSetupPanel({ api }: { api: StreamerApi }) {
  const [status, setStatus] = useState<TranscriptionSetup>();
  const [confirm, setConfirm] = useState(false);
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
  return (
    <section className="harness-settings" aria-labelledby="whisper-title">
      <div className="harness-settings__header">
        <h3 id="whisper-title">Whisper audio transcription</h3>
        <AdminStatus
          tone={
            ready
              ? "success"
              : error || failed
                ? "danger"
                : pending
                  ? "warning"
                  : "neutral"
          }
        >
          {error || failed
            ? "Needs attention"
            : ready
              ? "Ready"
              : pending
                ? "Setting up"
                : !status
                  ? "Loading…"
                  : status.supported
                    ? "Not enabled"
                    : "Unavailable"}
        </AdminStatus>
      </div>
      <p className="settings-note">
        When subtitles are missing, use the teal lightning bolt in the player's
        Subtitles menu. Faster-whisper generates captions in the language of the
        selected audio. It runs locally, even when translation is off.
      </p>
      <div
        className={`speech-setup__panel${ready ? " is-ready" : failed ? " is-error" : ""}`}
      >
        {error ? (
          <p role="alert">
            Could not reach the server.{" "}
            <button
              className="text-button"
              type="button"
              onClick={() => setError(false)}
            >
              Try again
            </button>
          </p>
        ) : !status ? (
          <span>Checking server…</span>
        ) : !status.supported ? (
          <p>Requires a Windows or Linux x64 server.</p>
        ) : pending ? (
          <>
            <div className="speech-setup__progress-heading">
              <strong role="status">
                {status.state === "installing"
                  ? "Installing faster-whisper…"
                  : status.state === "verifying"
                    ? "Checking the model…"
                    : "Downloading faster-whisper…"}
              </strong>
              {downloading && (
                <span>
                  {Math.floor((100 * status.receivedBytes) / status.totalBytes)}
                  %
                </span>
              )}
            </div>
            <progress
              className="speech-setup__progress"
              aria-label="Transcription download"
              max={status.totalBytes}
              value={downloading ? status.receivedBytes : undefined}
            />
            {downloading && (
              <span>
                {mb(status.receivedBytes)} / {mb(status.totalBytes)}
              </span>
            )}
            <p>You can leave this page while setup finishes.</p>
          </>
        ) : ready ? (
          <div className="speech-setup__ready">
            <AdminIcon name="check" />
            <div>
              <strong>Faster-whisper Small is ready</strong>
              <p>
                Available on all paired devices. Captions are kept only during
                playback.
              </p>
            </div>
          </div>
        ) : (
          <>
            {failed && (
              <p role="alert">
                Setup failed. Check the server connection and free space, then
                retry.
              </p>
            )}
            <strong>One-time download · {mb(status.totalBytes)}</strong>
            <p>
              The multilingual Small model and its own runtime are separate from
              Voice search.
            </p>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setConfirm(true)}
            >
              <AdminIcon name="download" />
              {failed
                ? "Retry transcription setup"
                : "Enable audio transcription"}
            </button>
            {confirm && (
              <DownloadConfirmation
                downloads={[
                  {
                    action: "Download the multilingual Small model",
                    bytes: status.modelBytes,
                  },
                  {
                    action: "Download the faster-whisper runtime",
                    bytes: status.totalBytes - status.modelBytes,
                  },
                ]}
                note="The home server downloads these files once for all paired devices. No audio is sent to a cloud service."
                onDecision={(accepted) => {
                  setConfirm(false);
                  if (accepted) void prepare();
                }}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}
