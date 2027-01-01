import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest,
} from "fastify";
import {
  DEFAULT_HARNESS_SETTINGS,
  DEFAULT_SUBTITLE_TRANSLATION,
  SubtitleTranslationSettingsSchema,
  SubtitleDictionarySchema,
  SubtitleTranslationAdminSchema,
  MovieGlossaryPairSchema,
  DEFAULT_MODEL_KEEP_ALIVE_MINUTES,
  ModelKeepAliveSchema,
  HarnessSettingsSchema,
  PlaybackPreferencesSchema,
  type SourceSelectionContext,
} from "@streamer-ai/contracts";
import { createHash, randomUUID } from "node:crypto";
import { subtitleWork } from "./services/subtitle-glossary.js";
import {
  customDictionaryTerms,
  movieGlossaryCatalog,
  movieGlossaryTerms,
} from "./services/movie-glossary.js";
import { SubtitleTranslationHarness } from "./services/subtitle-translation.js";
import { SavedTranscriptions } from "./services/saved-transcriptions.js";
import { titleLanguages } from "./services/title-languages.js";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  openStreamerDatabase,
  type StreamerDatabase,
} from "@streamer-ai/database";
import type {
  EpisodeSelection,
  MediaCandidateRef,
  MediaProvider,
  MetadataProvider,
  ProviderRegistry,
  SubtitleProvider,
  TitleSource,
} from "@streamer-ai/contracts";
import type { InferenceFetch } from "./integrations/ollama-preflight.js";
import { type FetchLike } from "./integrations/tmdb-client.js";
import type { ProviderFetch } from "./integrations/tmdb-api-client.js";
import { TmdbApiClient } from "./integrations/tmdb-api-client.js";
import { TmdbMetadataProvider } from "./integrations/tmdb-metadata-provider.js";
import { WikipediaSearchProvider } from "./integrations/wikipedia-search-provider.js";
import {
  createBundledMediaServices,
  type MediaServiceFactory,
} from "./integrations/bundled-media-services.js";
import type { DownloadProvider } from "./integrations/download-provider.js";
import { LocalMediaProvider } from "./integrations/local-media-provider.js";
import { MediaSourcePreferenceStore } from "./services/media-source-preferences.js";
import {
  requestDisplayHeight,
  withRequestDisplayHeight,
} from "./services/request-display.js";
import { registerMediaSourcePreferenceRoutes } from "./routes/media-source-preferences.js";
import { registerSourceFeedbackRoutes } from "./routes/source-feedback.js";
import { registerSourceAiPickRoutes } from "./routes/source-ai-pick.js";
import { OllamaAgentProvider } from "./integrations/ollama-agent-provider.js";
import { discoverOllamaModels } from "./integrations/ollama-model-catalog.js";
import { discoveryTierForAgent } from "./integrations/agent-model-catalog.js";
import { AgentRouter } from "./integrations/agent-router.js";
import { BuiltinInference } from "./services/builtin-inference.js";
import { ManagedOllama } from "./services/managed-ollama.js";
import { StreamerToolService } from "./mcp/streamer-tools.js";
import {
  McpAccessTokens,
  McpHostInstaller,
  resolveMcpBridge,
  resolveMcpScript,
  type McpBridgeCommand,
  type McpHostEnvironment,
} from "./mcp/mcp-host-installer.js";
import { registerMcpHostRoutes } from "./routes/mcp-hosts.js";
import { McpConnectorTickets } from "./mcp/mcp-connector.js";
import { DesktopAgentHost } from "./integrations/desktop-agent-host.js";
import { CustomLocalAgent } from "./integrations/custom-local-agent.js";
import { RemoteApiAgent } from "./integrations/remote-api-agent.js";
import {
  manualAgentSettingKey,
  parseManualAgentConfig,
  type ManualAgentConfig,
} from "./integrations/manual-agent-config.js";
import { AdapterRegistry } from "./integrations/provider-registry.js";
import {
  createAppLogger,
  createDiagnosticLogBuffer,
  logDiscoveryEvent,
} from "./logging.js";
import { registerSystemRoutes } from "./routes/system.js";
import { registerContentRoutes } from "./routes/content.js";
import { registerInferenceRoutes } from "./routes/inference.js";
import {
  registerPlaybackRoutes,
  type ExternalSubtitleSource,
} from "./routes/playback.js";
import { registerTmdbRoutes } from "./routes/tmdb.js";
import { registerLocalFilesRoutes } from "./routes/local-files.js";
import {
  registerDirectSearchRoutes,
  type DirectSearchBackend,
} from "./routes/direct-search.js";
import { registerEnvironmentRoutes } from "./routes/environment.js";
import {
  OpenMeteoClient,
  type EnvironmentFetch,
} from "./integrations/open-meteo-client.js";
import { EnvironmentWeatherService } from "./services/environment-weather.js";
import { StreamerCore } from "./services/streamer-core.js";
import {
  ensureDefaultSubtitleFolder,
  localSubtitles,
  registerSubtitleLookup,
  subtitleLookupSettings,
} from "./services/local-subtitles.js";
import { LocalMediaLibrary } from "./services/local-media-library.js";
import { OfflineDownloadManager } from "./services/offline-download-manager.js";
import { OpenSubtitles } from "./integrations/open-subtitles.js";
import { MultiSourceExternalSubtitleService } from "./services/multi-source-subtitle-service.js";
import type { StreamerContentProvider } from "./services/content-provider.js";
import {
  LiveContentCoordinator,
  type HarnessInference,
} from "./services/live-content-coordinator.js";
import {
  InMemoryPlaybackTicketStore,
  type PlaybackTicketStore,
} from "./services/playback-ticket-store.js";
import {
  FfmpegPlaybackMediaEngine,
  type PlaybackMediaEngine,
} from "./services/playback-media-engine.js";
import {
  SqliteIntegrationStateStore,
  type IntegrationStateStore,
} from "./stores/integration-state-store.js";
import {
  createSecretStore,
  EncryptedFileSecretStore,
  type SecretStore,
} from "./stores/secret-store.js";
import { readRuntimeConfig, type RuntimeConfig } from "./runtime-config.js";
import { AccountScopedSecretStore } from "./stores/account-integrations.js";
import {
  readHouseholdSetting,
  writeHouseholdSetting,
} from "./stores/household-settings.js";
import { AccountAuthService } from "./services/account-auth.js";
import { AccountSyncService } from "./services/account-sync.js";
import { registerDeploymentRoutes } from "./routes/deployment.js";
import { OFFICIAL_BUILD } from "./version.js";
import { DEFAULT_ACCOUNT_SERVICE_URL } from "./runtime-config.js";
import { registerBugReports } from "./routes/bug-reports.js";
import { LocalAccessService } from "./services/local-access.js";
import { EncryptedHouseholdService } from "./services/encrypted-household.js";
import { EncryptedCheckpointTransport } from "./services/encrypted-sync-transport.js";
import { AutomaticHouseholdBackup } from "./services/automatic-household-backup.js";
import { HouseholdCloudService } from "./services/household-cloud.js";
import { registerHouseholdMerge } from "./services/household-merge.js";
import { HouseholdBackupScheduler } from "./services/household-backup-schedule.js";
import { householdPendingKey } from "./services/household-state.js";
import { startHouseholdDiscovery } from "./services/server-discovery.js";
import { registerEncryptedHouseholdRoutes } from "./routes/encrypted-household.js";
import { registerServerAiSetupRoutes } from "./routes/ollama-setup.js";
import { registerServerUpdateRoutes } from "./routes/server-updates.js";
import { ServerUpdateService } from "./services/server-updates.js";
import { SERVER_VERSION } from "./version.js";
import { ServerAiSetupService } from "./services/ollama-setup.js";
import { FasterWhisperRuntime } from "./services/faster-whisper-runtime.js";
import {
  FasterWhisperTranscriber,
  type SubtitleTranscriber,
} from "./services/subtitle-transcription.js";
import { SpeechService } from "./services/speech.js";
import { registerSpeechRoutes } from "./routes/speech.js";
import { registerPluginRoutes } from "./routes/plugins.js";
import { PluginManager } from "./plugins/manager.js";
import { BundledServices } from "./plugins/bundled.js";
import { PluginRuntime } from "./plugins/runtime.js";
import { pluginTransport, type PluginTransport } from "./plugins/transport.js";

