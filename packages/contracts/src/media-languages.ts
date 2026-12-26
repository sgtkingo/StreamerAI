import { z } from "zod";

export const MediaLanguageSchema = z.enum([
  "cs",
  "en",
  "sk",
  "de",
  "fr",
  "es",
  "it",
  "pl",
  "ja",
]);
export type MediaLanguage = z.infer<typeof MediaLanguageSchema>;

export const MovieGlossaryPairSchema = z
  .object({
    from: MediaLanguageSchema,
    to: MediaLanguageSchema,
  })
  .refine(
    ({ from, to }) => from !== to,
    "A glossary needs two different languages.",
  );
export type MovieGlossaryPair = z.infer<typeof MovieGlossaryPairSchema>;
