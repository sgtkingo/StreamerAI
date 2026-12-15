import { z } from "zod";
export const BugReportId = z.string().uuid();
export const BugReportMode = z.object({
  mode: z.enum(["review", "automatic"]),
});
export const BugReportPublishing = z.object({
  destination: z.enum(["custom", "cloud", "cloud-sign-in", "local"]),
  canConnectCloud: z.boolean(),
});
export type BugReportPublishing = z.infer<typeof BugReportPublishing>;
export const BugReportInput = z.object({
  id: BugReportId,
  description: z.string().trim().min(1).max(10000),
  screenshot: z
    .string()
    .max(14 * 1024 * 1024)
    .regex(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/)
    .optional(),
});