export interface CreateAppOptions {
  plugins?: {
    officialKey?: string;
    officialUrl?: string;
    transport?: PluginTransport;
  };
  /** Test seam: the stdio bridge command written into agent host configs. */
  mcpBridge?: McpBridgeCommand;
  /** Test seam: the user-side agent connector command. */
  mcpConnector?: McpBridgeCommand | null;
  /** Test seam: where agent host configurations are looked up. */
  mcpHostEnvironment?: () => McpHostEnvironment;
  accountServiceUrl?: string | null;
  accountFetch?: typeof fetch;
  environment?: string;
  logger?: FastifyBaseLogger | false;
  fetch?: FetchLike;
  wikipediaFetch?: typeof fetch;
  providerFetch?: ProviderFetch;
  inferenceFetch?: InferenceFetch;
  remoteApiFetch?: typeof fetch;
  /** Optional, fixed-host Open-Meteo transport, independent of media providers. */
  environmentFetch?: EnvironmentFetch;
  now?: () => Date;
  tmdbTimeoutMs?: number;
  secretStore?: SecretStore;
  integrationStateStore?: IntegrationStateStore;
  database?: StreamerDatabase;
  databaseFilename?: string;
  contentProvider?: StreamerContentProvider;
  /** Fast Search backend; defaults to the live source coordinator. */
  directSearch?: DirectSearchBackend;
  /** Replace the bundled remote media services at server startup. */
  bundledMediaServices?: readonly MediaServiceFactory[];
  /** Additional trusted connector adapters. Their descriptors are registered for setup. */
  metadataProviders?: readonly MetadataProvider[];
  mediaProviders?: readonly MediaProvider[];
  downloadProviders?: readonly DownloadProvider[];
  subtitleProviders?: ProviderRegistry<SubtitleProvider>;
  runtimeConfig?: RuntimeConfig;
  playbackTicketStore?: PlaybackTicketStore;
  /** Server self-update offer; defaults to the installed release environment. */
  serverUpdates?: ServerUpdateService;
  playbackMediaEngine?: PlaybackMediaEngine;
  subtitleTranscriber?: SubtitleTranscriber;
  externalSubtitleSource?: ExternalSubtitleSource;
  /** Replace the native folder dialog in tests or a desktop host. */
  localFolderPicker?: () => Promise<string | null>;
}

function defaultFetch(): FetchLike {
  return async (url, options) => globalThis.fetch(url, options);
}

function defaultInferenceFetch(): InferenceFetch {
  return async (url, options) => globalThis.fetch(url, options);
}

function defaultProviderFetch(): ProviderFetch {
  return async (url, options) => globalThis.fetch(url, options);
}

function createStores(
  options: CreateAppOptions,
  database: StreamerDatabase,
  environment: string,
  runtimeConfig: RuntimeConfig,
) {
  let configuredSecretStore = options.secretStore;
  if (
    configuredSecretStore === undefined &&
    runtimeConfig.secrets.backend === "encrypted-file"
  ) {
    const keyFilename = runtimeConfig.secrets.keyFile;
    if (keyFilename === null) {
      throw new Error(
        "STREAMERAI_SECRET_KEY_FILE is required for encrypted-file secret storage.",
      );
    }
    configuredSecretStore = new EncryptedFileSecretStore({
      filename: runtimeConfig.secrets.vaultFile,
      keyFilename,
    });
  }
  const secretStore = new AccountScopedSecretStore(
    database,
    createSecretStore({ adapter: configuredSecretStore }),
  );
  const integrationStateStore =
    options.integrationStateStore ?? new SqliteIntegrationStateStore(database);

  if (
    environment === "production" &&
    (!secretStore.isPersistent ||
      !secretStore.capabilities.encryptedAtRest ||
      !integrationStateStore.isPersistent)
  ) {
    throw new Error(
      "Production requires an encrypted persistent SecretStore and a persistent IntegrationStateStore.",
    );
  }

  return { secretStore, integrationStateStore, environment };
}

