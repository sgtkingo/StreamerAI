import { useTranslation } from "../i18n";
import { useState } from "react";
import type { AgentDownload } from "@streamer-ai/contracts";
import { AdminIcon, AdminStatus } from "./AdminUI";
import { DownloadConfirmation, downloadSize } from "./DownloadConfirmation";

const models = {
  search: {
    id: "speech-setup-title",
    title: "Voice search",
    icon: "microphone",
    description:
      "Search by speaking. Your server transcribes your voice locally and deletes the recording.",
    model: "Whisper Small",
    action: "Enable voice search",
    retry: "Try download again",
    progress: "Speech model download",
    readyIcon: "microphone",
    instructions:
      "Use the microphone next to Enter. Search starts when you pause.",
    note: "The multilingual model enables voice search on all paired devices. Recordings stay on your home server.",
  },
  transcription: {
    id: "whisper-title",
    title: "Whisper audio transcription",
    icon: "waveform",
    description:
      "No subtitles? Generate them locally from audio, even when translation is off.",
    model: "Faster-whisper Small",
    action: "Enable audio transcription",
    retry: "Retry transcription setup",
    progress: "Transcription download",
    readyIcon: "bolt",
    instructions:
      "Select the teal bolt in the player’s Subtitles menu. Captions stay in the audio language and last for this playback.",
    note: "The home server downloads these files once for all paired devices. No audio is sent to a cloud service.",
  },
} as const;

export type ModelState =
  | { phase: "loading" | "ready" }
  | { phase: "unavailable"; message: string }
  | { phase: "offline"; message: string; retry: () => void }
  | {
      phase: "idle" | "failed";
      error?: string;
      downloads: AgentDownload[];
      enable: () => void;
    }
  | {
      phase: "transfer";
      heading: string;
      verifying?: boolean;
      received?: number;
      total: number;
      speed?: number | null;
      seconds?: number | null;
    };

const badges = {
  loading: ["Loading…", "neutral"],
  unavailable: ["Unavailable", "neutral"],
  offline: ["Needs attention", "danger"],
  failed: ["Needs attention", "danger"],
  idle: ["Not enabled", "neutral"],
  transfer: ["Setting up", "warning"],
  ready: ["Ready", "success"],
} as const;
type Model = (typeof models)[keyof typeof models];

function ModelDownload({
  model,
  state,
}: {
  model: Model;
  state: Extract<ModelState, { phase: "idle" | "failed" }>;
}) {
  const t = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const bytes = state.downloads.reduce(
    (sum, item) => sum + (item.bytes ?? 0),
    0,
  );
  return (
    <>
      {state.error && (
        <p className="speech-model__message" role="alert">
          <AdminIcon name="warning" />
          {state.error}
        </p>
      )}
      <div className="speech-model__download">
        <div>
          <strong className="speech-model__name">
            {model.readyIcon === "bolt" && <AdminIcon name="bolt" />}
            {model.model}
          </strong>
          <p>
            {t("One-time download ·")} {downloadSize(bytes)}{" "}
            {t("· All paired devices")}
          </p>
        </div>
        <button
          type="button"
          className="button button--secondary"
          onClick={() => setConfirm(true)}
        >
          <AdminIcon name={state.error ? "updates" : "download"} />
          {state.error ? t(model.retry) : t(model.action)}
        </button>
      </div>
      {confirm && (
        <DownloadConfirmation
          downloads={state.downloads}
          note={t(model.note)}
          onDecision={(accepted) => {
            setConfirm(false);
            if (accepted) state.enable();
          }}
        />
      )}
    </>
  );
}

function ModelProgress({
  model,
  state,
}: {
  model: Model;
  state: Extract<ModelState, { phase: "transfer" }>;
}) {
  const t = useTranslation();
  const { received, total, speed, seconds } = state;
  const percent =
    received !== undefined && total > 0
      ? Math.max(0, Math.min(100, (received / total) * 100))
      : undefined;
  return (
    <div className="speech-model__progress">
      <div>
        <strong role="status" className="speech-model__name">
          {model.readyIcon === "bolt" && <AdminIcon name="bolt" />}
          {state.heading}
        </strong>
        {percent !== undefined && <strong>{Math.floor(percent)}%</strong>}
      </div>
      <progress aria-label={t(model.progress)} max={100} value={percent} />
      {received !== undefined && (
        <div>
          <span>
            {downloadSize(received)} / {downloadSize(total)}
          </span>
          {!!speed && <span>{downloadSize(speed)}/s</span>}
          {seconds != null && (
            <span>
              {seconds >= 60
                ? t("About {0} min left", Math.ceil(seconds / 60))
                : t("About {0} sec left", Math.max(1, Math.ceil(seconds)))}
            </span>
          )}
        </div>
      )}
      <p>{t("You can leave this page while setup finishes.")}</p>
    </div>
  );
}

function ModelBody({ model, state }: { model: Model; state: ModelState }) {
  const t = useTranslation();
  switch (state.phase) {
    case "loading":
      return (
        <p className="speech-model__message" role="status">
          <AdminIcon name="loading" />
          {t("Checking server…")}
        </p>
      );
    case "unavailable":
      return (
        <p className="speech-model__message">
          <AdminIcon name="info" />
          {state.message}
        </p>
      );
    case "offline":
      return (
        <div className="speech-model__download">
          <p className="speech-model__message" role="alert">
            <AdminIcon name="offline" />
            {state.message}
          </p>
          <button
            className="button button--secondary"
            type="button"
            onClick={state.retry}
          >
            <AdminIcon name="updates" />
            {t("Try again")}
          </button>
        </div>
      );
    case "transfer":
      return <ModelProgress model={model} state={state} />;
    case "ready":
      return (
        <div className="speech-model__ready" role="status">
          <AdminIcon name={model.readyIcon} />
          <div>
            <strong>
              {model.model} {t("is ready")}
            </strong>
            <p>{t(model.instructions)}</p>
          </div>
        </div>
      );
    case "idle":
    case "failed":
      return <ModelDownload model={model} state={state} />;
  }
}

export function SpeechModelPanel({
  kind,
  state,
  children,
}: {
  children?: React.ReactNode;
  kind: keyof typeof models;
  state: ModelState;
}) {
  const t = useTranslation();
  const model = models[kind];
  const [label, tone] = badges[state.phase];
  const Heading = kind === "search" ? "h2" : "h3";
  return (
    <section
      className={`speech-model speech-model--${kind}${kind === "search" ? " profile-page__section" : ""}`}
      aria-labelledby={model.id}
    >
      <div className="subtitle-header">
        <span className="subtitle-icon">
          <AdminIcon name={model.icon} />
        </span>
        <div className="admin-card-heading">
          <Heading id={model.id}>{t(model.title)}</Heading>
          <AdminStatus tone={tone}>
            {state.phase === "transfer" && state.verifying
              ? t("Verifying")
              : t(label)}
          </AdminStatus>
        </div>
        <p>{t(model.description)}</p>
      </div>
      <div className="speech-model__body">
        <ModelBody model={model} state={state} />
        {children}
      </div>
    </section>
  );
}
