import { z } from "zod";
import {
  MediaLanguageSchema,
  SubtitleTranslationSettingsSchema,
} from "./onboarding.js";

export const MAX_SUBTITLE_DICTIONARY_ROWS = 500;
export const MAX_SUBTITLE_DICTIONARY_BYTES = 64 * 1024;
const header = "from,to,source,target,tmdb_id";
export const SUBTITLE_DICTIONARY_TEMPLATE =
  header +
  "\r\nen,cs,White Tree,Bílý strom,120\r\nen,cs,Starport,Kosmický přístav,\r\n";

// The matcher builds Unicode word-boundary expressions. Do not admit regex
// syntax, formulas, line breaks or instruction blocks into term fields.
const term = z
  .string()
  .max(56)
  .min(2)
  .regex(
    /^\p{L}[\p{L}\p{M}\p{N}・’'-]*(?: [\p{L}\p{N}][\p{L}\p{M}\p{N}・’'-]*){0,6}$/u,
  )
  .transform((s) => s.normalize("NFC"));
const entry = z
  .object({
    from: MediaLanguageSchema,
    to: MediaLanguageSchema,
    source: term,
    target: term,
    tmdbId: z
      .string()
      .regex(/^[1-9]\d{0,11}$/)
      .optional(),
  })
  .strict()
  .refine((row) => row.from !== row.to, {
    message: "Choose two different languages.",
  });

export const SubtitleDictionarySchema = z
  .array(entry)
  .min(1)
  .max(MAX_SUBTITLE_DICTIONARY_ROWS)
  .superRefine((rows, ctx) => {
    // Keep an exported file (including the UTF-8 BOM) re-importable.
    if (
      new TextEncoder().encode(subtitleDictionaryCsv(rows)).length + 3 >
      MAX_SUBTITLE_DICTIONARY_BYTES
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Keep the dictionary under 64 KB including the header.",
      });
    }
    const seen = new Set<string>();
    for (const [i, row] of rows.entries()) {
      const key = [row.from, row.to, row.tmdbId, row.source.toLowerCase()].join(
        "/",
      );
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: [i, "source"],
          message: "Duplicate term for this language pair and movie.",
        });
      }
      seen.add(key);
    }
  });
export type SubtitleDictionary = z.infer<typeof SubtitleDictionarySchema>;

// Keep the uploaded terms out of playback settings, which are read per window.
// Omitting the field preserves the existing upload. Null explicitly removes it.
export const SubtitleTranslationAdminSchema =
  SubtitleTranslationSettingsSchema.extend({
    dictionary: SubtitleDictionarySchema.nullable().optional(),
  });
export type SubtitleTranslationAdmin = z.infer<
  typeof SubtitleTranslationAdminSchema
>;

export function subtitleDictionaryCsv(rows: SubtitleDictionary) {
  return (
    [
      header,
      ...rows.map(({ from, to, source, target, tmdbId }) =>
        [from, to, source, target, tmdbId ?? ""].join(","),
      ),
    ].join("\r\n") + "\r\n"
  );
}

// A single-line CSV subset. Quoted cells are accepted, but separators within
// a cell are outside the allowed term alphabet.
export function parseSubtitleDictionary(csv: string): SubtitleDictionary {
  const [first = "", ...lines] = csv.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  const separator = first.includes(";") ? ";" : ",";
  const cells = (line: string) =>
    line.split(separator).map((s) =>
      s
        .trim()
        .replace(/^"([^"]*)"$/, "$1")
        .trim(),
    );
  const columns = cells(first).join(",").toLowerCase();
  if (columns !== header && columns !== "from,to,source,target")
    throw new Error("Use the column headings in the example CSV.");
  const rows = [];
  const numbers = [];
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    if (rows.length === MAX_SUBTITLE_DICTIONARY_ROWS)
      throw new Error("Use up to 500 terms in one file.");
    const fields = cells(line);
    if (fields.length !== 4 && !(columns === header && fields.length === 5))
      throw new Error("Check the number of columns on line " + (i + 2) + ".");
    const [from, to, source, target, tmdbId] = fields;
    rows.push({
      from: from?.toLowerCase(),
      to: to?.toLowerCase(),
      source,
      target,
      ...(tmdbId && { tmdbId }),
    });
    numbers.push(i + 2);
  }
  if (!rows.length)
    throw new Error("Add at least one translation below the column headings.");
  const result = SubtitleDictionarySchema.safeParse(rows);
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  if (!issue.path.length) throw new Error(issue.message);
  const line = numbers[Number(issue.path[0])];
  const field = issue.path[1];
  const reason =
    issue.code === "custom"
      ? issue.message
      : field === "tmdbId"
        ? "Use a numeric TMDB movie ID or leave it empty."
        : field === "from" || field === "to"
          ? "Use a supported two-letter language code."
          : "Use short names or terms with 2–56 characters and up to 7 words.";
  throw new Error("Line " + line + ". " + reason);
}
