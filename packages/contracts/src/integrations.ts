import { z } from "zod";

import { LocalizedTextSchema, type LocalizedText } from "./locales.js";

export const NETWORK_STORAGE_IDS = ["ftp", "ftps", "sftp", "nas"] as const;

export const SubtitleLookupSettingsSchema = z
  .object({
    enabled: z.boolean().default(true),
    local: z.boolean().default(true),
    folders: z.array(z.string().trim().min(1).max(2048)).max(12).default([]),
  })
  .strict();
export type SubtitleLookupSettings = z.infer<
  typeof SubtitleLookupSettingsSchema
>;

export const SUBTITLE_SERVICE_IDS = [
  "webshare-subtitles",
  "opensubtitles",
] as const;

export const INTEGRATION_IDS = [
  "tmdb",
  "imdb",
  "webshare",
  "hellspy",
  "ollama",
  "csfd",
  "local-files",
  "local-subtitles",
  ...NETWORK_STORAGE_IDS,
  ...SUBTITLE_SERVICE_IDS,
  "titulky-com",
  "lingarr",
  "brave-search",
  "google-search",
  "cloudflare-sync",
  "google-drive",
] as const;

export const BuiltinIntegrationIdSchema = z.enum(INTEGRATION_IDS);
export type BuiltinIntegrationId = z.infer<typeof BuiltinIntegrationIdSchema>;

/** Community adapters use the same stable, lowercase ID format as built-ins. */
export const IntegrationIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,79}$/);

export type IntegrationId = z.infer<typeof IntegrationIdSchema>;

export const INTEGRATION_KINDS = [
  "metadata",
  "media",
  "subtitle",
  "inference",
  "enrichment",
  "search",
  "sync",
] as const;

export const IntegrationKindSchema = z.enum(INTEGRATION_KINDS);

export type IntegrationKind = z.infer<typeof IntegrationKindSchema>;

export const INTEGRATION_SETUP_MODES = [
  "none",
  "api-key",
  "credentials",
  "local-runtime",
  "informed-consent",
  "device-pairing",
] as const;

export const IntegrationSetupModeSchema = z.enum(INTEGRATION_SETUP_MODES);

export type IntegrationSetupMode = z.infer<typeof IntegrationSetupModeSchema>;

export const INTEGRATION_SETUP_STATES = [
  "not-configured",
  "needs-user-action",
  "checking",
  "ready",
  "degraded",
  "failed",
  "disabled",
] as const;

export const IntegrationSetupStateSchema = z.enum(INTEGRATION_SETUP_STATES);

export type IntegrationSetupState = z.infer<typeof IntegrationSetupStateSchema>;

export const INTEGRATION_HEALTH_STATES = [
  "unknown",
  "healthy",
  "degraded",
  "unavailable",
  "disabled",
] as const;

export const IntegrationHealthStateSchema = z.enum(INTEGRATION_HEALTH_STATES);

export type IntegrationHealthState = z.infer<
  typeof IntegrationHealthStateSchema
>;

export const CREDENTIAL_STATES = ["not-required", "missing", "stored"] as const;

export const CredentialStateSchema = z.enum(CREDENTIAL_STATES);

export type CredentialState = z.infer<typeof CredentialStateSchema>;

export const SETUP_ACTIONS = [
  "none",
  "connect",
  "enter-credentials",
  "install-runtime",
  "download-model",
  "accept-terms",
  "pair-device",
  "retry",
  "manage",
] as const;

export const IntegrationSetupActionSchema = z
  .object({
    action: z.enum(SETUP_ACTIONS),
    label: LocalizedTextSchema,
    /** Internal application route only. External documentation belongs to the descriptor. */
    href: z
      .string()
      .regex(/^\/(?!\/)/, "Expected an application-relative path")
      .optional(),
  })
  .strict();

export type IntegrationSetupAction = z.infer<
  typeof IntegrationSetupActionSchema
>;

/**
 * Static, non-secret metadata used to render guided integration onboarding.
 * `automatedChecks` means the app can validate the dependency after the minimum
 * user action; it never means that the app may create an external account.
 */
