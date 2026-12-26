import { z } from "zod";

export const AGENT_FAMILIES = [
  { name: "Large", size: "8B", builtin: "qwen3-8b", ollama: "qwen3:8b" },
  { name: "Optimal", size: "4B", builtin: "qwen3.5-4b", ollama: "qwen3.5:4b" },
  { name: "Mini", size: "2B", builtin: "qwen3.5-2b", ollama: "qwen3.5:2b" },
] as const;
export type AgentFamily = (typeof AGENT_FAMILIES)[number];
export function agentFamily(id: string) {
  const model = id.toLowerCase();
  return AGENT_FAMILIES.find((f) => f.builtin === model || f.ollama === model);
}

export interface AgentDownload {
  action: string;
  bytes: number | null;
  estimated?: boolean;
}

// Ollama library manifest sizes. Mutable tags and shared layers make these estimates.
export const OLLAMA_MODEL_BYTES: Record<AgentFamily["ollama"], number> = {
  "qwen3:8b": 5225388164,
  "qwen3.5:4b": 3324173934,
  "qwen3.5:2b": 2683396812,
};
export function ollamaModelDownload(model: string): AgentDownload {
  const family = AGENT_FAMILIES.find((f) => f.ollama === model.toLowerCase());
  return {
    action: "Download " + model + " with Ollama",
    bytes: family ? OLLAMA_MODEL_BYTES[family.ollama] : null,
    estimated: true,
  };
}

export function builtinDownloads(
  status: BuiltinInferenceStatus,
  model: string,
  backend: InferenceBackend,
): AgentDownload[] {
  const selected = status.models.find((m) => m.id === model);
  const runtime = status.runtimeBytes[backend];
  const downloads: AgentDownload[] = [];
  if (runtime)
    downloads.push({
      action:
        "Install llama.cpp " +
        status.build +
        " (" +
        backend.toUpperCase() +
        ")",
      bytes: runtime,
    });
  if (selected && !selected.local)
    downloads.push({
      action: "Download " + selected.label,
      bytes: selected.bytes,
    });
  return downloads;
}

export interface AutoAgentJob {
  model: string;
  stage:
    | "preparing"
    | "confirmation"
    | "checking"
    | "ready"
    | "failed"
    | "cancelled";
  confirmation?: { id: string; downloads: AgentDownload[] };
  provider: "builtin" | "ollama" | "custom";
  message: string;
}
export const CliRecommendationSchema = z.strictObject({
  model: z.string().min(1).max(160),
  reasoningEffort: z.enum(["none", "low", "medium", "high"]),
});
export type CliRecommendation = z.infer<typeof CliRecommendationSchema>;
export const CliRecommendationJsonSchema = z.toJSONSchema(
  CliRecommendationSchema,
  { target: "draft-7" },
);

export const MODEL_KEEP_ALIVE_MINUTES = [
  1, 5, 10, 15, 30, 60, 120, 240,
] as const;
export const DEFAULT_MODEL_KEEP_ALIVE_MINUTES = 15;
export const ModelKeepAliveSchema = z.strictObject({
  minutes: z.literal(MODEL_KEEP_ALIVE_MINUTES),
});
export type ModelKeepAlive = z.infer<typeof ModelKeepAliveSchema>;

export const InferenceBackendSchema = z.enum(["cpu", "cuda", "vulkan"]);
export type InferenceBackend = z.infer<typeof InferenceBackendSchema>;
export const PrepareInferenceSchema = z.strictObject({
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,140}$/),
  backend: z.enum(["auto", "cpu", "cuda", "vulkan"]),
  approvedBytes: z.number().int().nonnegative().optional(),
});
export type PrepareInference = z.infer<typeof PrepareInferenceSchema>;
export interface BuiltinInferenceStatus {
  build: string;
  hardware: {
    ramMiB: number;
    gpu: string | null;
    vramMiB: number | null;
    freeVramMiB?: number;
    accelerator?: "cuda" | "vulkan";
  };
  auto?: AutoAgentJob | null;
  backends: InferenceBackend[];
  recommendedModel: string;
  models: {
    id: string;
    label: string;
    bytes: number;
    local: boolean;
    backend: InferenceBackend | null;
    recommendedBackend: InferenceBackend;
  }[];
  runtimeBytes: Partial<Record<InferenceBackend, number>>;
  job: {
    model: string;
    backend: InferenceBackend;
    stage:
      | "downloading"
      | "installing"
      | "checking"
      | "ready"
      | "failed"
      | "cancelled";
    received: number;
    total: number;
    message: string;
  } | null;
  running: string | null;
  runningBackend?: InferenceBackend;
  gpuLayers?: { loaded: number; total: number };
  docker?: boolean;
  pending: number;
}
