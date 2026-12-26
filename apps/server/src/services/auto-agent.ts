import { randomUUID } from "node:crypto";
import {
  agentFamily,
  builtinDownloads,
  type AgentDownload,
  type AgentFamily,
  type AutoAgentJob,
  type InferenceBackend,
} from "@streamer-ai/contracts";
import {
  recommendedFamily,
  type BuiltinInference,
} from "./builtin-inference.js";
import type { ManagedOllama } from "./managed-ollama.js";

export interface AutoSetupDependencies {
  builtin: Pick<BuiltinInference, "verify" | "status" | "busy">;
  ollama: Pick<ManagedOllama, "prepare" | "close">;
  checkOllama: (
    profile: string,
    model: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
  checkCustom: (profile: string) => Promise<string | null>;
  activate: (
    profile: string,
    provider: AutoAgentJob["provider"],
    model: string,
    automatic: boolean,
  ) => Promise<void>;
}
export class AutoAgentSetup {
  private job: AutoAgentJob | null = null;
  private controller?: AbortController;
  private pending?: Promise<void>;
  private closed = false;
  private answer?: (accepted: boolean) => void;
  constructor(private readonly deps: AutoSetupDependencies) {}
  get status() {
    return this.job;
  }
  get busy() {
    return !!this.controller;
  }
  cancel() {
    this.controller?.abort();
  }
  respond(id: string, accepted: boolean) {
    if (!this.answer || this.job?.confirmation?.id !== id) return false;
    this.answer(accepted);
    return true;
  }
  private async confirm(
    job: AutoAgentJob,
    signal: AbortSignal,
    downloads: AgentDownload[],
  ) {
    signal.throwIfAborted();
    if (!downloads.length) return;
    const previous = job.message;
    job.stage = "confirmation";
    job.message = "Waiting for download approval…";
    job.confirmation = { id: randomUUID(), downloads };
    await new Promise<void>((resolve) => {
      const abort = () => finish(false);
      const timer = setTimeout(abort, 5 * 60_000);
      const finish = (accepted: boolean) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        this.answer = undefined;
        delete job.confirmation;
        if (!accepted) this.cancel();
        resolve();
      };
      this.answer = finish;
      signal.addEventListener("abort", abort, { once: true });
    });
    signal.throwIfAborted();
    job.stage = "preparing";
    job.message = previous;
  }
  async close() {
    this.closed = true;
    this.cancel();
    await this.pending;
    this.deps.ollama.close();
  }
  start(
    profile: string,
    choice?: { family: AgentFamily; provider: "ollama" | "builtin" },
    backend?: InferenceBackend,
  ) {
    if (this.closed || this.busy || this.deps.builtin.busy) throw Error("Busy");
    const controller = (this.controller = new AbortController());
    const job: AutoAgentJob = (this.job = {
      stage: "preparing",
      provider: choice?.provider ?? "builtin",
      model: "",
      message: "Checking server memory and GPU…",
    });
    this.pending = this.run(profile, job, controller.signal, choice, backend)
      .catch((cause) => {
        job.stage = controller.signal.aborted ? "cancelled" : "failed";
        job.message = controller.signal.aborted
          ? "Setup cancelled."
          : cause instanceof Error && cause.message === "BACKEND_UNAVAILABLE"
            ? "The selected compute device is unavailable. Check GPU access or select CPU."
            : backend
              ? "Could not verify the selected compute device. Check the model, available memory and drivers in Settings."
              : "Setup failed. Check disk space, connectivity and the model in Settings.";
      })
      .finally(() => {
        this.controller = undefined;
      });
    return job;
  }
  private async run(
    profile: string,
    job: AutoAgentJob,
    cancel: AbortSignal,
    choice?: { family: AgentFamily; provider: "ollama" | "builtin" },
    requested?: InferenceBackend,
  ) {
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(3600000)]);
    const status = await this.deps.builtin.status(true);
    if (
      requested &&
      (!status.backends.includes(requested) ||
        (requested === "cuda" && status.hardware.accelerator !== "cuda"))
    )
      throw Error("BACKEND_UNAVAILABLE");
    const resident =
      status.runningBackend === requested && status.gpuLayers?.loaded
        ? agentFamily(status.running ?? "")
        : undefined;
    const family =
      choice?.family ??
      (requested
        ? (resident ?? recommendedFamily(status.hardware, requested))
        : agentFamily(status.recommendedModel));
    if (!family) throw Error("Unknown model");
    const activate = async () => {
      signal.throwIfAborted();
      job.stage = "checking";
      job.message = "Activating " + job.model + "…";
      await this.deps.activate(profile, job.provider, job.model, !choice);
      job.stage = "ready";
      job.message = "Active model · " + job.model;
    };
    signal.throwIfAborted();
    if (choice?.provider !== "ollama" && status.backends.length) {
      job.model = family.builtin;
      const model = status.models.find((m) => m.id === family.builtin);
      if (!model) throw Error("Missing model information");
      const backend = requested ?? model.recommendedBackend;
      job.message =
        "Preparing " + family.name + " on " + backend.toUpperCase() + "…";
      const downloads = builtinDownloads(status, model.id, backend);
      await this.confirm(job, signal, downloads);
      let verified = false;
      try {
        verified = await this.deps.builtin.verify(
          {
            model: family.builtin,
            backend,
            approvedBytes: downloads.reduce(
              (sum, d) => sum + (d.bytes ?? 0),
              0,
            ),
          },
          signal,
        );
      } catch {
        signal.throwIfAborted();
      }
      if (verified) return activate();
    }
    signal.throwIfAborted();
    if (requested || choice?.provider === "builtin")
      throw Error("llama.cpp unavailable");
    job.provider = "ollama";
    job.model = family.ollama;
    job.message = "Checking Ollama on this server…";
    let ok = false;
    try {
      await this.deps.ollama.prepare(
        family.ollama,
        signal,
        (message) => {
          job.message = message;
        },
        (downloads) => this.confirm(job, signal, downloads),
      );
      signal.throwIfAborted();
      job.stage = "checking";
      job.message = "Testing " + family.ollama + " with Ollama…";
      ok = await this.deps.checkOllama(profile, family.ollama, signal);
    } catch {
      signal.throwIfAborted();
    }
    if (ok) return activate();
    if (choice) throw Error("Ollama unavailable");
    signal.throwIfAborted();
    job.stage = "checking";
    job.message = "Checking the configured custom endpoint…";
    const custom = await this.deps.checkCustom(profile);
    if (!custom) throw Error("No compatible model");
    job.provider = "custom";
    job.model = custom;
    return activate();
  }
}
