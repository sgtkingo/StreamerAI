import { z } from "zod";
import {
  MediaLanguageSchema,
  type MovieGlossaryPair,
} from "./media-languages.js";
export * from "./media-languages.js";

import {
  AppearancePatchSchema,
  AppearancePreferencesSchema,
  DEFAULT_APPEARANCE_PREFERENCES,
} from "./appearance.js";
import { IntegrationIdSchema } from "./integrations.js";
import { SupportedLocaleSchema } from "./locales.js";

/**
 * Accepted only on the inbound setup route. Responses use
 * `IntegrationConnectionResultSchema`, which has no credential-shaped field.
 */
export const TmdbConnectRequestSchema = z
  .object({
    token: z.string().trim().min(20).max(2_048),
  })
  .strict();

export type TmdbConnectRequest = z.infer<typeof TmdbConnectRequestSchema>;

export const PUBLIC_INTEGRATION_ERROR_CODES = [
  "CREDENTIAL_REQUIRED",
  "CREDENTIAL_REJECTED",
  "RATE_LIMITED",
  "TIMEOUT",
  "INVALID_RESPONSE",
  "PROVIDER_UNAVAILABLE",
  "SECURE_STORAGE_UNAVAILABLE",
  "UNKNOWN",
] as const;

export const PublicIntegrationErrorCodeSchema = z.enum(
  PUBLIC_INTEGRATION_ERROR_CODES,
);

export type PublicIntegrationErrorCode = z.infer<
  typeof PublicIntegrationErrorCodeSchema
>;

export const PUBLIC_INTEGRATION_SUCCESS_CODES = [
  "VERIFIED",
  "CONNECTED",
] as const;

export const PublicIntegrationSuccessCodeSchema = z.enum(
  PUBLIC_INTEGRATION_SUCCESS_CODES,
);

export type PublicIntegrationSuccessCode = z.infer<
  typeof PublicIntegrationSuccessCodeSchema
>;

export const IntegrationPersistenceSchema = z.enum(["memory", "secure-local"]);

export type IntegrationPersistence = z.infer<
  typeof IntegrationPersistenceSchema
>;

const IntegrationConnectionSuccessSchema = z
  .object({
    ok: z.literal(true),
    integrationId: IntegrationIdSchema,
    status: z.enum(["verified", "connected"]),
    messageCode: PublicIntegrationSuccessCodeSchema,
    persistence: IntegrationPersistenceSchema.optional(),
  })
  .strict();

const IntegrationConnectionFailureSchema = z
  .object({
    ok: z.literal(false),
    integrationId: IntegrationIdSchema,
    status: z.enum(["action-required", "unavailable"]),
    messageCode: PublicIntegrationErrorCodeSchema,
    persistence: IntegrationPersistenceSchema.optional(),
  })
  .strict();

/** Stable, localized-by-message-code response that can never echo a token or secret reference. */
export const IntegrationConnectionResultSchema = z.discriminatedUnion("ok", [
  IntegrationConnectionSuccessSchema,
  IntegrationConnectionFailureSchema,
]);

export type IntegrationConnectionResult = z.infer<
  typeof IntegrationConnectionResultSchema
>;

export const SubtitleTranslationSettingsSchema = z
  .object({
    engine: z.enum(["ollama", "agent"]).optional(),
    manualOnly: z.boolean().optional(),
    // Legacy agent settings may carry manualOnly from the local Ollama model.
    agentAuto: z.boolean().optional(),
    translateDuringTranscription: z.boolean().optional(),
    titleContext: z.boolean().optional(),
    movieGlossary: z.boolean().optional(),
    customDictionary: z.boolean().optional(),
    wikipedia: z.boolean().optional(),
    enabled: z.boolean(),
    model: z
      .string()
      .trim()
      .max(160)
      .regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9._:/-]*)?$/)
      .refine((value) => !/(?:^|[:-])cloud(?:$|:)/i.test(value)),
    batchSize: z.number().int().min(1).max(16),
  })
  .strict();
export type SubtitleTranslationSettings = z.infer<
  typeof SubtitleTranslationSettingsSchema
>;
type GlossaryTitle = {
  title: string;
  year: number;
  terms: { source: string; target: string }[];
};
export type MovieGlossaryCatalog = MovieGlossaryPair & {
  availablePairs: MovieGlossaryPair[];
  termCount: number;
  movies: GlossaryTitle[];
  series?: GlossaryTitle[];
};

