import { useId } from "react";
import type {
  BuiltinInferenceStatus,
  PrepareInference,
} from "@streamer-ai/contracts";

export type ComputeChoice = PrepareInference["backend"];

export function ComputeBackend({
  status,
  telemetry,
  model,
  value,
  disabled,
  onChange,
}: {
  status: BuiltinInferenceStatus;
  telemetry?: BuiltinInferenceStatus | null;
  model: string;
  value: ComputeChoice;
  disabled: boolean;
  onChange: (choice: ComputeChoice) => void;
}) {
  const description = useId();
  const { hardware, running, runningBackend, gpuLayers } = telemetry?.hardware
    ? telemetry
    : status;
  const selected = status.models.find((m) => m.id === model);
  const recommended = selected?.recommendedBackend;
  const { gpu, vramMiB, freeVramMiB } = hardware;
  const used =
    vramMiB && freeVramMiB !== undefined
      ? Math.max(0, vramMiB - freeVramMiB)
      : null;
  const cudaMissing =
    status.backends.includes("cuda") &&
    (!gpu || hardware.accelerator === "vulkan");
  let reason: string | undefined;
  if (cudaMissing && status.docker)
    reason =
      "Docker cannot see an NVIDIA GPU. Start the server with node scripts/docker-up.mjs on a GPU-enabled host.";
  else if (!gpu && !status.backends.includes("vulkan"))
    reason = "No supported GPU detected on the server.";
  else if (
    running === model &&
    gpuLayers?.loaded === 0 &&
    selected?.backend !== "cpu"
  )
    reason =
      "llama.cpp reported no model layers on the GPU. Check available VRAM and verify the model again.";
  else if (value === "auto" && recommended === "cpu" && gpu)
    reason =
      "Auto recommends CPU because there is not enough free VRAM for this model and its context.";
  else if (
    selected?.backend === "cpu" &&
    running === model &&
    runningBackend === "cpu"
  )
    reason =
      "This model was verified on CPU. Choose GPU and verify it to switch.";
  return (
    <div>
      <label className="field">
        <span>Compute backend</span>
        <select
          value={value}
          disabled={disabled}
          aria-describedby={description}
          onChange={(event) => onChange(event.target.value as ComputeChoice)}
        >
          <option value="auto">
            Auto{recommended ? " · " + recommended.toUpperCase() : ""}
          </option>
          {status.backends.map((b) => (
            <option key={b} value={b} disabled={b === "cuda" && cudaMissing}>
              {b === "cpu"
                ? "CPU"
                : b === "cuda"
                  ? "GPU · NVIDIA CUDA"
                  : "GPU · Vulkan"}
              {b === "cuda" && cudaMissing ? " (unavailable)" : ""}
            </option>
          ))}
        </select>
      </label>
      <div id={description} className="settings-note">
        {gpu && (
          <div>
            {gpu}
            {vramMiB
              ? " · " +
                (used !== null ? used.toLocaleString("en-US") + " / " : "") +
                vramMiB.toLocaleString("en-US") +
                (used !== null ? " MiB VRAM used (device total)" : " MiB VRAM")
              : ""}
          </div>
        )}
        <div>
          {running
            ? "Loaded · " +
              running +
              (runningBackend ? " · " + runningBackend.toUpperCase() : "")
            : "No llama.cpp model loaded"}
          {running &&
            gpuLayers &&
            " · " + gpuLayers.loaded + "/" + gpuLayers.total + " layers on GPU"}
          {running &&
            runningBackend &&
            runningBackend !== "cpu" &&
            !gpuLayers &&
            " · GPU layer count unavailable"}
        </div>
        {reason && <div>{reason}</div>}
      </div>
    </div>
  );
}
