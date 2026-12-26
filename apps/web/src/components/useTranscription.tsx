import { useState, useEffect } from "react";
import { TranscriptionEventSchema } from "@streamer-ai/contracts";
import type { SubtitleCue } from "./webvtt";

type State = {
  key: string;
  cues: SubtitleCue[];
  through: number;
  state: "running" | "complete" | "error" | "empty";
};

export function useTranscription(
  url: string,
  audio: number | null,
  selected: boolean,
) {
  const key = url + ":" + audio;
  const [result, setResult] = useState<State>();
  const [attempt, setAttempt] = useState(0);
  const cached = result?.key === key && result.state === "complete";
  useEffect(() => {
    if (cached) return;
    if (!selected || audio === null) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let current: State = { key, cues: [], through: 0, state: "running" };
    setResult(current);
    const generate = async () => {
      const response = await fetch(url + "/subtitles/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        signal,
        body: JSON.stringify({ audioStreamIndex: audio }),
      });
      if (!response.ok || !response.body) throw Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      try {
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (signal.aborted) return;
          if (done) throw Error();
          pending += decoder.decode(value, { stream: true });
          const lines = pending.split("\n");
          pending = lines.pop()!;
          if (pending.length > 2_000_000) throw Error();
          for (const line of lines) {
            const event = TranscriptionEventSchema.parse(JSON.parse(line));
            if (event.type === "failed") throw Error();
            if (event.type === "complete") {
              current = {
                ...current,
                state: current.cues.length ? "complete" : "empty",
              };
              setResult(current);
              return;
            }
            if (
              event.through <= current.through ||
              current.cues.length + event.cues.length > 100_000
            )
              throw Error();
            current = {
              ...current,
              through: event.through,
              cues: current.cues.concat(event.cues),
            };
            setResult(current);
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    };
    void generate().catch(() => {
      if (!signal.aborted) setResult({ ...current, state: "error" });
    });
    return () => controller.abort();
  }, [url, audio, key, selected, attempt, cached]);
  return {
    result: (selected || cached) && result?.key === key ? result : undefined,
    retry: () => setAttempt((a) => a + 1),
  };
}

export function SubtitleBolt({
  audio = false,
  active,
}: {
  audio?: boolean;
  active: boolean;
}) {
  return (
    <svg
      className={
        audio ? "video-player__audio-bolt" : "video-player__translation-bolt"
      }
      data-active={active || undefined}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M14 2 3 14h7l-1 8 12-13h-8z" />
    </svg>
  );
}