export const IntegrationDescriptorSchema = z
  .object({
    id: IntegrationIdSchema,
    kind: IntegrationKindSchema,
    name: LocalizedTextSchema,
    description: LocalizedTextSchema,
    setupMode: IntegrationSetupModeSchema,
    /** A visible setup choice without an executable adapter yet. */
    planned: z.boolean().optional(),
    optional: z.boolean(),
    canAutoDetect: z.boolean(),
    automatedChecks: z.boolean(),
    supportsDisconnect: z.boolean(),
    documentationUrl: z.string().url().optional(),
  })
  .strict();

export type IntegrationDescriptor = z.infer<typeof IntegrationDescriptorSchema>;

export const IntegrationPublicStatusSchema = z
  .object({
    id: IntegrationIdSchema,
    enabled: z.boolean(),
    setupStatus: IntegrationSetupStateSchema,
    healthStatus: IntegrationHealthStateSchema,
    credentialStatus: CredentialStateSchema,
    healthCode: z.string().trim().min(1).max(80).nullable(),
    lastCheckedAt: z.string().datetime({ offset: true }).nullable(),
    updatedAt: z.string().datetime({ offset: true }),
    nextAction: IntegrationSetupActionSchema.nullable().optional(),
  })
  .strict();

export type IntegrationPublicStatus = z.infer<
  typeof IntegrationPublicStatusSchema
>;

const descriptor = (value: IntegrationDescriptor): IntegrationDescriptor =>
  IntegrationDescriptorSchema.parse(value);

const text = (en: string, cs: string, de: string): LocalizedText => ({
  en,
  cs,
  de,
});