export const DEFAULT_SUBTITLE_TRANSLATION: SubtitleTranslationSettings = {
  engine: "agent",
  enabled: false,
  titleContext: true,
  wikipedia: true,
  movieGlossary: true,
  model: "",
  batchSize: 8,
};

/** A null selection follows the corresponding profile preference. */
export const TitleLanguagesSchema = z
  .object({
    audio: MediaLanguageSchema.nullable(),
    subtitles: z.union([MediaLanguageSchema, z.literal("off")]).nullable(),
  })
  .strict();
export type TitleLanguages = z.infer<typeof TitleLanguagesSchema>;

export const PlaybackPreferencesSchema = z
  .object({
    primaryAudioLanguage: MediaLanguageSchema.default("cs"),
    secondaryAudioLanguage: MediaLanguageSchema.default("en"),
    // Retained for older clients and backups. Lookup is now a household setting.
    autoFindSubtitles: z.boolean().default(true),
    primaryAudioSubtitleLanguage: z
      .union([z.literal("off"), MediaLanguageSchema])
      .default("off"),
    secondaryAudioSubtitleLanguage: z
      .union([z.literal("off"), MediaLanguageSchema])
      .default("cs"),
    audioOutputDeviceId: z.string().trim().max(512).default("default"),
    defaultVolume: z.number().int().min(0).max(100).default(80),
    skipSeconds: z
      .union([
        z.literal(5),
        z.literal(10),
        z.literal(15),
        z.literal(30),
        z.literal(60),
      ])
      .default(10),
    autoPlayNextEpisode: z.boolean().default(true),
    presenceCheckEpisodes: z.number().int().min(0).max(20).default(5),
    subtitleSizePercent: z.number().int().min(75).max(200).default(100),
    subtitleColor: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#ffffff"),
    subtitleFont: z.enum(["sans", "serif", "mono"]).default("sans"),
  })
  .strict();
export type PlaybackPreferences = z.infer<typeof PlaybackPreferencesSchema>;

export const DEFAULT_PLAYBACK_PREFERENCES: PlaybackPreferences =
  PlaybackPreferencesSchema.parse({});

export const ProfileAvatarSchema = z.union([
  z.enum(["sun", "moon", "fox", "cat", "planet", "film"]),
  z
    .string()
    .max(48000)
    .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/),
]);

export const ViewerProfileSchema = z
  .object({
    id: z.string().min(1).max(120),
    accountId: z.string().min(1).max(160).optional(),
    pinEnabled: z.boolean().optional(),
    name: z.string().min(1).max(80),
    avatar: ProfileAvatarSchema.nullable().optional(),
    onboardingComplete: z.boolean(),
    locale: SupportedLocaleSchema,
    genres: z.array(z.string().min(1).max(80)).max(50),
    prompt: z.string().max(3000),
    playback: PlaybackPreferencesSchema,
    appearance: AppearancePreferencesSchema.default(
      DEFAULT_APPEARANCE_PREFERENCES,
    ),
  })
  .strict();
export type ViewerProfile = z.infer<typeof ViewerProfileSchema>;

export const CreateViewerProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    locale: SupportedLocaleSchema.default("en"),
  })
  .strict();

export const UpdateViewerProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    avatar: ProfileAvatarSchema.nullable().optional(),
    locale: SupportedLocaleSchema.optional(),
    genres: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
    prompt: z.string().trim().max(3000).optional(),
    playback: PlaybackPreferencesSchema.optional(),
    appearance: AppearancePatchSchema.optional(),
  })
  .strict();
export type UpdateViewerProfile = z.infer<typeof UpdateViewerProfileSchema>;

export const SetupProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    locale: SupportedLocaleSchema,
    preferences: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
    playback: PlaybackPreferencesSchema.default(DEFAULT_PLAYBACK_PREFERENCES),
    appearance: AppearancePreferencesSchema.default(
      DEFAULT_APPEARANCE_PREFERENCES,
    ),
  })
  .strict();

export type SetupProfile = z.infer<typeof SetupProfileSchema>;

export const CompleteSetupRequestSchema = z
  .object({
    profile: SetupProfileSchema,
    localAiEnabled: z.boolean(),
    profileId: z.string().min(1).max(120).optional(),
  })
  .strict();

export type CompleteSetupRequest = z.infer<typeof CompleteSetupRequestSchema>;
