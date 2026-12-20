import { useCallback, useEffect, useRef, useState } from "react";
import { safeErrorMessage, type StreamerApi } from "../api/client";
import { AdminIcon, AdminStatus } from "./AdminUI";
import { DownloadConfirmation } from "./DownloadConfirmation";

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
const remainingTime = (seconds: number) =>
  seconds >= 60
    ? `About ${Math.ceil(seconds / 60)} min left`
    : `About ${Math.max(1, Math.ceil(seconds))} sec left`;

export function SpeechSetup({ api }: { api: StreamerApi }) {
  const [status, setStatus] = useState<Awaited<
    ReturnType<NonNullable<StreamerApi["getSpeechSetup"]>>
  > | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [fetchError, setFetchError] = useState("");
  const [confirming, setConfirming] = useState(false);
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
  const percentage = Math.max(0, Math.min(100, (received / total) * 100));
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
  return (
    <section
      className="profile-page__section speech-setup"
      aria-labelledby="speech-setup-title"
    >
      <div className="speech-setup__header">
        <div className="speech-setup__title">
          <span className="speech-setup__icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
            >
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
            </svg>
          </span>
          <div>
            <h2 id="speech-setup-title">Voice search</h2>
            <p>Say what you’d like to watch. Pause to start the search.</p>
          </div>
        </div>
        <AdminStatus
          tone={
            failed
              ? "danger"
              : ready
                ? "success"
                : pending
                  ? "warning"
                  : "neutral"
          }
        >
          {failed
            ? "Needs attention"
            : ready
              ? "Ready"
              : verifying
                ? "Verifying"
                : pending
                  ? "Setting up"
                  : "Not enabled"}
        </AdminStatus>
      </div>
      <p className="speech-setup__description">
        Your home server turns your speech into text, then deletes the
        recording.
      </p>
      <div
        className={`speech-setup__panel${ready ? " is-ready" : ""}${failed ? " is-error" : ""}`}
      >
        {pending ? (
          <>
            <div className="speech-setup__progress-heading">
              <strong role="status">{heading}</strong>
              <span className="speech-setup__percentage">
                {download && !connecting ? `${Math.floor(percentage)}%` : ""}
              </span>
            </div>
            <progress
              className="speech-setup__progress"
              aria-label="Speech model download"
              max={100}
              value={download && !connecting ? percentage : undefined}
            />
            <div className="speech-setup__transfer">
              <span>
                {megabytes(received)}{" "}
                <span className="speech-setup__muted">
                  / {megabytes(total)}
                </span>
              </span>
              <span>
                {verifying
                  ? "Checking model integrity"
                  : !connecting && download?.bytesPerSecond
                    ? `${megabytes(download.bytesPerSecond)}/s`
                    : "Preparing on your home server"}
              </span>
            </div>
            {download?.remainingSeconds != null &&
              !verifying &&
              !connecting && (
                <p className="speech-setup__eta">
                  {remainingTime(download.remainingSeconds)}
                </p>
              )}
            <p className="speech-setup__hint">
              You can leave this page. Your home server will finish setting up
              voice search.
            </p>
          </>
        ) : ready ? (
          <div className="speech-setup__ready">
            <AdminIcon name="check" />
            <div>
              <strong role="status">
                Ready for voice search on your paired devices.
              </strong>
              <p>
                Choose the microphone next to Enter and say what you’re looking
                for. Search starts when you pause.
              </p>
            </div>
          </div>
        ) : (
          <>
            <strong>
              {failed
                ? "Let's try that download again"
                : "Turn on voice search for your household"}
            </strong>
            <p>
              {status && !status.runtime
                ? "Update your home server before you set up voice search."
                : `Download the multilingual speech model once (${megabytes(total)}). All your paired devices can use it.`}
            </p>
            {failed && (
              <p role="alert">
                {error ||
                  "The download didn’t finish. Check your server’s internet connection and free disk space, then try again."}
              </p>
            )}
            {confirming && (
              <DownloadConfirmation
                downloads={[
                  {
                    action: "Download the multilingual speech model",
                    bytes: total,
                  },
                ]}
                note="All paired devices will be able to use voice search on this server."
                onDecision={(accepted) => {
                  setConfirming(false);
                  if (accepted) enable();
                }}
              />
            )}
            <button
              type="button"
              className="button button--secondary"
              disabled={!status?.runtime || busy}
              title="Download a model that turns speech in several languages into text on your home server."
              onClick={() => setConfirming(true)}
            >
              <AdminIcon name="download" />
              {failed ? "Try download again" : "Enable voice search"}
            </button>
          </>
        )}
      </div>
      <div className="speech-setup__facts">
        <span>
          <AdminIcon name="lock" />
          Local processing
        </span>
        <span>
          <AdminIcon name="devices" />
          Shared by your household
        </span>
        <span>
          <AdminIcon name="download" />
          One-time download
        </span>
      </div>
      {fetchError && (
        <p role="alert">
          {fetchError}{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => void refreshRef.current()}
            title="Check whether your server is ready for voice search."
          >
            Try again
          </button>
        </p>
      )}
    </section>
  );
}
