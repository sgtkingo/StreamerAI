import { useTranslation } from "../i18n";
import { useId } from "react";
import { Icon } from "./Icon";
import type {
  BuiltinInferenceStatus,
  PrepareInference,
} from "@streamer-ai/contracts";

export type ComputeChoice = PrepareInference["backend"];

const devices = {
  auto: { icon: "gauge", label: "Auto" },
  cpu: { icon: "cpu", label: "CPU", detail: "Processor" },
  cuda: { icon: "gpu", label: "GPU", detail: "NVIDIA CUDA" },
  vulkan: { icon: "gpu", label: "GPU", detail: "Vulkan" },
} as const;

export function ComputeBackend({
  status,
  telemetry,
  model,
  value,
  disabled,
  locked = false,
  onChange,
}: {
  status: BuiltinInferenceStatus;
  telemetry?: BuiltinInferenceStatus | null;
  model: string;
  value: ComputeChoice;
  disabled: boolean;
  locked?: boolean;
  onChange: (choice: ComputeChoice) => void;
}) {
  const t = useTranslation();
  const description = useId();
  const group = useId();
  const { hardware, running, runningBackend, gpuLayers } = telemetry?.hardware
    ? telemetry
    : status;
  const selected = status.models.find((m) => m.id === model);
  const recommended =
    telemetry?.models.find((m) => m.id === model)?.recommendedBackend ??
    selected?.recommendedBackend;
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
    reason = t(
      "Docker cannot see an NVIDIA GPU. Start the server with node scripts/docker-up.mjs on a GPU-enabled host.",
    );
  else if (!gpu && !status.backends.includes("vulkan"))
    reason = t("No supported GPU detected on the server.");
  else if (
    running === model &&
    gpuLayers?.loaded === 0 &&
    selected?.backend !== "cpu"
  )
    reason = t(
      "llama.cpp reported no model layers on the GPU. Check available VRAM and verify the model again.",
    );
  else if (value === "auto" && recommended === "cpu" && gpu)
    reason = t(
      "Auto recommends CPU because there is not enough free VRAM for this model and its context.",
    );
  else if (
    selected?.backend === "cpu" &&
    running === model &&
    runningBackend === "cpu"
  )
    reason = t(
      "This model was verified on CPU. Choose GPU and verify it to switch.",
    );
  return (
    <div>
      <fieldset
        className="compute-backend"
        disabled={disabled || locked}
        aria-describedby={description}
      >
        <legend>{t("Compute backend")}</legend>
        <div className="compute-backend__options">
          {(locked ? [value] : (["auto", ...status.backends] as const)).map(
            (backend) => {
              const { icon, label } = devices[backend];
              const unavailable = backend === "cuda" && cudaMissing;
              return (
                <label key={backend}>
                  <input
                    className="sr-only"
                    type="radio"
                    name={group}
                    value={backend}
                    checked={value === backend}
                    disabled={unavailable}
                    onChange={() => onChange(backend)}
                  />
                  <span>
                    <Icon name={icon} size={21} />
                    {t(label)}
                    <small>
                      {backend === "auto"
                        ? (recommended?.toUpperCase() ?? t("Recommended"))
                        : t(devices[backend].detail)}
                    </small>
                    {unavailable && (
                      <span className="sr-only">{t("Unavailable")}</span>
                    )}
                  </span>
                </label>
              );
            },
          )}
        </div>
      </fieldset>
      <div id={description} className="settings-note">
        {gpu && (
          <div>
            {gpu}
            {vramMiB
              ? " · " +
                (used !== null ? used.toLocaleString(t.locale) + " / " : "") +
                vramMiB.toLocaleString(t.locale) +
                (used !== null
                  ? " " + t("MiB VRAM used (device total)")
                  : " " + t("MiB VRAM"))
              : ""}
          </div>
        )}
        <div>
          {running
            ? t("Loaded ·") +
              " " +
              running +
              (runningBackend ? " · " + runningBackend.toUpperCase() : "")
            : selected?.backend
              ? t("Idle · llama.cpp loads the model on demand.")
              : t("Choose a model and verify it to start.")}
          {running &&
            gpuLayers &&
            " · " +
              gpuLayers.loaded +
              "/" +
              gpuLayers.total +
              (" " + t("layers on GPU"))}
          {running &&
            runningBackend &&
            runningBackend !== "cpu" &&
            !gpuLayers &&
            " " + t("· GPU layer count unavailable")}
        </div>
        {selected?.backend && running !== model && (
          <div>
            {selected.label} {t("· Last verified on")}{" "}
            {selected.backend.toUpperCase()}
          </div>
        )}
        {reason && <div>{reason}</div>}
      </div>
    </div>
  );
}
