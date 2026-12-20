import { z } from "zod";

export const HarnessSettingsSchema = z.strictObject({
  enabled: z.boolean().optional(),
  wikipedia: z.boolean(),
  parseFilters: z.boolean(),
  retrySuggestions: z.boolean(),
  playbackFallback: z.boolean(),
});
export type HarnessSettings = z.infer<typeof HarnessSettingsSchema>;
export const DEFAULT_HARNESS_SETTINGS: Readonly<HarnessSettings> =
  Object.freeze({
    wikipedia: true,
    parseFilters: true,
    retrySuggestions: true,
    playbackFallback: true,
  });

const genre = z.enum([
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "History",
  "Horror",
  "Music",
  "Mystery",
  "Romance",
  "Science fiction",
  "Thriller",
  "War",
  "Western",
]);
const year = z.int().min(1870).max(2200).nullable();
export const DiscoveryFiltersSchema = z.strictObject({
  kind: z.enum(["movie", "series", "any"]),
  includeGenres: z.array(genre).max(3),
  excludeGenres: z.array(genre).max(6),
  yearFrom: year,
  yearTo: year,
  similarTo: z.string().trim().min(1).max(240).nullable(),
  person: z.string().trim().min(1).max(160).nullable(),
});
export type DiscoveryFilters = z.infer<typeof DiscoveryFiltersSchema>;

export const EncyclopediaQueriesSchema = z.strictObject({
  english: z.string().max(800),
  queries: z.array(z.string().trim().min(1).max(100)).min(1).max(2),
});
export const EncyclopediaSelectionSchema = z.strictObject({
  ids: z.array(z.int().min(0).max(19)).max(3),
});

export const discoveryOutputSchemas = {
  filters: z.toJSONSchema(DiscoveryFiltersSchema, { target: "draft-7" }),
  queries: z.toJSONSchema(EncyclopediaQueriesSchema, { target: "draft-7" }),
  selection: z.toJSONSchema(EncyclopediaSelectionSchema, { target: "draft-7" }),
};