export function createApp(options: CreateAppOptions = {}): FastifyInstance {
  const internalAccountToken = randomUUID();
  const now = options.now ?? (() => new Date());
  const environment =
    options.environment ??
    options.runtimeConfig?.environment ??
    process.env.NODE_ENV ??
    "development";
  const runtimeConfig =
    options.runtimeConfig ??
    readRuntimeConfig({ ...process.env, NODE_ENV: environment });
  const ownsDatabase = options.database === undefined;
  let database = options.database;
  if (database === undefined) {
    const filename =
      options.databaseFilename ??
      (environment === "test"
        ? ":memory:"
        : resolve(runtimeConfig.server.dataDir, "streamer-ai.db"));
    if (filename !== ":memory:")
      mkdirSync(resolve(filename, ".."), { recursive: true });
    database = openStreamerDatabase({ filename, clock: now });
  }
  const activeInferenceConfig = { ...runtimeConfig.inference };
  const keepAliveKey = (accountId: string) => `agent.keepAlive.${accountId}`;
  const readKeepAlive = (accountId: string) =>
    ModelKeepAliveSchema.safeParse(
      database.settings.get(keepAliveKey(accountId)),
    ).data ?? { minutes: DEFAULT_MODEL_KEEP_ALIVE_MINUTES };
  const keepAliveMinutes = (profileId: string) =>
    readKeepAlive(
      database.profiles.get(profileId)?.accountId ??
        database.accounts.getHousehold().id,
    ).minutes;
  const profileInferenceConfigs = new Map<string, RuntimeConfig["inference"]>();
  const configForProfile = (profileId: string) => {
    const cached = profileInferenceConfigs.get(profileId);
    if (cached) return selectedOllamaConfig(profileId, cached);
    const config = { ...runtimeConfig.inference };
    const stored = readHouseholdSetting<unknown>(
      database,
      manualAgentSettingKey,
      profileId,
    );
    if (stored !== null) {
      try {
        Object.assign(config, parseManualAgentConfig(stored));
      } catch {
        // Invalid saved values leave this profile on the server defaults.
      }
    }
    profileInferenceConfigs.set(profileId, config);
    return selectedOllamaConfig(profileId, config);
  };
  function selectedOllamaConfig(
    profileId: string,
    config: RuntimeConfig["inference"],
  ): RuntimeConfig["inference"] {
    const selection = agent.selection(profileId);
    const localConfig = {
      ...config,
      keepAliveMinutes: keepAliveMinutes(profileId),
    };
    return selection.mode === "api" && selection.provider === "ollama"
      ? {
          ...localConfig,
          ...(selection.model ? { model: selection.model } : {}),
          contextTokens: agent.contextTokens(profileId, config.contextTokens),
        }
      : localConfig;
  }
  const isManualAgent = (profileId: string) =>
    readHouseholdSetting<unknown>(
      database,
      manualAgentSettingKey,
      profileId,
    ) !== null;
  const stores = createStores(options, database, environment, runtimeConfig);
  const playbackTicketStore =
    options.playbackTicketStore ?? new InMemoryPlaybackTicketStore(now);
  const playbackMediaEngine =
    options.playbackMediaEngine ?? new FfmpegPlaybackMediaEngine();
  const localMediaLibrary = new LocalMediaLibrary(database, now);
  const officialKey =
    options.plugins?.officialKey ??
    process.env.STREAMERAI_MARKETPLACE_PUBLIC_KEY;
  const canManageServices = (request: FastifyRequest): boolean =>
    !request.headers["x-streamer-mcp-token"] &&
    !request.headers["x-streamer-internal-token"] &&
    (localAccess.enabled
      ? localAccess.isOwner(request)
      : environment !== "production" ||
        ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.ip));
  const mediaServices = createBundledMediaServices(
    {
      secretStore: stores.secretStore,
      integrationStateStore: stores.integrationStateStore,
      profileExists: (profileId) => database.profiles.get(profileId) !== null,
      fetch: options.providerFetch ?? defaultProviderFetch(),
      now,
      isOwner: canManageServices,
      accountId: (profileId) => database.profiles.get(profileId)?.accountId,
      revoke: (id) => playbackTicketStore.revokeProvider?.(id),
      onRevoke: (listener) => playbackTicketStore.onRevoke?.(listener),
      mediaSignal: (id) => bundled.lifetime(id),
      searchLimit: (id) => bundled.searchLimit(id),
      issuePlaybackTicket: (input) => {
        bundled.lifetime(input.providerId).throwIfAborted();
        return playbackTicketStore.issue(input);
      },
      probeMedia: (url) => playbackMediaEngine.probe(url),
      diagnostic: (event) => logDiscoveryEvent(app.log, event),
      externalSubtitleSource: options.externalSubtitleSource,
    },
    options.bundledMediaServices,
  );
  const bundled: BundledServices = new BundledServices(
    database,
    stores.secretStore,
    stores.integrationStateStore,
    new Set([
      "tmdb",
      "opensubtitles",
      ...(mediaServices.webshareSubtitles ? ["webshare-subtitles"] : []),
      ...mediaServices.providers.map((provider) => provider.descriptor().id),
    ]),
    () =>
      accountSync?.status(database.accounts.getHousehold().id).configured ===
      true,
    !!officialKey,
    (id) => {
      playbackTicketStore.revokeProvider?.(id);
      offlineDownloads.cancelProvider(id);
    },
  );
  stores.integrationStateStore = bundled.activeStore();
  const offlineDownloads = new OfflineDownloadManager(
    database,
    localMediaLibrary,
    [...mediaServices.downloads, ...(options.downloadProviders ?? [])],
    globalThis.fetch,
    (id) => bundled.downloads(id),
  );
  const playbackFor = (id: string) => {
    const policy = mediaServices.playbackFor(id);
    if (!policy || bundled.siblingSubtitles(id)) return policy;
    return {
      ...policy,
      siblingSubtitles: undefined,
    };
  };
  const metadata = new AdapterRegistry("metadata", [
    new TmdbMetadataProvider({
      client: new TmdbApiClient({
        secretStore: stores.secretStore,
        fetch: options.providerFetch ?? defaultProviderFetch(),
        timeoutMs: options.tmdbTimeoutMs ?? 8_000,
      }),
      now,
    }),
    ...(options.metadataProviders ?? []),
  ]);
  const media = new AdapterRegistry("media", [
    ...mediaServices.providers,
    new LocalMediaProvider(
      localMediaLibrary,
      (input) => playbackTicketStore.issue(input),
      now,
    ),
    new LocalMediaProvider(
      localMediaLibrary,
      (input) => playbackTicketStore.issue(input),
      now,
      "downloaded",
    ),
    ...(options.mediaProviders ?? []),
  ]);
  const sourcePreferences = new MediaSourcePreferenceStore(database);
  const mediaProviderOrder = (profileId: string) =>
    sourcePreferences.order(
      profileId,
      media
        .list()
        .map((provider) => provider.descriptor().id)
        .filter((id) => bundled.available(id)),
    );
  const mediaSourceMode = (profileId: string) =>
    sourcePreferences.mode(profileId);
  const playbackPreferences = (saved: unknown) =>
    PlaybackPreferencesSchema.safeParse(saved ?? {}).data ??
    PlaybackPreferencesSchema.parse({});
  const sourceSelectionContext = (
    profileId: string,
    title: string,
    originalTitle?: string | null,
    titleId?: string,
  ): SourceSelectionContext => {
    const profile = database.profiles.get(profileId);
    return {
      title,
      originalTitle,
      titleLanguages: titleLanguages(profile, titleId),
      correctness: (() => {
        const items =
          profile &&
          titleId &&
          profile.preferences.sourceFeedbackEnabled !== false
            ? database.sourceFeedback
                .list(profile.accountId, titleId)
                .map((item) => item.payload)
            : [];
        return (source) => {
          return items
            .filter(
              (item) =>
                item.providerId === source.providerId &&
                item.candidateId === source.candidateId &&
                (source.seasonNumber === undefined ||
                  (item.seasonNumber === source.seasonNumber &&
                    item.episodeNumber === source.episodeNumber)),
            )
            .reduce(
              (total, item) =>
                total +
                (item.vote === "up" ? 1 : item.vote === "down" ? -1 : 0),
              0,
            );
        };
      })(),
      playback: playbackPreferences(profile?.preferences.playback),
      displayHeight: requestDisplayHeight(),
      preferences: {
        ...sourcePreferences.get(profileId),
        providerOrder: mediaProviderOrder(profileId),
      },
    };
  };
  const subtitleProviders = new AdapterRegistry<SubtitleProvider>(
    "subtitle",
    options.subtitleProviders?.list() ?? [],
  );
  const ollamaAgent = new OllamaAgentProvider({
    config: activeInferenceConfig,
    configForProfile,
    now,
    diagnostic: (event) => logDiscoveryEvent(app.log, event),
  });
  const remoteApi = new RemoteApiAgent(
    stores.secretStore,
    options.remoteApiFetch ?? fetch,
    now,
  );
  const inferenceFetcher = options.inferenceFetch ?? defaultInferenceFetch();
  const builtin = new BuiltinInference(
    database,
    resolve(runtimeConfig.server.dataDir, "inference"),
    (profileId) => keepAliveMinutes(profileId) * 60_000,
  );
  const cliHost = new DesktopAgentHost((event) =>
    app.log.info(event, "Local agent lifecycle"),
  );
  const agent = new AgentRouter(
    database,
    runtimeConfig.agent,
    ollamaAgent,
    remoteApi,
    new StreamerToolService(
      `http://127.0.0.1:${runtimeConfig.server.port}`,
      undefined,
      undefined,
      internalAccountToken,
    ),
    now,
    cliHost,
    async (profileId) =>
      (await stores.integrationStateStore.get("ollama", profileId))
        ?.configured === true,
    (profileId) =>
      discoverOllamaModels(inferenceFetcher, configForProfile(profileId)),
    new CustomLocalAgent(database, options.remoteApiFetch ?? fetch, now),
    builtin,
  );
  const agentInferenceForProfile = (profileId: string): HarnessInference => {
    const selection = agent.selection(profileId);
    const { provider, reasoningEffort } = selection;
    const selectedModel =
      selection.model ??
      agent.cachedRecommendedModel(profileId, provider, reasoningEffort);
    if (provider === "ollama") {
      const { model, contextTokens, maxOutputTokens, discoveryTier } =
        configForProfile(profileId);
      return {
        model: selectedModel ?? model,
        contextTokens,
        maxOutputTokens,
        discoveryTier,
      };
    }
    if (provider === "builtin")
      return {
        model: selectedModel ?? provider,
        contextTokens: selection.contextTokens ?? 4096,
        maxOutputTokens: 512,
      };
    return {
      model: selectedModel ?? provider,
      contextTokens: selection.contextTokens ?? 8192,
      maxOutputTokens: 1024,
      discoveryTier: discoveryTierForAgent(
        provider,
        selectedModel ?? undefined,
      ),
    };
  };
  const providerDescriptors = [
    ...metadata.list().map((provider) => provider.descriptor()),
    ...media
      .list()
      .map((provider) => provider.descriptor())
      .filter((item) => item.id !== "downloaded"),
    ...subtitleProviders.list().map((provider) => provider.descriptor()),
    ollamaAgent.descriptor(),
  ];
  const providerIds = new Set<string>();
  for (const descriptor of providerDescriptors) {
    if (providerIds.has(descriptor.id))
      throw new Error(
        `Provider '${descriptor.id}' is registered in more than one family.`,
      );
    providerIds.add(descriptor.id);
  }
  type SavedEpisodeCandidate = {
    episode: EpisodeSelection;
    ref: MediaCandidateRef;
  };
  const episodeCandidateKey = (titleId: string) =>
    `series-candidates:${createHash("sha256").update(titleId).digest("hex")}`;
  const loadEpisodeCandidates = (titleId: string): SavedEpisodeCandidate[] =>
    database.settings.get<SavedEpisodeCandidate[]>(
      episodeCandidateKey(titleId),
    ) ?? [];
  const saveEpisodeCandidate = (
    titleId: string,
    episode: EpisodeSelection,
    ref: MediaCandidateRef,
  ) => {
    const known = loadEpisodeCandidates(titleId);
    if (
      known.some(
        (item) =>
          item.episode.seasonNumber === episode.seasonNumber &&
          item.episode.episodeNumber === episode.episodeNumber &&
          item.ref.providerId === ref.providerId &&
          item.ref.candidateId === ref.candidateId,
      )
    )
      return;
    database.settings.set(
      episodeCandidateKey(titleId),
      [...known, { episode, ref }].slice(-1_000),
    );
  };
  const failureCacheKey = (profileId: string) => `source-failures:${profileId}`;
  const failureRefKey = (profileId: string, ref: MediaCandidateRef) =>
    JSON.stringify([
      ref.providerId,
      database.integrations.getSecretRef(ref.providerId, profileId),
      ref.candidateId,
    ]);
  const sourceFailureCache = {
    isUnavailable(profileId: string, ref: MediaCandidateRef) {
      const failures = database.settings.get<Record<string, number>>(
        failureCacheKey(profileId),
      );
      return (failures?.[failureRefKey(profileId, ref)] ?? 0) > now().getTime();
    },
    setUnavailable(profileId: string, ref: MediaCandidateRef, until: number) {
      const key = failureCacheKey(profileId);
      const entries = database.settings.get<Record<string, number>>(key) ?? {};
      const refKey = failureRefKey(profileId, ref);
      if (until === 0 && entries[refKey] === undefined) return;
      const timestamp = now().getTime();
      const active = Object.entries(entries).filter(
        ([id, expires]) => id !== refKey && expires > timestamp,
      );
      if (until > timestamp) active.push([refKey, until]);
      database.settings.set(key, Object.fromEntries(active.slice(-512)));
    },
  };
  const savePlaybackSource = (titleId: string, source: TitleSource) => {
    const stored = database.titles.get(titleId);
    if (!stored) return;
    const { createdAt: _createdAt, updatedAt: _updatedAt, ...title } = stored;
    const checkedAt = source.checkedAt;
    database.titles.upsert({
      ...title,
      availability:
        title.kind === "movie" || title.seriesCoverage?.complete
          ? "available"
          : "partial",
      availabilityCheckedAt: checkedAt,
      availabilityProvider: source.providerId,
      availabilityProvenance: {
        providerId: source.providerId,
        connectorVersion:
          media.get(source.providerId)?.descriptor().connectorVersion ?? "1",
        retrievedAt: checkedAt,
        confidence: 1,
        validationState: "verified",
        expiresAt: null,
      },
      formats: [
        source.format,
        ...title.formats.filter(
          (format) => JSON.stringify(format) !== JSON.stringify(source.format),
        ),
      ].slice(0, 24),
      sources: [source],
    });
  };
  const searchSnapshotKey = (profileId: string, titleId: string) =>
    `source-search:${createHash("sha256")
      .update(JSON.stringify([profileId, titleId]))
      .digest("hex")}`;
  const loadTitleSources = (profileId: string, titleId: string) => {
    const checked = database.settings.get<Record<string, string>>(
      searchSnapshotKey(profileId, titleId),
    );
    if (!checked) return [];
    return (database.titles.get(titleId)?.sources ?? []).flatMap((source) => {
      const checkedAt = checked[failureRefKey(profileId, source)];
      return checkedAt ? [{ ...source, checkedAt }] : [];
    });
  };
  const rememberTitleSources = (
    profileId: string,
    titleId: string,
    sources: TitleSource[],
  ) => {
    const key = searchSnapshotKey(profileId, titleId);
    const previous = database.settings.get<Record<string, string>>(key) ?? {};
    const checked = new Map(Object.entries(previous));
    let updated = false;
    for (const source of sources) {
      const ref = failureRefKey(profileId, source);
      if ((checked.get(ref) ?? "") >= source.checkedAt) continue;
      checked.set(ref, source.checkedAt);
      updated = true;
    }
    if (updated)
      database.settings.set(
        key,
        Object.fromEntries(
          [...checked].sort((a, b) => b[1].localeCompare(a[1])).slice(0, 1_000),
        ),
      );
  };
  const harnessKey = (accountId: string) => `agent.harness.${accountId}`;
  const readHarness = (accountId: string) => {
    const stored = database.settings.get(harnessKey(accountId));
    if (stored === null) return DEFAULT_HARNESS_SETTINGS;
    const settings = HarnessSettingsSchema.partial().safeParse(stored);
    // A damaged record must not silently re-enable external searches.
    return settings.success
      ? { ...DEFAULT_HARNESS_SETTINGS, ...settings.data }
      : { ...DEFAULT_HARNESS_SETTINGS, wikipedia: false };
  };
  const wikipedia = new WikipediaSearchProvider(options.wikipediaFetch);
  const contentProvider =
    options.contentProvider ??
    (environment === "production"
      ? new LiveContentCoordinator({
          agent,
          wikipedia,
          harnessForProfile: (profileId) =>
            readHarness(database.profiles.getRequired(profileId).accountId),
          agentReady: async (profileId) => {
            const selection = agent.selection(profileId);
            if (selection.mode === "disabled" || selection.mode === "mcp")
              return false;
            return (await agent.status(profileId)).available;
          },
          metadata,
          media,
          mediaProviderOrder,
          hasDownloads: () => localMediaLibrary.hasDownloads(),
          mediaSourceMode,
          sourceSelectionContext,
          integrationStateStore: stores.integrationStateStore,
          secretRefForProvider: (providerId, profileId) =>
            database.integrations.getSecretRef(providerId, profileId),
          inference: activeInferenceConfig,
          inferenceForProfile: agentInferenceForProfile,
          localeForProfile: (profileId) =>
            database.profiles.get(profileId)?.locale ?? "en",
          loadEpisodeCandidates,
          saveEpisodeCandidate,
          savePlaybackSource,
          loadTitleSources,
          rememberTitleSources,
          sourceFailureCache,
          now,
          diagnostic: (event) => logDiscoveryEvent(app.log, event),
          discoveryBudgetMsForProfile: (profileId) =>
            (agent.selection(profileId).reasoningEffort ?? "low") === "none"
              ? 55_000
              : 110_000,
        })
      : undefined);
  const core = new StreamerCore(
    database,
    now,
    contentProvider,
    (profileId, providerId, source) =>
      media.get(providerId) !== null &&
      (providerId === "downloaded"
        ? localMediaLibrary.hasDownloads()
        : stores.integrationStateStore.isConfigured(providerId, profileId)) &&
      (!source || !sourceFailureCache.isUnavailable(profileId, source)),
    mediaProviderOrder,
    mediaSourceMode,
    sourceSelectionContext,
    (profileId, titleId, sources) => ({
      downloadLinks: offlineDownloads.sourceLinks(profileId, titleId, sources),
      localSourceGroups: localMediaLibrary.duplicateSourceGroups(sources),
    }),
    (id) => offlineDownloads.supports(id),
  );
  const diagnosticLogs = createDiagnosticLogBuffer();
  const capturesLogs = options.logger === undefined;
  const app =
    options.logger === false
      ? Fastify({ logger: false, bodyLimit: 64 * 1024 })
      : Fastify({
          loggerInstance:
            options.logger ??
            createAppLogger({
              level: runtimeConfig.server.logLevel,
              destination: {
                write(chunk: string) {
                  diagnosticLogs.capture(chunk);
                  process.stdout.write(chunk);
                },
              },
            }),
          bodyLimit: 64 * 1024,
        });

  if (database.migrationBackupPath) {
    app.log.info(
      {
        code: "ACCOUNT_MIGRATION_BACKUP",
        filename: database.migrationBackupPath,
      },
      "Verified database backup created before the account migration",
    );
  }
  const accountServiceUrl =
    options.accountServiceUrl !== undefined
      ? options.accountServiceUrl
      : (runtimeConfig.accounts?.serviceUrl ?? null);
  const localAccess = new LocalAccessService(database, {
    enabled: runtimeConfig.deployment?.accessMode === "paired",
    dataDirectory: runtimeConfig.server.dataDir,
    origin: runtimeConfig.accounts?.webOrigin ?? "http://localhost:5173",
    apiPort: runtimeConfig.server.port,
    now,
    onRevoke: () => playbackTicketStore.revokeActive(),
    verifyMasterPin: (pin) => accountAuth.authorizeHouseholdPin(pin),
    householdStatus: () => accountAuth.installationHouseholdStatus(),
    advertiseUrl: runtimeConfig.deployment?.advertiseUrl,
    discoveryEnabled: runtimeConfig.deployment?.discoveryEnabled,
    cloud: accountServiceUrl
      ? {
          url: accountServiceUrl,
          getCredential: (accountId) => accountAuth.getCredential(accountId),
          fetch: options.accountFetch,
        }
      : undefined,
  });
  localAccess.register(app);
  const accountSync: AccountSyncService | undefined = accountServiceUrl
    ? new AccountSyncService(
        database,
        accountServiceUrl,
        options.accountFetch ?? fetch,
        now,
        {
          getCredential: (accountId) => accountAuth.getCredential(accountId),
          prepareSync: (accountId, credential, expectedCloudUserId) =>
            accountAuth.prepareCloudSync(
              accountId,
              credential,
              expectedCloudUserId,
            ),
          onAuthenticationFailure: async (
            accountId,
            credential,
            expectedCloudUserId,
          ) =>
            (await accountAuth.confirmDeletedAccount(
              accountId,
              credential.token,
              expectedCloudUserId,
            )) === "deleted",
        },
      )
    : undefined;
  const mcpAccessTokens = new McpAccessTokens(stores.secretStore);
  const accountAuth: AccountAuthService = new AccountAuthService({
    database,
    secretStore: stores.secretStore,
    serviceUrl: accountServiceUrl,
    webOrigin: runtimeConfig.accounts?.webOrigin ?? "http://localhost:5173",
    fetch: options.accountFetch,
    now,
    internalToken: internalAccountToken,
    mcpAccess: mcpAccessTokens,
    tickets: playbackTicketStore,
    sync: accountSync,
    localAccess,
  });
  accountAuth.register(app);
  const localHttps = Number(process.env.STREAMERAI_HTTPS_PORT ?? 8443);
  cliHost.register(app, canManageServices, localHttps);
  app.get("/api/v1/admin/network", async (request, reply) => {
    if (!canManageServices(request)) return reply.code(403).send();
    if (process.env.STREAMERAI_MANAGED_NETWORK !== "1")
      return { managed: false };
    const ports = [
      localHttps,
      runtimeConfig.server.port,
      Number(process.env.STREAMERAI_TUNNEL_PORT),
    ];
    const { createConnection } = await import("node:net");
    const listening = await Promise.all(
      ports.map(
        (port) =>
          new Promise<boolean>((resolve) => {
            const socket = createConnection({ host: "127.0.0.1", port });
            function done(ok: boolean) {
              socket.destroy();
              resolve(ok);
            }
            socket.setTimeout(1500, () => done(false));
            socket.once("connect", () => done(true));
            socket.once("error", () => done(false));
          }),
      ),
    );
    return reply
      .header("cache-control", "no-store")
      .send({ managed: true, platform: process.platform, ports, listening });
  });
  const runtime = new PluginRuntime(
    options.plugins?.transport ?? pluginTransport,
    now,
    subtitleProviders,
    (active) => {
      if (contentProvider instanceof LiveContentCoordinator)
        contentProvider.replaceMetadataPlugins(metadata, active);
    },
  );
  const plugins = new PluginManager({
    now,
    settings: database.settings,
    reserved: providerIds,
    officialKey,
    media: bundled,
    officialUrl:
      options.plugins?.officialUrl ??
      (process.env.STREAMERAI_MARKETPLACE_URL || undefined),
    transport: options.plugins?.transport,
    prepare: (packages) => runtime.prepare(packages),
  });
  registerPluginRoutes(app, plugins, canManageServices, bundled);
  const openSubtitles = new OpenSubtitles(
    options.providerFetch ?? defaultProviderFetch(),
    stores.secretStore,
    now,
    () => bundled.lifetime("opensubtitles"),
  );
  openSubtitles.register(
    app,
    stores.integrationStateStore,
    (id) => database.profiles.get(id) !== null,
  );
  if (environment !== "test") plugins.start();
  const transcriber =
    options.subtitleTranscriber ??
    new FasterWhisperTranscriber(
      new FasterWhisperRuntime(
        resolve(runtimeConfig.server.dataDir, "transcription"),
      ),
    );
  app.get("/api/v1/admin/transcription", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (localAccess.enabled && !localAccess.isOwner(request))
      return reply
        .code(403)
        .send({ error: { code: "INSTALLATION_OWNER_REQUIRED" } });
    return transcriber.status();
  });
  app.post("/api/v1/admin/transcription/prepare", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (localAccess.enabled && !localAccess.isOwner(request))
      return reply
        .code(403)
        .send({ error: { code: "INSTALLATION_OWNER_REQUIRED" } });
    if (!transcriber.status().supported)
      return reply.code(409).send({ error: { code: "UNSUPPORTED_PLATFORM" } });
    const update =
      (request.body as { update?: unknown } | undefined)?.update === true;
    const status = transcriber.status();
    if (update && (!status.ready || status.busy))
      return reply.code(409).send({ error: { code: "TRANSCRIPTION_BUSY" } });
    void transcriber.prepare(update).catch(() => undefined);
    return reply.code(202).send(transcriber.status());
  });
  app.delete("/api/v1/admin/transcription/model", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (localAccess.enabled && !localAccess.isOwner(request))
      return reply
        .code(403)
        .send({ error: { code: "INSTALLATION_OWNER_REQUIRED" } });
    if (transcriber.status().busy)
      return reply.code(409).send({ error: { code: "TRANSCRIPTION_BUSY" } });
    try {
      await transcriber.remove();
    } catch {
      return reply
        .code(500)
        .send({ error: { code: "TRANSCRIPTION_REMOVE_FAILED" } });
    }
    return transcriber.status();
  });
  registerSpeechRoutes(app, {
    service: new SpeechService(resolve(runtimeConfig.server.dataDir, "speech")),
    requireOwner: (request, reply) => {
      if (!localAccess.enabled || localAccess.isOwner(request)) return true;
      reply.code(403).send({ error: { code: "INSTALLATION_OWNER_REQUIRED" } });
      return false;
    },
    requireProfile: (request, reply) => {
      const profileId = (request.params as { profileId: string }).profileId;
      const profile = database.profiles.get(profileId);
      if (
        (!localAccess.enabled || localAccess.actor(request)) &&
        profile?.accountId === accountAuth.account(request).id
      )
        return true;
      reply.code(403).send({ error: { code: "PROFILE_ACCESS_DENIED" } });
      return false;
    },
  });
  registerBugReports(
    app,
    database,
    stores.secretStore,
    (request) =>
      localAccess.isOwner(request) ||
      (!localAccess.enabled && environment !== "production"),
    () => diagnosticLogs.snapshot(),
    OFFICIAL_BUILD && accountServiceUrl === DEFAULT_ACCOUNT_SERVICE_URL
      ? async () =>
          (await accountAuth.getCredential(database.accounts.getHousehold().id))
            ?.token ?? null
      : undefined,
  );
  registerDeploymentRoutes(
    app,
    capturesLogs ? () => diagnosticLogs.snapshot() : undefined,
  );
  const mcpConnector = () =>
    options.mcpConnector !== undefined
      ? options.mcpConnector
      : resolveMcpScript("connect");
  registerMcpHostRoutes(app, {
    installer: new McpHostInstaller({
      tokens: mcpAccessTokens,
      baseUrl: `http://127.0.0.1:${runtimeConfig.server.port}`,
      bridge: () => options.mcpBridge ?? resolveMcpBridge(),
      connector: mcpConnector,
      environment: options.mcpHostEnvironment,
    }),
    canManage: (request) =>
      !localAccess.enabled || localAccess.isOwner(request),
    tokens: mcpAccessTokens,
    tickets: new McpConnectorTickets(mcpAccessTokens),
    connector: mcpConnector,
  });
  registerServerAiSetupRoutes(app, {
    service: new ServerAiSetupService({
      dataDirectory: runtimeConfig.server.dataDir,
    }),
    requireOwner: (request, reply) => {
      if (localAccess.enabled && localAccess.isOwner(request)) return true;
      reply.code(403).send({
        error: {
          code: "INSTALLATION_OWNER_REQUIRED",
          message:
            "Open server setup as its owner before configuring local AI.",
        },
      });
      return false;
    },
  });
  const serverUpdates =
    options.serverUpdates ??
    new ServerUpdateService({
      currentVersion: SERVER_VERSION,
      stateRoot: process.env.STREAMERAI_STATE_ROOT,
      releaseRoot: process.env.STREAMERAI_RELEASE_ROOT,
      isPlaybackActive: () => playbackTicketStore.hasActive?.() ?? false,
      log: (message) => app.log.info(message),
    });
  registerServerUpdateRoutes(app, {
    service: serverUpdates,
    requireOwner: (request, reply) => {
      if (!localAccess.enabled || localAccess.isOwner(request)) return true;
      reply.code(403).send({
        error: {
          code: "INSTALLATION_OWNER_REQUIRED",
          message: "Only the household owner can manage server updates.",
        },
      });
      return false;
    },
  });
  serverUpdates.start();
  const encryptedHousehold = new EncryptedHouseholdService(
    database,
    stores.secretStore,
    now,
  );
  new HouseholdCloudService({
    database,
    secrets: stores.secretStore,
    auth: accountAuth,
    localAccess,
    serviceUrl: accountServiceUrl,
    webOrigin: runtimeConfig.accounts?.webOrigin ?? "http://localhost:5173",
    fetch: options.accountFetch,
    now,
  }).register(app);
  const householdBackups = new HouseholdBackupScheduler(
    database,
    encryptedHousehold,
    runtimeConfig.server.dataDir,
    now,
  );
  householdBackups.register(
    app,
    (request) => accountAuth.account(request).id,
    (request) => !localAccess.enabled || localAccess.isOwner(request),
  );
  const localBackupTimer =
    environment === "test"
      ? null
      : setInterval(() => {
          const household = database.accounts.getHousehold();
          void householdBackups.tick(household.id);
        }, 60_000);
  localBackupTimer?.unref();
  const checkpointTransport = accountServiceUrl
    ? new EncryptedCheckpointTransport(
        accountServiceUrl,
        options.accountFetch ?? fetch,
      )
    : undefined;
  const automaticBackup = checkpointTransport
    ? new AutomaticHouseholdBackup(
        database,
        encryptedHousehold,
        checkpointTransport,
        (accountId) => accountAuth.getCredential(accountId),
        now,
      )
    : undefined;
  // A process interruption must not leave a completed local import blocking future synchronization.
  for (const account of database.accounts.list())
    database.settings.delete(`household.mergeBusy.${account.id}`);
  registerHouseholdMerge(app, {
    database,
    household: encryptedHousehold,
    cloud: checkpointTransport,
    serviceUrl: accountServiceUrl,
    fetch: options.accountFetch,
    owner: (request) => !localAccess.enabled || localAccess.isOwner(request),
    getCredential: (accountId) => accountAuth.getCredential(accountId),
    beforeImport: async (accountId) => {
      database.settings.set(`household.mergeBusy.${accountId}`, true);
      await accountSync?.idle(accountId);
      await automaticBackup?.idle(accountId);
      return async () => {
        database.settings.delete(`household.mergeBusy.${accountId}`);
      };
    },
    adopt: (accountId, revision, datasetId) =>
      automaticBackup?.adopt(accountId, revision, datasetId),
  });
  registerEncryptedHouseholdRoutes(app, {
    service: encryptedHousehold,
    accountId: (request) => accountAuth.account(request).id,
    requireOwner: (request, reply) => {
      if (
        !localAccess.enabled ||
        localAccess.isOwner(request) ||
        localAccess.isSetupSession(request)
      )
        return true;
      reply.code(403).send({
        error: {
          code: "INSTALLATION_OWNER_REQUIRED",
          message:
            "Enable paired server access and sign in as its owner before managing encrypted recovery.",
        },
      });
      return false;
    },
    getCredential: (accountId) => accountAuth.getCredential(accountId),
    cloud: checkpointTransport,
    cloudBackupStatus: (accountId) => automaticBackup?.status(accountId) ?? {},
    cloudConnected: (accountId) =>
      !!database.accounts.get(accountId)?.cloudUserId,
    cloudBackupAdopt: (accountId, revision, datasetId) =>
      automaticBackup?.adopt(accountId, revision, datasetId),
    onRestored: async (accountId, datasetId, request, reply) => {
      await accountAuth.completeHouseholdImport(accountId, datasetId);
      await localAccess.finishSetup(request, reply);
    },
  });
  app.addHook("onResponse", async (request, reply) => {
    if (
      !accountSync ||
      reply.statusCode >= 400 ||
      ["GET", "HEAD", "OPTIONS"].includes(request.method)
    )
      return;
    try {
      const accountId = accountAuth.account(request).id;
      accountSync.capture(accountId);
      if (
        environment !== "test" &&
        automaticBackup &&
        database.accounts.get(accountId)?.cloudUserId
      ) {
        automaticBackup.markDirty(accountId);
        if (request.url !== "/api/v1/account/encrypted-household/export")
          void automaticBackup.sync(accountId).catch(() => undefined);
      }
    } catch {
      app.log.warn(
        { code: "ACCOUNT_SYNC_CAPTURE_PENDING" },
        "User-state synchronization will retry from its durable journal",
      );
    }
  });
  const accountSyncTimer =
    accountSync && environment !== "test"
      ? setInterval(() => {
          for (const account of database.accounts.list()) {
            if (!account.cloudUserId) continue;
            if (
              database.settings.get<{ kind: string }>(
                householdPendingKey(account.id),
              )?.kind === "register"
            ) {
              void accountAuth.resumeHousehold(account.id);
              continue;
            }
            if (database.settings.get(householdPendingKey(account.id)))
              continue;
            if (automaticBackup)
              void automaticBackup.sync(account.id).catch(() => undefined);
            if (accountSync.status(account.id).configured)
              void accountSync.sync(account.id);
            else
              void accountAuth
                .checkDeletedAccount(account.id)
                .catch(() =>
                  app.log.warn(
                    { code: "ACCOUNT_DELETION_CHECK_FAILED" },
                    "Cloud account status will be checked again",
                  ),
                );
          }
        }, 60_000)
      : null;
  accountSyncTimer?.unref();

  app.addHook("onRequest", (request, _reply, done) => {
    withRequestDisplayHeight(
      request.headers["x-streamer-display-height"],
      done,
    );
  });

  let discoveryResponder:
    Awaited<ReturnType<typeof startHouseholdDiscovery>> | undefined;
  app.addHook("onReady", async () => {
    if (
      environment !== "test" &&
      runtimeConfig.deployment?.discoveryEnabled !== false
    ) {
      try {
        discoveryResponder = await startHouseholdDiscovery(
          database,
          runtimeConfig.accounts?.webOrigin ?? "http://localhost:5173",
          runtimeConfig.deployment?.advertiseUrl,
        );
      } catch {
        app.log.warn(
          { code: "LAN_DISCOVERY_UNAVAILABLE" },
          "Automatic LAN discovery is unavailable; clients can still use the server address.",
        );
      }
    }
    if (!(await stores.secretStore.isReady()))
      throw new Error("Account credential storage is not ready.");
    await offlineDownloads.storage.initialize(
      environment === "test"
        ? undefined
        : resolve(runtimeConfig.server.dataDir, "StreamerAI", "Downloads"),
    );
    if (
      localMediaLibrary.getConfig().roots.length ||
      localMediaLibrary.hasDownloads()
    )
      localMediaLibrary.startScan();
    if (environment !== "test") {
      const libraryPath = resolve(
        runtimeConfig.server.dataDir,
        "StreamerAI",
        "Local",
        "Library",
      );
      await localMediaLibrary.ensureDefaultRoot(libraryPath);
      await ensureDefaultSubtitleFolder(
        database,
        localMediaLibrary,
        libraryPath,
      );
    }
    const configured = localMediaLibrary.getConfig().roots.length > 0;
    await stores.integrationStateStore.set({
      integrationId: "local-files",
      status: configured ? "connected" : "not_configured",
      configured,
      updatedAt: now().toISOString(),
    });
  });

  if (!stores.secretStore.isPersistent) {
    app.log.warn(
      {
        code: "VOLATILE_PLAINTEXT_SECRET_STORAGE",
        backend: stores.secretStore.capabilities.backend,
        encryptedAtRest: stores.secretStore.capabilities.encryptedAtRest,
      },
      "Development secret storage is memory-only and is not encrypted at rest",
    );
  }

  app.setErrorHandler((error, request, reply) => {
    const validationError =
      typeof error === "object" && error !== null && "validation" in error;
    const statusCode =
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
        ? error.statusCode
        : undefined;
    const clientError =
      validationError ||
      (statusCode !== undefined && statusCode >= 400 && statusCode < 500);
    if (!clientError) {
      request.log.error(
        { err: error, code: "UNHANDLED_REQUEST_ERROR" },
        "Unhandled request error",
      );
    }

    return reply.code(validationError ? 400 : (statusCode ?? 500)).send({
      error: {
        code: clientError ? "INVALID_REQUEST" : "INTERNAL_ERROR",
        message: clientError
          ? "The request is incomplete or invalid."
          : "The request could not be completed.",
      },
    });
  });

  registerEnvironmentRoutes(
    app,
    new EnvironmentWeatherService(
      new OpenMeteoClient({ fetch: options.environmentFetch, now }),
      { now },
    ),
  );
  registerSystemRoutes(app, {
    accountSyncState: (request) => {
      const account = accountAuth.account(request);
      const state = accountSync?.status(account.id);
      return {
        linked: account.cloudUserId !== null,
        configured: state?.configured === true,
        status: state?.status ?? "idle",
      };
    },
    agentStatus: async (profileId) => {
      const selection = agent.selection(profileId);
      if (selection.mode === "api" && selection.provider === "ollama") {
        const state = await stores.integrationStateStore.get(
          "ollama",
          profileId,
        );
        return {
          configured: state?.configured === true,
          status: state?.status ?? "not_configured",
          checkedAt: state?.checkedAt ?? null,
          provider: "ollama",
        };
      }
      const status = await agent.status(profileId);
      return {
        configured: status.available,
        status: status.available ? "connected" : "action_required",
        checkedAt: now().toISOString(),
        provider: selection.provider,
      };
    },
    secretStore: stores.secretStore,
    integrationStateStore: stores.integrationStateStore,
    database,
    now,
    get providerDescriptors() {
      return [...providerDescriptors, ...runtime.descriptors()];
    },
    isManaged: (id) => runtime.has(id),
    isInstalled: (id) => bundled.available(id),
    managedMedia: (id, profile) => bundled.managedMedia(id, profile),
  });
  registerContentRoutes(app, {
    core,
    accountId: (request) => accountAuth.account(request).id,
    maskProfiles: (request, profiles) =>
      accountAuth.maskProfiles(request, profiles),
    ensureLocalLibrary: (profileId) =>
      localMediaLibrary.hasDownloads() ||
      stores.integrationStateStore.isConfigured("local-files", profileId)
        ? localMediaLibrary.ensureProfileLibrary(profileId)
        : Promise.resolve(),
    onDeleteProfile: async (profileId) => {
      sourcePreferences.delete(profileId);
      await agent.deleteProfile(profileId);
      if (profileId !== "default")
        database.settings.delete(manualAgentSettingKey(profileId));
      profileInferenceConfigs.delete(profileId);
      core.directPositions.deleteProfile(profileId);
    },
  });
  registerDirectSearchRoutes(
    app,
    core,
    options.directSearch ??
      (contentProvider instanceof LiveContentCoordinator
        ? contentProvider
        : undefined),
    now,
    (id) => offlineDownloads.supports(id),
  );
  registerLocalFilesRoutes(
    app,
    localMediaLibrary,
    stores.integrationStateStore,
    now,
    offlineDownloads,
    options.localFolderPicker,
    (request) =>
      localAccess.isOwner(request) ||
      (!localAccess.enabled && environment !== "production"),
  );
  registerSubtitleLookup(app, database, canManageServices);
  const translationKey = (id: string) => "agent.subtitle-translation." + id;
  const dictionaryKey = (id: string) => "agent.subtitle-dictionary." + id;
  const readDictionary = (id: string) => {
    const saved = database.settings.get(dictionaryKey(id));
    return saved ? SubtitleDictionarySchema.safeParse(saved).data : undefined;
  };
  const readTranslation = (id: string) => {
    // Older builds stored a confirmation switch. Keep all other preferences.
    const stored = database.settings.get(translationKey(id));
    const saved = SubtitleTranslationSettingsSchema.safeParse(
      stored && typeof stored === "object" && "confirmPaidTranslation" in stored
        ? Object.fromEntries(
            Object.entries(stored).filter(
              ([key]) => key !== "confirmPaidTranslation",
            ),
          )
        : stored,
    );
    return saved.success
      ? {
          titleContext: true,
          wikipedia: true,
          movieGlossary: true,
          ...saved.data,
        }
      : DEFAULT_SUBTITLE_TRANSLATION;
  };
  const translator = new SubtitleTranslationHarness(
    inferenceFetcher,
    (profileId) => {
      const account = database.profiles.getRequired(profileId).accountId;
      const settings = readTranslation(account);
      const harness = readHarness(account);
      const config = configForProfile(profileId);
      return {
        ...settings,
        wikipedia: !!(
          settings.wikipedia &&
          harness.enabled !== false &&
          harness.wikipedia
        ),
        baseUrl: config.baseUrl,
        model: settings.model || config.model,
        keepAliveMinutes: keepAliveMinutes(profileId),
      };
    },
    agent,
    {
      work: (ticket) =>
        subtitleWork(database.titles.get(ticket.titleId), ticket),
      custom: (ticket, from, to) => {
        const id = database.profiles.getRequired(ticket.profileId).accountId;
        return customDictionaryTerms(
          readDictionary(id) ?? [],
          database.titles.get(ticket.titleId),
          from,
          to,
        );
      },
      offline: (ticket, from, to) =>
        movieGlossaryTerms(database.titles.get(ticket.titleId), from, to),
      lookup: (work, from, to, signal) =>
        wikipedia.subtitleTerms(work, from, to, signal),
    },
  );
  app.get(
    "/api/v1/admin/subtitle-translation/glossary",
    async (request, reply) => {
      accountAuth.account(request);
      reply.header("cache-control", "no-store");
      const query = request.query as Record<string, unknown>;
      const pair = Object.keys(query).length
        ? MovieGlossaryPairSchema.safeParse(query)
        : undefined;
      if (pair && !pair.success)
        return reply.code(400).send({
          error: {
            code: "INVALID_GLOSSARY_PAIR",
            message: "Choose two different supported languages.",
          },
        });
      const catalog = movieGlossaryCatalog(pair?.data);
      if (!catalog)
        return reply.code(404).send({
          error: {
            code: "GLOSSARY_NOT_FOUND",
            message: "This glossary is not installed.",
          },
        });
      return catalog;
    },
  );
  app.get("/api/v1/admin/subtitle-translation", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const id = accountAuth.account(request).id;
    // The setup wizard needs to distinguish an explicit opt-out from a new
    // installation. Uploaded dictionary entries stay out of this response.
    if ((request.query as { setup?: string }).setup === "1") {
      return {
        ...readTranslation(id),
        configured: database.settings.get(translationKey(id)) != null,
      };
    }
    return { ...readTranslation(id), dictionary: readDictionary(id) };
  });
  app.put(
    "/api/v1/admin/subtitle-translation",
    { bodyLimit: 256 * 1024 },
    async (request, reply) => {
      const id = accountAuth.account(request).id;
      reply.header("cache-control", "no-store");
      const parsed = SubtitleTranslationAdminSchema.safeParse(request.body);
      if (!parsed.success)
        return reply.code(400).send({
          error: {
            code: "INVALID_TRANSLATION_SETTINGS",
            message: "Check the translation settings and dictionary entries.",
          },
        });
      const { dictionary, ...settings } = parsed.data;
      const active = dictionary === undefined ? readDictionary(id) : dictionary;
      if (settings.customDictionary && !active)
        return reply.code(400).send({
          error: {
            code: "MISSING_DICTIONARY",
            message: "Upload a dictionary before enabling it.",
          },
        });
      database.transaction(() => {
        database.settings.set(translationKey(id), settings);
        if (dictionary === null) database.settings.delete(dictionaryKey(id));
        else if (dictionary)
          database.settings.set(dictionaryKey(id), dictionary);
      });
      translator.reset();
      return { ...settings, dictionary: active ?? undefined };
    },
  );
  registerPlaybackRoutes(
    app,
    playbackTicketStore,
    core,
    playbackMediaEngine,
    async (ticket) => {
      const provider = media.get(ticket.providerId);
      if (!provider)
        throw new Error(
          `Media provider '${ticket.providerId}' is not registered.`,
        );
      if (!provider.refreshPlaybackSource) return ticket.directUrl;
      return provider.refreshPlaybackSource(
        {
          candidate: {
            providerId: ticket.providerId,
            candidateId: ticket.candidateId ?? ticket.variantId,
          },
          variantId: ticket.variantId,
        },
        {
          requestId: randomUUID(),
          profileId: ticket.profileId,
          locale: database.profiles.get(ticket.profileId)?.locale ?? "en",
          deadlineAt: new Date(now().getTime() + 15_000).toISOString(),
          secretRef: database.integrations.getSecretRef(
            ticket.providerId,
            ticket.profileId,
          ),
        },
      );
    },
    playbackFor,
    new MultiSourceExternalSubtitleService({
      playbackFor,
      automatic: () => subtitleLookupSettings(database).enabled,
      local: (ticket, signal) =>
        localSubtitles(database, localMediaLibrary, ticket, signal),
      filenameProviderFor: (profileId) => {
        const source = mediaServices.webshareSubtitles;
        return source &&
          bundled.available("webshare-subtitles") &&
          stores.integrationStateStore.isConfigured(
            "webshare-subtitles",
            profileId,
          )
          ? { id: "webshare-subtitles", mediaProviderId: "webshare", source }
          : undefined;
      },
      fallbackFor: (profileId) =>
        bundled.available("opensubtitles") &&
        stores.integrationStateStore.isConfigured("opensubtitles", profileId)
          ? openSubtitles
          : undefined,
      preferencesFor: (ticket) => {
        const profile = database.profiles.get(ticket.profileId);
        return {
          playback: playbackPreferences(profile?.preferences.playback),
          titleLanguages: titleLanguages(profile, ticket.titleId),
        };
      },
      get providers() {
        return runtime.subtitles;
      },
      titleForTicket: (ticket) => {
        const title = database.titles.get(ticket.titleId);
        return title
          ? { kind: title.kind, title: title.title, year: title.year }
          : null;
      },
      localeForProfile: (profileId) =>
        database.profiles.get(profileId)?.locale ?? "en",
      isEnabled: async (providerId, profileId) =>
        runtime.has(providerId) ||
        (await stores.integrationStateStore.get(providerId, profileId))
          ?.configured === true,
      secretRefForProvider: (providerId, ticket) =>
        database.integrations.getSecretRef(providerId, ticket.profileId),
      onProviderFailure: (providerId, phase) =>
        app.log.warn(
          { code: "PLAYBACK_SUBTITLE_PROVIDER_FAILED", providerId, phase },
          "Subtitle source unavailable",
        ),
    }),
    translator,
    transcriber,
    new SavedTranscriptions(
      resolve(runtimeConfig.server.dataDir, "generated-subtitles"),
    ),
    resolve(
      runtimeConfig.server.dataDir,
      "generated-subtitles",
      "translations",
    ),
  );
  const managedOllama = new ManagedOllama(
    resolve(runtimeConfig.server.dataDir, "inference"),
  );
  const restoreController = new AbortController();
  if (database.settings.get("agent.managedOllama") === true)
    void managedOllama
      .restore(restoreController.signal)
      .catch(() =>
        app.log.warn("Could not restore the managed Ollama runtime."),
      );
  app.addHook("onClose", async () => {
    restoreController.abort();
  });
  registerInferenceRoutes(app, {
    managedOllama,
    rememberRuntime: (enabled) =>
      database.settings.set("agent.managedOllama", enabled),
    builtin,
    readKeepAlive: (request) => readKeepAlive(accountAuth.account(request).id),
    saveKeepAlive: (request, value) => {
      database.settings.set(
        keepAliveKey(accountAuth.account(request).id),
        value,
      );
      builtin.refreshIdleTimeout();
    },
    readHarness: (request) => readHarness(accountAuth.account(request).id),
    saveHarness: (request, settings) => {
      const account = accountAuth.account(request).id;
      const previous = readHarness(account);
      database.settings.set(harnessKey(account), settings);
      if (
        previous.enabled !== false &&
        previous.wikipedia &&
        readTranslation(account).wikipedia &&
        (!settings.wikipedia || settings.enabled === false)
      )
        translator.reset();
    },
    agentRouter: agent,
    secretStore: stores.secretStore,
    fetch: inferenceFetcher,
    config: activeInferenceConfig,
    configForProfile,
    profileExists: (profileId) => database.profiles.get(profileId) !== null,
    integrationStateStore: stores.integrationStateStore,
    now,
    isManualAgent,
    saveManualAgent: (selection: ManualAgentConfig, profileId: string) => {
      writeHouseholdSetting(
        database,
        manualAgentSettingKey,
        profileId,
        selection,
      );
      // The agent is shared, so every profile's cached config is stale.
      profileInferenceConfigs.clear();
    },
  });
  registerTmdbRoutes(app, {
    fetch: options.fetch ?? defaultFetch(),
    secretStore: stores.secretStore,
    integrationStateStore: stores.integrationStateStore,
    profileExists: (profileId) => database.profiles.get(profileId) !== null,
    timeoutMs: options.tmdbTimeoutMs ?? 8_000,
    now,
  });
  mediaServices.registerRoutes(app);

  registerMediaSourcePreferenceRoutes(app, {
    database,
    store: sourcePreferences,
    providerIds: () =>
      media
        .list()
        .map((provider) => provider.descriptor().id)
        .filter((id) => id !== "downloaded" && bundled.available(id)),
  });
  registerSourceFeedbackRoutes(app, database);
  registerSourceAiPickRoutes(app, {
    database,
    agent,
    selection: sourceSelectionContext,
    harnessEnabled: (profileId) =>
      readHarness(database.profiles.getRequired(profileId).accountId)
        .enabled !== false,
    inference: agentInferenceForProfile,
  });

  app.addHook("onClose", async () => {
    plugins.close();
    runtime.close();
    await discoveryResponder?.close();
    if (localBackupTimer) clearInterval(localBackupTimer);
    if (accountSyncTimer) clearInterval(accountSyncTimer);
    await agent.close();
    await offlineDownloads.close();
    await localMediaLibrary.close();
  });
  if (ownsDatabase) {
    app.addHook("onClose", async () => database.close());
  }

  return app;
}