/** Public registry; it contains no keys, account identifiers, tokens, or secret references. */
export const INTEGRATION_DESCRIPTORS = {
  tmdb: descriptor({
    id: "tmdb",
    kind: "metadata",
    name: text("TMDB", "TMDB", "TMDB"),
    description: text(
      "Movie and series metadata, artwork, releases, and trends.",
      "Metadata filmů a seriálů, plakáty, premiéry a trendy.",
      "Metadaten, Bilder, Veröffentlichungen und Trends für Filme und Serien.",
    ),
    setupMode: "api-key",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
    documentationUrl: "https://developer.themoviedb.org/",
  }),
  imdb: descriptor({
    id: "imdb",
    kind: "metadata",
    name: text("IMDb", "IMDb", "IMDb"),
    description: text(
      "Planned movie and series database integration.",
      "Plánovaná integrace filmové a seriálové databáze.",
      "Geplante Integration einer Film- und Seriendatenbank.",
    ),
    setupMode: "informed-consent",
    planned: true,
    optional: true,
    canAutoDetect: false,
    automatedChecks: false,
    supportsDisconnect: true,
    documentationUrl: "https://www.imdb.com/",
  }),
  webshare: descriptor({
    id: "webshare",
    kind: "media",
    name: text("Webshare", "Webshare", "Webshare"),
    description: text(
      "Find and play media available through your Webshare account.",
      "Vyhledávání a přehrávání médií dostupných přes váš účet Webshare.",
      "Medien über Ihr Webshare-Konto suchen und wiedergeben.",
    ),
    setupMode: "credentials",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
    documentationUrl: "https://webshare.cz/apidoc/",
  }),
  hellspy: descriptor({
    id: "hellspy",
    kind: "media",
    name: text("Hellspy", "Hellspy", "Hellspy"),
    description: text(
      "Find and play media through a verified Hellspy account.",
      "Vyhledávání a přehrávání médií přes ověřený účet Hellspy.",
      "Medien über ein verifiziertes Hellspy-Konto suchen und wiedergeben.",
    ),
    setupMode: "credentials",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
    documentationUrl: "https://www.hellspy.to/",
  }),
  ollama: descriptor({
    id: "ollama",
    kind: "inference",
    name: text("Local AI", "Lokální AI", "Lokale KI"),
    description: text(
      "Private on-device matching, labels, and recommendations.",
      "Soukromé párování, štítky a doporučení přímo v zařízení.",
      "Privates lokales Zuordnen, Kennzeichnen und Empfehlen.",
    ),
    setupMode: "local-runtime",
    optional: true,
    canAutoDetect: true,
    automatedChecks: true,
    supportsDisconnect: true,
    documentationUrl: "https://ollama.com/",
  }),
  csfd: descriptor({
    id: "csfd",
    kind: "metadata",
    name: text("ČSFD", "ČSFD", "ČSFD"),
    description: text(
      "Optional Czech and Slovak title enrichment with source-specific limitations.",
      "Volitelné české a slovenské obohacení titulů s omezeními daného zdroje.",
      "Optionale tschechische und slowakische Titelanreicherung mit Quellenbeschränkungen.",
    ),
    setupMode: "informed-consent",
    planned: true,
    optional: true,
    canAutoDetect: false,
    automatedChecks: false,
    supportsDisconnect: true,
    documentationUrl: "https://www.csfd.cz/",
  }),
  "local-files": descriptor({
    id: "local-files",
    kind: "media",
    name: text(
      "Local folder or drive",
      "Místní složka nebo disk",
      "Lokaler Ordner oder Datenträger",
    ),
    description: text(
      "Play files from a folder or drive you choose.",
      "Přehrávání souborů z vybrané složky nebo disku.",
      "Dateien aus einem ausgewählten Ordner oder Datenträger abspielen.",
    ),
    setupMode: "informed-consent",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
  }),
  ftp: descriptor({
    id: "ftp",
    kind: "media",
    name: text("FTP", "FTP", "FTP"),
    description: text(
      "Search and play videos over unencrypted FTP on a trusted network.",
      "Hledejte a přehrávejte videa přes nešifrované FTP v důvěryhodné síti.",
      "Videos über unverschlüsseltes FTP in einem vertrauenswürdigen Netzwerk suchen und abspielen.",
    ),
    setupMode: "credentials",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
  }),
  ftps: descriptor({
    id: "ftps",
    kind: "media",
    name: text("FTPS", "FTPS", "FTPS"),
    description: text(
      "Search and play videos over FTP with explicit TLS.",
      "Hledejte a přehrávejte videa přes FTP s explicitním TLS.",
      "Videos per FTP mit explizitem TLS suchen und abspielen.",
    ),
    setupMode: "credentials",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
  }),
  sftp: descriptor({
    id: "sftp",
    kind: "media",
    name: text("SFTP", "SFTP", "SFTP"),
    description: text(
      "Search and play videos over SSH with a verified host key.",
      "Hledejte a přehrávejte videa přes SSH s ověřeným klíčem serveru.",
      "Videos über SSH mit geprüftem Hostschlüssel suchen und abspielen.",
    ),
    setupMode: "credentials",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
  }),
  nas: descriptor({
    id: "nas",
    kind: "media",
    name: text("NAS", "NAS", "NAS"),
    description: text(
      "Search and play videos from an SMB share on your NAS.",
      "Hledejte a přehrávejte videa ze sdílené složky SMB na NAS.",
      "Videos von einer SMB-Freigabe auf deinem NAS suchen und abspielen.",
    ),
    setupMode: "credentials",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
  }),
  "local-subtitles": descriptor({
    id: "local-subtitles",
    kind: "subtitle",
    name: text("Local files", "Místní soubory", "Lokale Dateien"),
    description: text(
      "Use SRT, VTT, ASS or SSA files alongside videos or in separate subtitle folders on this server.",
      "Použije soubory SRT, VTT, ASS nebo SSA vedle videí nebo v samostatných složkách titulků na serveru.",
      "SRT-, VTT-, ASS- oder SSA-Dateien neben Videos oder in separaten Untertitelordnern auf diesem Server nutzen.",
    ),
    setupMode: "informed-consent",
    optional: true,
    canAutoDetect: true,
    automatedChecks: false,
    supportsDisconnect: false,
  }),
  "webshare-subtitles": descriptor({
    id: "webshare-subtitles",
    kind: "subtitle",
    name: text("Webshare Subtitles", "Titulky Webshare", "Webshare Untertitel"),
    description: text(
      "Look up missing subtitles by filename, including for local videos. Uses a separate Webshare sign-in.",
      "Hledá chybějící titulky podle názvu souboru i pro místní videa. Přihlášení je nezávislé na zdroji videí Webshare.",
      "Sucht fehlende Untertitel anhand des Dateinamens auch für lokale Videos. Separate Webshare-Anmeldung.",
    ),
    setupMode: "credentials",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
    documentationUrl: "https://webshare.cz/apidoc/",
  }),
  opensubtitles: descriptor({
    id: "opensubtitles",
    kind: "subtitle",
    name: text("OpenSubtitles", "OpenSubtitles", "OpenSubtitles"),
    description: text(
      "Search OpenSubtitles.com for missing subtitles by title, year, episode and language. Downloads use your API quota.",
      "Hledá chybějící titulky podle názvu, roku, epizody a jazyka na OpenSubtitles.com. Stažení čerpá kvótu API.",
      "Sucht auf OpenSubtitles.com nach Titel, Jahr, Folge und Sprache. Downloads zählen zum API-Kontingent.",
    ),
    setupMode: "api-key",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
    documentationUrl: "https://www.opensubtitles.com/en/consumers",
  }),
  "titulky-com": descriptor({
    id: "titulky-com",
    kind: "subtitle",
    name: text("Titulky.com", "Titulky.com", "Titulky.com"),
    description: text(
      "Find Czech and Slovak external subtitles.",
      "Vyhledávání českých a slovenských externích titulků.",
      "Tschechische und slowakische externe Untertitel finden.",
    ),
    setupMode: "informed-consent",
    planned: true,
    optional: true,
    canAutoDetect: false,
    automatedChecks: false,
    supportsDisconnect: true,
    documentationUrl: "https://www.titulky.com/",
  }),
  lingarr: descriptor({
    id: "lingarr",
    kind: "subtitle",
    name: text("Lingarr", "Lingarr", "Lingarr"),
    description: text(
      "Translate subtitles for your media library in advance with your own Lingarr server.",
      "Překládejte titulky pro svou knihovnu předem pomocí vlastního serveru Lingarr.",
      "Untertitel für deine Mediathek vorab mit deinem eigenen Lingarr-Server übersetzen.",
    ),
    setupMode: "informed-consent",
    planned: true,
    optional: true,
    canAutoDetect: false,
    automatedChecks: false,
    supportsDisconnect: true,
    documentationUrl: "https://lingarr.com/",
  }),
  "brave-search": descriptor({
    id: "brave-search",
    kind: "search",
    name: text("Brave Search", "Brave Search", "Brave Search"),
    description: text(
      "Optional web discovery for news and trends with a user-provided API key.",
      "Volitelné webové hledání novinek a trendů s API klíčem uživatele.",
      "Optionale Websuche nach Neuigkeiten und Trends mit eigenem API-Schlüssel.",
    ),
    setupMode: "api-key",
    planned: true,
    optional: true,
    canAutoDetect: false,
    automatedChecks: false,
    supportsDisconnect: true,
    documentationUrl: "https://brave.com/search/api/",
  }),
  "google-search": descriptor({
    id: "google-search",
    kind: "search",
    name: text("Google Search", "Vyhledávání Google", "Google Suche"),
    description: text(
      "Planned Google integration for web search.",
      "Plánovaná integrace vyhledávání Google na webu.",
      "Geplante Google-Integration für die Websuche.",
    ),
    setupMode: "informed-consent",
    planned: true,
    optional: true,
    canAutoDetect: false,
    automatedChecks: false,
    supportsDisconnect: true,
    documentationUrl: "https://www.google.com/",
  }),
  "cloudflare-sync": descriptor({
    id: "cloudflare-sync",
    kind: "sync",
    name: text(
      "Cloud sync",
      "Cloudová synchronizace",
      "Cloud-Synchronisierung",
    ),
    description: text(
      "Synchronize profiles, library and watch progress across home installations.",
      "Synchronizace profilů, knihovny a rozkoukanosti mezi domácími instalacemi.",
      "Profile, Mediathek und Wiedergabefortschritt zwischen Heiminstallationen synchronisieren.",
    ),
    setupMode: "device-pairing",
    optional: true,
    canAutoDetect: false,
    automatedChecks: true,
    supportsDisconnect: true,
  }),
  "google-drive": descriptor({
    id: "google-drive",
    kind: "sync",
    name: text("Google Drive", "Google Drive", "Google Drive"),
    description: text(
      "Planned integration for syncing supported user data with Google Drive.",
      "Plánovaná integrace synchronizace podporovaných uživatelských dat s Google Drive.",
      "Geplante Integration zur Synchronisierung unterstützter Benutzerdaten mit Google Drive.",
    ),
    setupMode: "informed-consent",
    planned: true,
    optional: true,
    canAutoDetect: false,
    automatedChecks: false,
    supportsDisconnect: true,
    documentationUrl: "https://drive.google.com/",
  }),
} as const satisfies Record<BuiltinIntegrationId, IntegrationDescriptor>;
