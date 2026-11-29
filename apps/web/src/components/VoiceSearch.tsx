import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { StreamerApi } from "../api/client";
import { safeErrorMessage } from "../api/client";
import { captureSpeech, type SpeechCapture } from "../speech-capture";
import { useToasts } from "./ToastProvider";

export function VoiceSearch({
  api,
  profileId,
  disabled,
  onTranscript,
}: {
  api: StreamerApi;
  profileId: string;
  disabled: boolean;
  onTranscript(text: string): void;
}) {
  type Phase = "idle" | "starting" | "listening" | "transcribing";
  const [phase, setPhase] = useState<Phase>("idle");
  const [level, setLevel] = useState(0);
  const phaseRef = useRef<Phase>("idle");
  const changePhase = (value: Phase) => {
    phaseRef.current = value;
    setPhase(value);
  };
  const capture = useRef<SpeechCapture | null>(null),
    serial = useRef(0),
    controller = useRef<AbortController | null>(null);
  const callback = useRef(onTranscript);
  callback.current = onTranscript;
  const { showToast } = useToasts();
  const cancel = useCallback((update = true) => {
    serial.current++;
    const recorder = capture.current,
      request = controller.current;
    capture.current = null;
    controller.current = null;
    phaseRef.current = "idle";
    request?.abort();
    recorder?.cancel();
    if (update) {
      setPhase("idle");
      setLevel(0);
    }
  }, []);
  useEffect(() => {
    setPhase("idle");
    setLevel(0);
    return () => cancel(false);
  }, [profileId, cancel]);
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled, cancel]);
  useEffect(() => {
    const leave = () => cancel();
    const hidden = () => {
      if (document.hidden) leave();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") leave();
    };
    window.addEventListener("pagehide", leave);
    window.addEventListener("streamer:voice-cancel", leave);
    document.addEventListener("visibilitychange", hidden);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("streamer:voice-cancel", leave);
      document.removeEventListener("visibilitychange", hidden);
      document.removeEventListener("keydown", escape);
    };
  }, [cancel]);
  const start = async () => {
    if (phaseRef.current === "listening") {
      capture.current?.stop();
      return;
    }
    if (phaseRef.current !== "idle" || disabled) return;
    const id = ++serial.current;
    changePhase("starting");
    const abort = new AbortController();
    controller.current = abort;
    try {
      if (!api.transcribeSpeech)
        throw new Error(
          "Voice search is unavailable. Update the server and client.",
        );
      const recorder = await captureSpeech(abort.signal, (value) => {
        if (id === serial.current) setLevel(value);
      });
      if (id !== serial.current) {
        recorder.cancel();
        return;
      }
      capture.current = recorder;
      changePhase("listening");
      const audio = await recorder.finished;
      if (id !== serial.current) return;
      capture.current = null;
      setLevel(0);
      if (!audio) {
        showToast(
          "No speech heard. Try speaking closer to the microphone.",
          "info",
        );
        return;
      }
      changePhase("transcribing");
      const result = await api.transcribeSpeech(profileId, audio, abort.signal);
      if (id !== serial.current) return;
      const text = result.text.trim();
      if (text.length < 2) {
        showToast("No speech recognized. Please try again.", "info");
        return;
      }
      changePhase("idle");
      callback.current(text);
    } catch (reason) {
      if (id === serial.current)
        showToast(
          reason instanceof DOMException &&
            ["NotAllowedError", "NotFoundError", "NotReadableError"].includes(
              reason.name,
            )
            ? "Microphone unavailable. Allow microphone access and check that this device has a connected microphone."
            : safeErrorMessage(reason),
          "error",
        );
    } finally {
      if (id === serial.current) {
        changePhase("idle");
        setLevel(0);
        controller.current = null;
      }
    }
  };
  const label =
    phase === "listening"
      ? "Finish voice search"
      : phase === "transcribing"
        ? "Transcribing on your home server"
        : phase === "starting"
          ? "Opening microphone"
          : "Search by voice";
  return (
    <div
      className={`composer-voice is-${phase}`}
      style={{ "--voice-level": level } as CSSProperties}
    >
      <span className="composer-voice__status" role="status" aria-atomic="true">
        {phase !== "idle" && (
          <>
            <span className="composer-voice__message">
              {phase === "listening"
                ? "Listening…"
                : phase === "transcribing"
                  ? "Transcribing…"
                  : "Opening microphone…"}
            </span>
            <span className="composer-voice__hint">
              {phase === "listening"
                ? "Tap mic to finish"
                : phase === "transcribing"
                  ? "On your home server"
                  : "Allow microphone access"}
            </span>
          </>
        )}
      </span>
      <button
        className="composer-microphone"
        type="button"
        aria-label={label}
        title={label}
        aria-pressed={phase === "listening"}
        aria-busy={phase === "starting" || phase === "transcribing"}
        disabled={disabled || phase === "starting" || phase === "transcribing"}
        onClick={() => void start()}
      >
        <span className="composer-microphone__halo" aria-hidden="true" />
        {phase === "transcribing" || phase === "starting" ? (
          <span className="composer-microphone__spinner" aria-hidden="true" />
        ) : phase === "listening" ? (
          <span className="composer-microphone__meter" aria-hidden="true">
            {[0.5, 0.8, 1, 0.8, 0.5].map((weight, index) => (
              <span
                key={index}
                style={{ "--bar-weight": weight } as CSSProperties}
              />
            ))}
          </span>
        ) : (
          <svg
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
          >
            <rect x="9" y="2" width="6" height="12" rx="3" />
            <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
          </svg>
        )}
      </button>
    </div>
  );
}
