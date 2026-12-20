import { useEffect, useState } from "react";
import type {
  BuiltinInferenceStatus,
  PrepareInference,
} from "@streamer-ai/contracts";
import { safeErrorMessage, type StreamerApi } from "../api/client";
import { builtinDownloads } from "@streamer-ai/contracts";
import { DownloadConfirmation } from "./DownloadConfirmation";

function size(bytes: number) {
  return bytes >= 1073741824
    ? (bytes / 1073741824).toFixed(2) + " GiB"
    : Math.ceil(bytes / 1048576) + " MiB";
}

export function BuiltinSetup({
  api,
  model,
  onModel,
  onReady,
}: {
  api: StreamerApi;
  model: string;
  onModel: (value: string) => void;
  onReady: (value: boolean) => void;
}) {
  const [status, setStatus] = useState<BuiltinInferenceStatus | null>(null);
  const [choice, setBackend] = useState<PrepareInference["backend"] | null>(
    null,
  );
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const job = status?.job;
  const working =
    !!job && ["downloading", "installing", "checking"].includes(job.stage);
  const selected = status?.models.find((m) => m.id === model);
  const backend =
    choice ?? (working ? job?.backend : selected?.backend) ?? "auto";
  const target = backend === "auto" ? selected?.recommendedBackend : backend;
  const ready = !!selected?.backend && selected.backend === target && !working;
  useEffect(() => {
    if (!api.getBuiltinInference) return;
    let disposed = false;
    let timer: number | undefined;
    const refresh = async () => {
      try {
        const result = await api.getBuiltinInference!();
        if (!disposed) {
          setStatus(result);
          setError("");
        }
      } catch (cause) {
        if (!disposed) setError(safeErrorMessage(cause));
      }
    };
    if (working) timer = window.setTimeout(() => void refresh(), 1000);
    else if (!status) void refresh();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [api, status, working]);
  useEffect(() => {
    if (!model && status)
      onModel((working && job?.model) || status.recommendedModel);
  }, [status, model, onModel, working, job]);
  useEffect(() => {
    onReady(ready && !pending && !error);
  }, [onReady, ready, pending, error, model]);
  const request = async (action: "refresh" | "cancel" | "prepare") => {
    setPending(true);
    setError("");
    try {
      const result = await (action === "prepare"
        ? api.prepareInference!({
            model,
            backend: target ?? backend,
            approvedBytes: bytes,
          })
        : action === "cancel"
          ? api.cancelInference!()
          : api.getBuiltinInference!());
      setStatus(result);
    } catch (cause) {
      setError(safeErrorMessage(cause));
    } finally {
      setPending(false);
    }
  };
  const downloads =
    status && target ? builtinDownloads(status, model, target) : [];
  const bytes = downloads.reduce((sum, d) => sum + (d.bytes ?? 0), 0);
  return (
    <div className="agent-backend__settings">
      <strong>StreamerAI Inference</strong>
      {confirming && (
        <DownloadConfirmation
          downloads={downloads}
          note="The server will test the model after downloading it. Local AI may pause briefly during the test."
          onDecision={(accepted) => {
            setConfirming(false);
            if (accepted) void request("prepare");
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {status && (
        <>
          <p>
            llama.cpp {status.build} · {size(status.hardware.ramMiB * 1048576)}{" "}
            RAM
            {status.hardware.gpu &&
              " · " +
                status.hardware.gpu +
                " · " +
                size((status.hardware.vramMiB ?? 0) * 1048576) +
                " VRAM"}
          </p>
          {!status.backends.length ? (
            <p>
              To run this model here, the server needs Linux or Windows x64.
            </p>
          ) : (
            <>
              <label
                className="field"
                title="Download one of the listed models or choose a GGUF file already on your server."
              >
                <span>GGUF model</span>
                <select
                  value={model}
                  disabled={pending || working}
                  onChange={(event) => {
                    onModel(event.target.value);
                    setBackend(null);
                  }}
                >
                  {!selected && (
                    <option value={model}>Choose an available model</option>
                  )}
                  {status.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} · {size(m.bytes)}
                      {m.id === status.recommendedModel ? " · recommended" : ""}
                      {m.backend
                        ? " · verified on " + m.backend.toUpperCase()
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label
                className="field"
                title="Auto checks how much GPU memory is free. Choose CPU to run the model without a GPU."
              >
                <span>Compute backend</span>
                <select
                  value={backend}
                  disabled={pending || working}
                  onChange={(event) =>
                    setBackend(
                      event.target.value as PrepareInference["backend"],
                    )
                  }
                >
                  <option value="auto">
                    Auto ({selected?.recommendedBackend.toUpperCase()})
                  </option>
                  {status.backends.map((b) => (
                    <option value={b} key={b}>
                      {b.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                For a custom model, place a trusted .gguf file in the server
                data folder under <code>inference/models</code> and refresh.
              </p>
              {working && job ? (
                <div role="status">
                  <p>
                    {job.model} · {job.backend.toUpperCase()} · {job.stage}
                  </p>
                  {job.total > 0 && (
                    <>
                      <progress value={job.received} max={job.total} />
                      <p>
                        {size(job.received)} / {size(job.total)}
                      </p>
                    </>
                  )}
                  <button
                    type="button"
                    className="button button--ghost"
                    title="Stop setup and delete any unfinished downloads."
                    disabled={pending}
                    onClick={() => void request("cancel")}
                  >
                    Cancel preparation
                  </button>
                </div>
              ) : (
                <>
                  {job?.model === model && job.message && (
                    <p role="status">{job.message}</p>
                  )}
                  {ready ? (
                    <p>
                      Verified on {target?.toUpperCase()}. Save your preference
                      to use this model.
                    </p>
                  ) : (
                    <p>
                      {bytes
                        ? "Downloads " +
                          size(bytes) +
                          " from GitHub or Hugging Face. "
                        : ""}
                      We’ll test the model on this server. Local AI may pause
                      briefly during the test.
                    </p>
                  )}
                  <button
                    type="button"
                    className="button button--secondary"
                    title="Download any missing files and check that the model can reply in the format StreamerAI needs."
                    disabled={pending || !selected || !api.prepareInference}
                    onClick={() =>
                      downloads.length
                        ? setConfirming(true)
                        : void request("prepare")
                    }
                  >
                    {ready
                      ? "Verify again"
                      : bytes
                        ? "Download and verify"
                        : "Verify model"}
                  </button>
                </>
              )}
              <p>
                {status.running ? "Loaded · " + status.running : "Idle"} ·{" "}
                {status.pending} pending
              </p>
            </>
          )}
        </>
      )}
      <button
        type="button"
        className="button button--ghost"
        title="Look for GGUF files you’ve added to the model folder."
        disabled={pending}
        onClick={() => void request("refresh")}
      >
        Refresh local models
      </button>
    </div>
  );
}
