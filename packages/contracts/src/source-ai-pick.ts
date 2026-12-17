import { z } from "zod";
import { EpisodeSelectionSchema, TitleSourceSchema } from "./media.js";

// Internal model output. Never expose release names or model prose in the API response.
export const SourceJudgmentsSchema = z.strictObject({
  judgments: z.array(
    z.strictObject({
      id: z.int().min(0).max(7),
      parsedTitle: z.string().max(500),
      year: z.int().min(0).max(9999).nullable(),
      season: z.int().min(0).max(999).nullable(),
      episode: z.int().min(1).max(9999).nullable(),
      match: z.boolean(),
    }),
  ),
});

export const SourceJudgmentsJsonSchema = z.toJSONSchema(SourceJudgmentsSchema, {
  target: "draft-7",
});

export const SourceAiPickRequestSchema = z
  .object({
    episode: EpisodeSelectionSchema.optional(),
    sources: z.array(TitleSourceSchema).min(1).max(1_000),
  })
  .strict();

export const SourceAiPickResponseSchema = z
  .object({
    sourceId: z
      .string()
      .regex(/^[a-f0-9]{32}$/)
      .nullable(),
    reason: z.string().trim().min(1).max(600),
    applied: z.boolean(),
  })
  .strict();
export type SourceAiPickResponse = z.infer<typeof SourceAiPickResponseSchema>;

export interface PreferredSourceSelection {
  sourceId: string | null;
  aiPick?: { sourceId: string; reason: string };
}
