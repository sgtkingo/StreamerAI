import { useEffect, useRef, useState } from "react";
import {
  type BuiltinInferenceStatus,
  type AgentFamily,
  type InferenceBackend,
} from "@streamer-ai/contracts";
import {
  safeErrorMessage,
  type StreamerApi,
  type AgentSelection,
} from "../api/client";

// The server owns the job. Reopening setup observes it without starting
// a second download, even if the first page was closed during onboarding.
export function useLocalSetup(
  api: StreamerApi,
  profileId: string,
  onReady: (selection: AgentSelection) => void,
) {
  const [status, setStatus] = useState<BuiltinInferenceStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const latest = useRef(onReady);
  useEffect(() => {
    latest.current = onReady;
  }, [onReady]);
  const watching = useRef(false);
  const starting = useRef(false);
  const rescan = useRef(true);
  useEffect(() => {
    if (!api.getBuiltinInference || !api.startAutoAgent) return;
    let live = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const refresh = rescan.current;
        rescan.current = false;
        const result = await api.getBuiltinInference!(refresh);
        if (!live || starting.current) return;
        setStatus(result);
        const job = result.auto;
        if (
          job &&
          ["preparing", "confirmation", "checking"].includes(job.stage)
        ) {
          watching.current = true;
          setPending(true);
          timer = window.setTimeout(() => void poll(), 1200);
          return;
        }
        if (watching.current && job?.stage === "ready") {
          const selection = await api.getAgentSelection(profileId);
          if (!live) return;
          if (!selection.available) throw Error(selection.message);
          latest.current(selection);
        }
        if (watching.current && job?.stage === "failed") setError(job.message);
        watching.current = false;
        setPending(false);
        const updateHardware = () => {
          if (document.hidden) {
            timer = window.setTimeout(updateHardware, 12000);
            return;
          }
          rescan.current = true;
          void poll();
        };
        timer = window.setTimeout(updateHardware, 12000);
      } catch (cause) {
        if (live && !starting.current) {
          setError(safeErrorMessage(cause));
          setPending(false);
        }
      }
    };
    void poll();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, profileId, revision]);
  async function start(choice?: {
    model?: AgentFamily["builtin"] | AgentFamily["ollama"];
    provider?: "builtin" | "ollama";
    backend?: InferenceBackend;
  }) {
    if (!api.startAutoAgent || pending || starting.current) return;
    starting.current = true;
    setError("");
    setStatus((old) => (old ? { ...old, auto: null } : null));
    setPending(true);
    try {
      const job = await api.startAutoAgent({ profileId, ...choice });
      watching.current = true;
      setStatus((old) => (old ? { ...old, auto: job } : null));
      setRevision((n) => n + 1);
    } catch (cause) {
      setError(safeErrorMessage(cause));
      setPending(false);
    } finally {
      starting.current = false;
    }
  }
  const confirmation = status?.auto?.confirmation;
  async function respond(accepted: boolean) {
    if (!confirmation || !api.confirmAutoAgent || starting.current) return;
    starting.current = true;
    setAnswering(true);
    setError("");
    // A disconnected server must never trap the user in a modal on refusal.
    if (!accepted) setStatus((old) => (old ? { ...old, auto: null } : null));
    try {
      await api.confirmAutoAgent({ id: confirmation.id, accepted });
      if (accepted) setStatus((old) => (old ? { ...old, auto: null } : null));
    } catch (cause) {
      setError(safeErrorMessage(cause));
    } finally {
      starting.current = false;
      setAnswering(false);
      setRevision((n) => n + 1);
    }
  }
  async function cancel() {
    try {
      await api.cancelInference?.();
    } catch (cause) {
      setError(safeErrorMessage(cause));
    }
  }
  return {
    status,
    pending,
    confirmation,
    answering,
    respond,
    error,
    start,
    cancel,
    refresh: () => {
      rescan.current = true;
      setError("");
      setRevision((n) => n + 1);
    },
  };
}
