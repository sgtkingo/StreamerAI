import {
  agentFamily,
  type BuiltinInferenceStatus,
} from "@streamer-ai/contracts";
import type { LocalAgentCapability, AgentModelOption } from "../api/client";

export const localProviderNames = {
  builtin: "llama.cpp",
  ollama: "Ollama",
  custom: "Custom",
};

export function AutoButton({
  pending,
  disabled,
  onRun,
}: {
  pending: boolean;
  disabled: boolean;
  onRun: () => void;
}) {
  return (
    <button
      type="button"
      className="agent-auto"
      disabled={disabled || pending}
      aria-busy={pending}
      title="Check server hardware, choose a provider and model, then verify and activate the agent. Downloads require approval."
      onClick={(event) => {
        event.stopPropagation();
        onRun();
      }}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M20 18a10 10 0 1 0-16 0M12 14l5-6M5 12h1m1-5 1 1m4-3v1m6 6h1" />
        <circle cx="12" cy="14" r="1.5" fill="currentColor" />
      </svg>
      Auto
      {pending && (
        <span className="agent-auto__dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
    </button>
  );
}

export function SetupProgress({
  status,
  cancel,
}: {
  status: BuiltinInferenceStatus | null;
  cancel: () => void;
}) {
  const auto = status?.auto;
  const job =
    auto?.provider === "builtin" &&
    auto.stage === "preparing" &&
    status?.job?.model === auto.model
      ? status.job
      : null;
  let message = auto?.message ?? "Checking the server…";
  if (job?.stage === "downloading" && job.total > 0)
    message =
      "Downloading files for " +
      job.model +
      " · " +
      Math.floor((100 * job.received) / job.total) +
      "%";
  else if (job?.stage === "installing") message = "Installing llama.cpp…";
  else if (job?.stage === "checking")
    message = "Testing " + job.model + " on " + job.backend.toUpperCase() + "…";
  return (
    <div className="agent-setup-progress">
      <span role="status">{message}</span>
      {job?.stage === "downloading" && job.total > 0 && (
        <progress
          className="agent-backend__setup-progress"
          aria-label="Model download"
          max={job.total}
          value={job.received}
        />
      )}
      <button
        type="button"
        className="text-button"
        title="Stop setup and keep the previous selection."
        onClick={cancel}
      >
        Cancel setup
      </button>
    </div>
  );
}

const memory = (mib: number) => Number((mib / 1024).toFixed(1)) + " GiB";
export function LocalDiscovery({
  status,
  capabilities,
  models,
  builtin,
}: {
  status: BuiltinInferenceStatus | null;
  capabilities: LocalAgentCapability[];
  models: Record<keyof typeof localProviderNames, AgentModelOption[]>;
  builtin: boolean;
}) {
  const hardware = status?.hardware;
  const family = agentFamily(status?.recommendedModel ?? "");
  const providers = (
    Object.keys(localProviderNames) as (keyof typeof localProviderNames)[]
  ).filter((id) => id !== "builtin" || builtin);
  return (
    <section
      className="agent-discovery"
      aria-label="Discovery results"
      aria-live="polite"
    >
      {family && (
        <div className="agent-discovery__recommendation">
          <span>Recommended</span>
          <strong>
            {family.name} · {family.size}
          </strong>
        </div>
      )}
      {hardware && (
        <dl>
          <div>
            <dt>Processor</dt>
            <dd>{hardware.gpu || "CPU"}</dd>
          </div>
          {hardware.gpu && hardware.vramMiB != null && (
            <div>
              <dt>VRAM</dt>
              <dd>
                {hardware.freeVramMiB != null &&
                  memory(hardware.freeVramMiB) + " free / "}
                {memory(hardware.vramMiB)}
              </dd>
            </div>
          )}
          <div>
            <dt>Memory</dt>
            <dd>{memory(hardware.ramMiB)} RAM</dd>
          </div>
        </dl>
      )}
      {providers.map((id) => {
        const provider = capabilities.find((item) => item.provider === id);
        const items = models[id];
        const ready =
          id === "builtin"
            ? items.length > 0
            : (provider?.ready ?? items.length > 0);
        const label = ready
          ? "Ready"
          : id === "builtin"
            ? status?.backends.length
              ? "Setup needed"
              : "Unavailable"
            : provider?.detected
              ? "Setup needed"
              : id === "custom"
                ? "Not configured"
                : "Unavailable";
        return (
          <div key={id} className="agent-discovery__provider">
            <div className="agent-discovery__heading">
              <strong
                title={
                  id === "builtin" && status
                    ? "llama.cpp " + status.build
                    : undefined
                }
              >
                {localProviderNames[id]}
              </strong>
              <span
                className={ready ? "is-ready" : undefined}
                title={provider?.message}
              >
                {label}
              </span>
            </div>
            {items.length > 0 && (
              <ul aria-label={localProviderNames[id] + " models"}>
                {items.map((item) => (
                  <li key={item.id}>{item.label}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
