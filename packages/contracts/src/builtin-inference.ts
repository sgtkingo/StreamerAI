import { z } from "zod";

export const InferenceBackendSchema = z.enum(["cpu", "cuda", "vulkan"]);
export type InferenceBackend = z.infer<typeof InferenceBackendSchema>;
export const PrepareInferenceSchema = z.strictObject({
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,140}$/),
  backend: z.enum(["auto", "cpu", "cuda", "vulkan"]),
});
export type PrepareInference = z.infer<typeof PrepareInferenceSchema>;
export interface BuiltinInferenceStatus {
  build: string;
  hardware: { ramMiB: number; gpu: string | null; vramMiB: number | null };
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
  pending: number;
}
