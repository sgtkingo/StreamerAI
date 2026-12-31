import { currentLocale, translate } from "../i18n";
import { trackUpdateWrite } from "../update-writes";
import type {
  NetworkStorageId,
  NetworkStorageSettings,
  NetworkStorageStatus,
} from "./networkStorage";
import type { PluginAction, PluginCatalog } from "./plugins";
import {
  connectionInterrupted,
  isGatewayFailure,
} from "../connection-recovery";
import type {
  DiscoveryRequest,
  SubtitleLookupSettings,
  DiscoveryPlan,
  HarnessSettings,
  MovieGlossaryCatalog,
  MovieGlossaryPair,
  SubtitleTranslationAdmin,
  ModelKeepAlive,
  BuiltinInferenceStatus,
  AutoAgentJob,
  CliRecommendation,
  PrepareInference,
  DiscoveryResponse,
  HistoryResponse,
  HomeFeed,
  LibraryResponse,
  CompleteSetupRequest,
  IntegrationConnectionResult,
  PublicIntegrationErrorCode,
  SetupProfile,
  PlaybackGrant as PlaybackGrantContract,
  PlaybackMediaInfo,
  IntegrationId,
  ViewerProfile,
  UpdateViewerProfile,
  TitleDetail,
  TitleLanguages,
  TitleSource,
  EpisodeSelection,
  EnvironmentLocationsResponse,
  EnvironmentWeatherResponse,
  MediaSourcePreferences,
  SourceFeedbackResponse,
  SourceFeedback,
  SourceAiPickResponse,
  PreferredSourceSelection,
  CatalogTitle,
  MediaFormat,
  MediaDetails,
  PlaybackLanguageAvailability,
} from "@streamer-ai/contracts";
import {
  AppearancePreferencesSchema,
  DiscoveryPlanSchema,
  MediaSourcePreferencesSchema,
  SourceFeedbackResponseSchema,
  SourceFeedbackSettingsSchema,
  SourceAiPickResponseSchema,
} from "@streamer-ai/contracts";
import { DEFAULT_PLAYBACK_PREFERENCES } from "../playback-preferences";

export type ConnectionState = "connected" | "not-configured" | "unavailable";
export type { PlaybackGrant, PlaybackMediaInfo } from "@streamer-ai/contracts";
export type ProfileDraft = SetupProfile;
export type {
  ViewerProfile,
  UpdateViewerProfile,
} from "@streamer-ai/contracts";
export type ConnectionResult = IntegrationConnectionResult;

export interface SetupStatus {
  complete: boolean;
  tmdb: ConnectionState;
  webshare: ConnectionState;
  localAi: ConnectionState;
  playback: boolean;
  profile?: ProfileDraft;
}

export interface LocalAiResult {
  ok: boolean;
  message: string;
  model?: string;
  runtime?: string;
}

export interface LocalAgentInfo {
  runtime: string;
  model: string;
  baseUrl: string | null;
  manual: boolean;
}

export interface LocalAgentConnectResult extends LocalAiResult {
  baseUrl?: string;
  manual?: boolean;
}

export interface LocalAgentDiscovery {
  availableIds: string[];
  runtimeAvailable: boolean;
}

export type AgentBackend =
  | "builtin"
  | "ollama"
  | "custom"
  | "codex"
  | "claude"
  | "openai"
  | "anthropic"
  | "gemini"
  | "grok"
  | "kimi"
  | "deepseek";
export type AgentReasoningEffort = "none" | "low" | "medium" | "high";
export interface AgentModelOption {
  maxContextTokens?: number;
  id: string;
  label: string;
  reasoningEfforts: AgentReasoningEffort[];
}
export interface AgentModelCatalog {
  ollamaConnected?: boolean;
  provider: AgentBackend;
  models: AgentModelOption[];
  recommendedModel: string | null;
  source: "provider" | "local" | "fallback";
  status: "available" | "unverified" | "unavailable";
  message: string;
}
export interface AgentSelection {
  automatic?: boolean;
  contextTokens?: number;
  effectiveContextTokens?: number;
  mode: "api" | "local" | "mcp" | "disabled";
  provider: AgentBackend;
  model?: string;
  reasoningEffort?: AgentReasoningEffort;
  effectiveModel?: string | null;
  effectiveReasoningEffort?: AgentReasoningEffort | "minimal" | null;
  reasoningNote?: string;
  available: boolean;
  code: string;
  message: string;
}

export type McpHostId = "claude-code" | "codex" | "claude-desktop" | "cursor";
export interface McpHostStatus {
  id: McpHostId;
  name: string;
  state:
    "not-detected" | "available" | "installed" | "outdated" | "other-profile";
  configPath: string;
  restartHint: string;
  message?: string;
  /** For a connected host: when it was connected and when its bridge last started. */
  connection?: { issuedAt: string; seenAt?: string };
}
export interface McpHostsOverview {
  canManage: boolean;
  bridge: { available: boolean; message?: string };
  /** The server runs as a service; agents are connected by the user-side connector. */
  serviceAccount: boolean;
  connector?: { available: boolean };
  hosts: McpHostStatus[];
  failures?: { id: McpHostId; message: string }[];
}
export interface McpConnectorLaunch {
  ticket: string;
  /** A streamerai-agent: link that starts the connector as the signed-in person. */
  url: string;
  /** The same connector as a command for a terminal. */
  command: string;
  expiresAt: string;
}
export interface McpConnectorStatus {
  state: "waiting" | "connecting" | "done" | "expired";
  expiresAt: string;
  detected: McpHostId[];
  results: { id: McpHostId; ok: boolean; message?: string }[];
}
export interface McpManualSetup {
  command: string;
  args: string[];
  env: Record<string, string>;
  claudeCommand: string;
  codexCommand: string;
  json: string;
}

export interface LocalAgentCapability {
  provider: "ollama" | "custom" | "codex" | "claude";
  detected: boolean;
  ready: boolean;
  code: string;
  message: string;
  recommendedModel: string | null;
}

export interface WarpHealth {
  connectors: number;
  ready: number;
  gatewayVerified: boolean;
  suggestedTeam?: string;
}
export interface CloudflareTunnelStatus {
  requiresWarp?: boolean;
  warpTeam?: string;
  available: boolean;
  canManage: boolean;
  advertisedOrigin?: string | null;
  advertisedConnectionLink?: string | null;
}
export interface ServerConnectionSettings {
  requiresWarp?: boolean;
  warpTeam?: string;
  lanAvailable: boolean;
  lanVisible: boolean;
  cloudAvailable: boolean;
  cloudLinked: boolean;
  invitationOrigin: string | null;
  inviteId: string | null;
}

export interface ServerConnectionInvite {
  id: string;
  code: string;
  expiresInMs: number;
  qrCodeDataUrl: string;
  connectUrl: string;
}

export interface IntegrationCatalogItem {
  id: string;
  managed?: boolean;
  disabled?: boolean;
  name: string;
  description: string;
  category:
    | "metadata"
    | "media"
    | "subtitle"
    | "inference"
    | "enrichment"
    | "search"
    | "sync";
  planned: boolean;
  selected: boolean;
  configured: boolean;
  status?: string;
  setup: {
    documentationUrl: string | null;
    mode?: string;
    supportsDisconnect?: boolean;
  };
}

export interface ServerFolders {
  path: string | null;
  parent: string | null;
  folders: string[];
}
export interface DownloadSettings {
  maxConcurrent: number;
  limitBytes: number | null;
  defaultId?: string;
}
export interface DownloadStorageConfig extends DownloadSettings {
  usedBytes: number;
  roots: {
    id: string;
    path: string;
    freeBytes: number | null;
    totalBytes: number | null;
    writable: boolean;
    activeCount: number;
    savedCount: number;
  }[];
}
export interface LocalFolderConfig {
  scanIntervalHours?: number;
  roots: { id: string; path: string }[];
  extensions: string[];
  availableExtensions: string[];
  scan: {
    state: "idle" | "scanning" | "complete" | "failed";
    fileCount: number;
    downloadCount?: number;
    error: string | null;
    completedAt: string | null;
  };
}
export interface OfflineDownload {
  queued?: boolean;
  id: string;
  profileId: string;
  titleId: string;
  sourceId: string;
  rootId: string;
  state: "downloading" | "complete" | "failed" | "cancelled";
  bytes: number;
  totalBytes: number | null;
  error: string | null;
  /** Fast Search downloads have no title; label is the saved file name. */
  label?: string;
  direct?: boolean;
}

/** One file found by Fast Search, read from the provider's result. */
export interface DirectSearchItem {
  providerId: string;
  candidateId: string;
  directId: string;
  releaseName: string;
  sizeBytes: number | null;
  providerRank: number;
  similarity: number;
  format: DirectSearchFormat;
  episode: { seasonNumber: number; episodeNumber: number } | null;
  votes: { positive: number; negative: number } | null;
  downloadable: boolean;
  /** Set once the source reported the file's real streams. */
  measured?: boolean;
  /** The source refused the file (removed, restricted or not a video). */
  unavailable?: boolean;
}
export type DirectSearchFormat = Pick<
  MediaFormat,
  "container" | "resolution" | "videoCodec" | "audioLanguages"
> & { details?: MediaDetails };
export interface DirectSearchProvider {
  id: string;
  name: string;
  /** The source reports measured resolution, codec and audio tracks. */
  mediaDetails?: boolean;
}
export interface DirectSearchPage {
  provider: string;
  items: DirectSearchItem[];
  hasMore: boolean;
}
export interface DirectSearchDetails {
  format: MediaFormat;
  languages: PlaybackLanguageAvailability | null;
}

export interface PlaybackStartResult {
  ok: true;
  eventId: string;
  library: LibraryResponse;
  playback: PlaybackGrantContract;
}

export interface PlaybackPrepareResult {
  ok: true;
  playback: PlaybackGrantContract;
}

export interface PlaybackCheckResult {
  ok: true;
  audioLanguages?: string[];
  subtitleLanguages?: string[];
}

export interface AccountIdentity {
  id: string;
  cloudAccountId?: string | null;
  name: string;
  email: string | null;
  cloudLinked?: boolean;
}

export interface AuthStatus {
  enabled: boolean;
  authenticated: boolean;
  cloudConfigured: boolean;
  account: AccountIdentity | null;
  localAvailable?: boolean;
  recoveredLocalAccounts?: { id: string }[];
  ownerResetAvailable?: boolean;
  masterPinEnabled?: boolean;
  masterPinSetupRequired?: boolean;
  localMasterPinRequired?: boolean;
  householdRestoreRequired?: boolean;
  householdCloudSetupPending?: boolean;
  householdReady?: boolean;
  householdSetupStarted?: boolean;
  householdPinRequired?: boolean;
  householdSelectionRequired?: boolean;
}

export interface ProfilePinResetRequest {
  id: string;
  expiresAt: string;
  manageUrl: string;
}

export interface DeviceAuthorization {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresAt: string;
  interval: number;
  qrCodeDataUrl?: string;
}

export type DeviceAuthorizationInput = {
  purpose?: "login";
  adoptLocalAccount?: boolean;
  disableSync?: boolean;
  adminLogin?: boolean;
};

export interface HouseholdMergeRequest {
  id: string;
  kind: "merge";
  source_name: string;
  target_name: string;
  status: "approved";
  requiresLocalImport: true;
}
export interface HouseholdMergePreview {
  profiles: { name: string; pinEnabled?: boolean }[];
  credentials: string[];
  limitations: string[];
  sourceName: string;
  targetProfileCount: number;
  keepsDestinationPin: true;
  keepsDestinationServices: true;
}
export interface AccountOverview {
  cloudConfigured?: boolean;
  householdId?: string | null;
  account: AccountIdentity;
  manageUrl: string | null;
  devices: {
    id: string;
    name: string;
    lastSeenAt: string;
    expiresAt: string;
    current?: boolean;
  }[];
  sync?: {
    configured: boolean;
    status: string;
    lastSyncedAt?: string | null;
    error?: string | null;
  };
}

export interface AccountConnections {
  accountId: string;
  connections: {
    provider: string;
    name: string;
    connected: boolean;
    available: boolean;
  }[];
}

export interface StreamerApi {
  getPlugins?(): Promise<PluginCatalog>;
  managePlugin?(action: PluginAction): Promise<PluginCatalog>;
  getMovieGlossary?(pair?: MovieGlossaryPair): Promise<MovieGlossaryCatalog>;
  getSubtitleLookup?(): Promise<SubtitleLookupSettings>;
  saveSubtitleLookup?(
    settings: SubtitleLookupSettings,
  ): Promise<SubtitleLookupSettings>;
  getSubtitleTranslation?(
    setup?: boolean,
  ): Promise<SubtitleTranslationAdmin & { configured?: boolean }>;
  saveSubtitleTranslation?(
    settings: SubtitleTranslationAdmin,
  ): Promise<SubtitleTranslationAdmin>;
  getHarnessSettings?(): Promise<HarnessSettings>;
  getModelKeepAlive?(): Promise<ModelKeepAlive>;
  saveModelKeepAlive?(value: ModelKeepAlive): Promise<ModelKeepAlive>;
  getBuiltinInference?(refresh?: boolean): Promise<BuiltinInferenceStatus>;
  startAutoAgent?(input: {
    profileId: string;
    backend?: Exclude<PrepareInference["backend"], "auto">;
    provider?: "builtin" | "ollama";
    model?: string;
  }): Promise<AutoAgentJob>;
  confirmAutoAgent?(input: {
    id: string;
    accepted: boolean;
  }): Promise<{ ok: boolean }>;
  recommendCli?(provider: "codex" | "claude"): Promise<CliRecommendation>;
  prepareInference?(input: PrepareInference): Promise<BuiltinInferenceStatus>;
  cancelInference?(): Promise<BuiltinInferenceStatus>;
  saveHarnessSettings?(settings: HarnessSettings): Promise<HarnessSettings>;
  getTranscriptionSetup?(): Promise<
    import("@streamer-ai/contracts").TranscriptionSetup
  >;
  removeTranscriptionModel?(): Promise<
    import("@streamer-ai/contracts").TranscriptionSetup
  >;
  prepareTranscription?(
    update?: boolean,
  ): Promise<import("@streamer-ai/contracts").TranscriptionSetup>;
  getSpeechSetup?(): Promise<{
    installed?: boolean;
    download?: {
      state:
        "idle" | "connecting" | "downloading" | "verifying" | "ready" | "error";
      receivedBytes: number;
      totalBytes: number;
      percentage: number;
      bytesPerSecond: number | null;
      remainingSeconds: number | null;
    };
    error?: string | null;
    runtime: boolean;
    ready: boolean;
    downloading: boolean;
    modelBytes: number;
  }>;
  prepareSpeech?(update?: boolean): Promise<{ ready: boolean }>;
  removeSpeechModel?(): Promise<{ ready: boolean }>;
  transcribeSpeech?(
    profileId: string,
    audio: Blob,
    signal: AbortSignal,
  ): Promise<{ text: string }>;
  getWarpHealth?(): Promise<WarpHealth>;
  getCloudflareTunnel?(): Promise<CloudflareTunnelStatus>;
  setWarpInvites?(
    requiresWarp: boolean,
    warpTeam?: string | null,
  ): Promise<CloudflareTunnelStatus>;
  getServerConnectionSettings?(): Promise<ServerConnectionSettings>;
  setLanDiscovery?(lanVisible: boolean): Promise<ServerConnectionSettings>;
  publishConnectionInvite?(inviteId?: string): Promise<ServerConnectionInvite>;
  stopConnectionInvite?(inviteId: string): Promise<void>;
  getInstallationStatus?(): Promise<
    import("../components/InstallationAccess").InstallationStatus
  >;
  beginHouseholdSetup?(): Promise<{ setupAuthorized: boolean }>;
  getAccountConnections?(): Promise<AccountConnections>;
  startLocalSession?(
    recoveredAccountId?: string,
    masterPin?: string,
  ): Promise<{ account: AccountIdentity }>;
  setupMasterPin?(pin: string, confirmation: string): Promise<{ ok: boolean }>;
  verifyMasterPin?(pin: string): Promise<void>;
  changeMasterPin?(
    currentPin: string,
    newPin: string,
    confirmation: string,
  ): Promise<{ ok: boolean }>;
  requestProfilePinReset?(
    profileId: string,
    purpose?: "unlock" | "change" | "reset",
  ): Promise<ProfilePinResetRequest>;
  pollProfilePinReset?(
    profileId: string,
    requestId: string,
  ): Promise<{ status: "pending" | "approved" | "expired" | "denied" }>;
  setAccountSync?(
    enabled: boolean,
  ): Promise<NonNullable<AccountOverview["sync"]>>;
  getAuthStatus?(): Promise<AuthStatus>;
  startDeviceAuthorization?(
    input?: DeviceAuthorizationInput,
  ): Promise<DeviceAuthorization>;
  pollDeviceAuthorization?(deviceCode: string): Promise<{
    status: "pending" | "approved" | "expired" | "denied";
    account?: AccountIdentity;
    householdSelectionRequired?: boolean;
  }>;
  getCloudHouseholds?(): Promise<{
    households: {
      id: string;
      name: string;
      hasBackup?: boolean;
      updatedAt?: string;
    }[];
    canCreate: boolean;
  }>;
  selectCloudHousehold?(
    input: { householdId: string } | { create: true },
  ): Promise<{ ok: boolean }>;
  authorizeInstallation?(input: {
    masterPin: string;
    deviceName: string;
    admin?: boolean;
  }): Promise<{ ok: boolean }>;
  resetProfilePin?(profileId: string): Promise<{ ok: boolean }>;
  getProfilePinResetRequests?(): Promise<{
    requests: {
      id: string;
      profileId: string;
      profileName: string;
      deviceName: string;
      purpose?: "unlock" | "change" | "reset";
      expiresAt: string;
    }[];
  }>;
  decideProfilePinReset?(
    requestId: string,
    approve: boolean,
  ): Promise<{ ok: boolean }>;
  resetMasterPin?(
    newPin: string,
    confirmation: string,
  ): Promise<{ ok: boolean }>;
  getBackupSchedule?(): Promise<{
    enabled: boolean;
    intervalMinutes: number;
    cloudEnabled: boolean;
  }>;
  renameHousehold?(
    name: string,
  ): Promise<{ householdId: string; name: string }>;
  setAdminOnboarding?(
    state: "pending" | "complete",
  ): Promise<{ adminOnboardingPending: boolean }>;
  getHouseholdMerges?(): Promise<{ requests: HouseholdMergeRequest[] }>;
  previewHouseholdMerge?(
    requestId: string,
    sourcePin: string,
  ): Promise<HouseholdMergePreview>;
  completeHouseholdMerge?(
    requestId: string,
    sourcePin: string,
  ): Promise<{ ok: boolean; profileIds: string[] }>;
  saveBackupSchedule?(input: {
    enabled: boolean;
    intervalMinutes: number;
    cloudEnabled: boolean;
  }): Promise<{
    enabled: boolean;
    intervalMinutes: number;
    cloudEnabled: boolean;
  }>;
  logout?(): Promise<void>;
  disconnectServer?(clientId?: string): Promise<void>;
  disconnectCloud?(): Promise<{ ok: boolean }>;
  getAccount?(): Promise<AccountOverview>;
  revokeAccountDevice?(deviceId: string): Promise<void>;
  syncAccount?(): Promise<AccountOverview["sync"]>;
  getProfileSync?(profileId: string): Promise<{ paused: boolean }>;
  setProfileSyncPaused?(
    profileId: string,
    paused: boolean,
  ): Promise<{ paused: boolean }>;
  unlockProfile?(profileId: string, pin: string): Promise<void>;
  lockProfile?(profileId: string): Promise<void>;
  setProfilePin?(
    profileId: string,
    pin: string | null,
    currentPin?: string,
  ): Promise<{ pinEnabled: boolean }>;
  getMediaSourcePreferences(
    profileId?: string,
  ): Promise<MediaSourcePreferences>;
  getSourceFeedback?(
    profileId: string,
    titleId: string,
  ): Promise<SourceFeedbackResponse>;
  saveSourceFeedback?(
    profileId: string,
    titleId: string,
    sourceId: string,
    vote: SourceFeedback["vote"],
  ): Promise<SourceFeedbackResponse>;
  getSourceFeedbackSettings?(profileId: string): Promise<{ enabled: boolean }>;
  saveSourceFeedbackSettings?(
    profileId: string,
    enabled: boolean,
  ): Promise<{ enabled: boolean }>;
  saveMediaSourcePreferences(
    preferences: MediaSourcePreferences,
    profileId?: string,
  ): Promise<MediaSourcePreferences>;
  getIntegrations(
    profileId?: string,
  ): Promise<{ items: IntegrationCatalogItem[] }>;
  setIntegrationSelected(
    id: string,
    selected: boolean,
    profileId?: string,
  ): Promise<IntegrationCatalogItem>;
  disconnectIntegration(id: string, profileId?: string): Promise<void>;
  connectNetworkStorage(
    id: NetworkStorageId,
    settings: NetworkStorageSettings,
    profileId?: string,
  ): Promise<NetworkStorageStatus>;
  recheckNetworkStorage(
    id: NetworkStorageId,
    profileId?: string,
  ): Promise<NetworkStorageStatus>;
  getDownloadDestinations(): Promise<{ roots: { id: string; path: string }[] }>;
  getDownloadStorage(): Promise<DownloadStorageConfig>;
  configureDownloadStorage(
    settings: DownloadSettings,
  ): Promise<DownloadStorageConfig>;
  addDownloadDestination(path: string): Promise<DownloadStorageConfig>;
  removeDownloadDestination(id: string): Promise<DownloadStorageConfig>;
  setLocalScanInterval(hours: number): Promise<LocalFolderConfig>;
  getLocalFolders(): Promise<LocalFolderConfig>;
  browseServerFolders?(path?: string): Promise<ServerFolders>;
  selectLocalFolder(): Promise<LocalFolderConfig | null>;
  addLocalFolder(path: string): Promise<LocalFolderConfig>;
  removeLocalFolder(rootId: string): Promise<LocalFolderConfig>;
  setLocalFormats(extensions: string[]): Promise<LocalFolderConfig>;
  scanLocalFolders(): Promise<LocalFolderConfig>;
  getOfflineDownloads(profileId: string): Promise<{ items: OfflineDownload[] }>;
  getPreferredSource?(
    profileId: string,
    titleId: string,
    episode?: EpisodeSelection,
  ): Promise<PreferredSourceSelection>;
  pickSourceWithAi?(
    profileId: string,
    titleId: string,
    sources: TitleSource[],
    episode?: EpisodeSelection,
  ): Promise<SourceAiPickResponse>;
  startOfflineDownload(
    profileId: string,
    titleId: string,
    sourceId: string,
    rootId: string,
    replaceExisting?: boolean,
  ): Promise<OfflineDownload>;
  startDirectDownload?(
    profileId: string,
    candidateId: string,
    rootId: string,
    replaceExisting?: boolean,
    providerId?: string,
  ): Promise<OfflineDownload>;
  cancelOfflineDownload(profileId: string, downloadId: string): Promise<void>;
  deleteOfflineDownload?(profileId: string, downloadId: string): Promise<void>;
  getDirectSearchProviders?(
    profileId: string,
  ): Promise<{ providers: DirectSearchProvider[] }>;
  getDirectSearchDetails?(
    profileId: string,
    providerId: string,
    candidateIds: string[],
  ): Promise<{
    items: { candidateId: string; format: DirectSearchFormat | null }[];
  }>;
  directSearch?(
    profileId: string,
    providerId: string,
    query: string,
    offset?: number,
  ): Promise<DirectSearchPage>;
  inspectDirectSource?(
    profileId: string,
    item: Pick<DirectSearchItem, "providerId" | "candidateId">,
  ): Promise<DirectSearchDetails>;
  prepareDirectPlayback?(
    profileId: string,
    item: Pick<DirectSearchItem, "providerId" | "candidateId" | "releaseName">,
  ): Promise<{ playback: PlaybackGrantContract; title: CatalogTitle }>;
  getSetupStatus(profileId?: string): Promise<SetupStatus>;
  connectTmdb(token: string, profileId?: string): Promise<ConnectionResult>;
  connectOpenSubtitles(
    token: string,
    profileId?: string,
  ): Promise<ConnectionResult>;
  connectWebshareSubtitles(
    username: string,
    password: string,
    profileId?: string,
  ): Promise<ConnectionResult>;
  connectWebshare(
    username: string,
    password: string,
    profileId?: string,
  ): Promise<ConnectionResult>;
  connectHellspy(
    username: string,
    password: string,
    profileId?: string,
  ): Promise<ConnectionResult>;
  detectLocalAi(profileId?: string): Promise<LocalAiResult>;
  getLocalAgent(profileId?: string): Promise<LocalAgentInfo>;
  getOllamaConfig(
    profileId?: string,
  ): Promise<{ model: string; baseUrl: string }>;
  getAgentSelection(profileId?: string): Promise<AgentSelection>;
  getLocalAgentCapabilities(
    profileId?: string,
  ): Promise<{ providers: LocalAgentCapability[] }>;
  getCustomLocalAgent(profileId?: string): Promise<{
    configured: boolean;
    baseUrl: string;
    model: string;
  }>;
  saveCustomLocalAgent(input: {
    profileId?: string;
    baseUrl: string;
    model: string;
  }): Promise<{ configured: boolean; baseUrl: string; model: string }>;
  verifyCustomLocalAgent(profileId?: string): Promise<{ ok: boolean }>;
  verifyCustomLocalCandidate(input: {
    profileId?: string;
    baseUrl: string;
    model: string;
  }): Promise<{ ok: boolean }>;
  getAgentModels(
    provider: AgentBackend,
    profileId?: string,
    reasoningEffort?: AgentReasoningEffort,
    refresh?: boolean,
  ): Promise<AgentModelCatalog>;
  setAgentSelection(input: {
    automatic?: boolean;
    contextTokens?: number;
    profileId?: string;
    mode: AgentSelection["mode"];
    provider: AgentBackend;
    model?: string;
    reasoningEffort?: AgentReasoningEffort;
  }): Promise<AgentSelection>;
  saveAgentApiKey(input: {
    profileId?: string;
    provider: AgentBackend;
    apiKey: string;
  }): Promise<{ provider: AgentBackend; configured: boolean }>;
  getAgentApiKeyStatus(
    provider: AgentBackend,
    profileId?: string,
  ): Promise<{ provider: AgentBackend; configured: boolean }>;
  deleteAgentApiKey(input: {
    profileId?: string;
    provider: AgentBackend;
  }): Promise<{ provider: AgentBackend; configured: boolean }>;
  getMcpHosts(profileId: string): Promise<McpHostsOverview>;
  /** Installs StreamerAI into the given hosts, or every detected host. */
  connectMcpHosts(
    profileId: string,
    hosts?: McpHostId[],
  ): Promise<McpHostsOverview>;
  removeMcpHost(profileId: string, host: McpHostId): Promise<McpHostsOverview>;
  createMcpManualSetup(profileId: string): Promise<McpManualSetup>;
  /** Creates a one-time link for the user-side agent connector. */
  startMcpConnector(profileId: string): Promise<McpConnectorLaunch>;
  getMcpConnector(
    profileId: string,
    ticket: string,
  ): Promise<McpConnectorStatus>;
  connectLocalAgent(input: {
    baseUrl: string;
    model: string;
    profileId?: string;
  }): Promise<LocalAgentConnectResult>;
  verifyOllamaModel(input: {
    model: string;
    profileId?: string;
  }): Promise<{ ok: boolean; model: string; message: string }>;
  pullLocalAgentModel(
    profileId?: string,
    expectedModel?: string,
  ): Promise<{ ok: boolean; model: string }>;
  discoverLocalAgents(profileId?: string): Promise<LocalAgentDiscovery>;
  getInferenceResidency(
    signal?: AbortSignal,
    record?: boolean,
    profileId?: string,
  ): Promise<{ state: "loaded" | "unloaded" | "unknown"; checkedAt: string }>;
  completeSetup(request: CompleteSetupRequest): Promise<void>;
  getProfiles(): Promise<{ items: ViewerProfile[]; limit: number }>;
  searchEnvironmentLocations?(
    query: string,
    language?: string,
    signal?: AbortSignal,
  ): Promise<EnvironmentLocationsResponse>;
  getEnvironmentWeather?(
    latitude: number,
    longitude: number,
    signal?: AbortSignal,
  ): Promise<EnvironmentWeatherResponse>;
  createProfile(request: {
    name: string;
    locale: "en" | "cs" | "de";
  }): Promise<ViewerProfile>;
  deleteProfile(profileId: string): Promise<void>;
  updateProfile(
    profileId: string,
    patch: UpdateViewerProfile,
  ): Promise<ViewerProfile>;
  getHome(profileId: string): Promise<HomeFeed>;
  setTitleLanguages(
    profileId: string,
    titleId: string,
    languages: TitleLanguages,
  ): Promise<TitleLanguages>;
  getTitleDetail(
    profileId: string,
    titleId: string,
    retry?: boolean,
    prefetch?: boolean,
  ): Promise<TitleDetail>;
  recordTitleOpen(
    profileId: string,
    titleId: string,
  ): Promise<{ priority: "low" | "high" }>;
  toggleTitlePriority(
    profileId: string,
    titleId: string,
  ): Promise<{ priority: "low" | "high" }>;
  forceTitleSearch(
    profileId: string,
    titleId: string,
  ): Promise<{ detail: TitleDetail; foundSources: number }>;
  forceEpisodeSearch(
    profileId: string,
    titleId: string,
    episode: EpisodeSelection,
  ): Promise<{ detail: TitleDetail; sources: TitleSource[] }>;
  planDiscovery?(
    input: Pick<DiscoveryRequest, "profileId" | "message" | "idempotencyKey">,
    signal: AbortSignal,
  ): Promise<DiscoveryPlan>;
  discover(
    request: DiscoveryRequest,
    signal?: AbortSignal,
  ): Promise<DiscoveryResponse>;
  discoverFast?(
    request: DiscoveryRequest,
    signal?: AbortSignal,
  ): Promise<DiscoveryResponse>;
  cancelDiscovery(profileId: string, idempotencyKey: string): Promise<void>;
  getLibrary(profileId: string): Promise<LibraryResponse>;
  addToLibrary(profileId: string, titleId: string): Promise<LibraryResponse>;
  removeFromLibrary(profileId: string, titleId: string): Promise<void>;
  getHistory(profileId: string): Promise<HistoryResponse>;
  removeHistoryEvent(profileId: string, eventId: string): Promise<void>;
  clearHistory(profileId: string): Promise<void>;
  startPlayback(
    profileId: string,
    titleId: string,
  ): Promise<PlaybackStartResult>;
  preparePlayback(
    profileId: string,
    titleId: string,
    episode?: EpisodeSelection,
    sourceId?: string,
  ): Promise<PlaybackPrepareResult>;
  checkPlayback(
    profileId: string,
    titleId: string,
    episode?: EpisodeSelection,
    sourceId?: string,
  ): Promise<PlaybackCheckResult>;
  getPlaybackManifest(
    grantId: string,
    lookup?: number | "manual",
    manualAudioIndex?: number,
  ): Promise<PlaybackMediaInfo>;
  closePlayback(grantId: string): Promise<void>;
  savePlaybackProgress(
    grantId: string,
    progressPercent: number,
    positionSeconds?: number,
    durationSeconds?: number,
    interruption?: "early-end" | "network",
  ): Promise<void>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export class ApiConnectionError extends ApiError {}

const domainErrorMessages: Record<string, string> = {
  NETWORK_STORAGE_BUSY:
    "A storage check is in progress. Wait for it to finish and try again.",
  NETWORK_STORAGE_UNAVAILABLE:
    "Network storage requires rclone on your StreamerAI server.",
  NETWORK_STORAGE_FAILED:
    "The server could not read this folder. Check the connection, credentials and folder permissions.",
  NETWORK_STORAGE_INVALID:
    "Check the storage address, port and connection settings.",
  PLUGIN_INVALID_REQUEST:
    "Check the repository ID, HTTPS address and signing key.",
  PLUGIN_DISCONNECT_FAILED:
    "Could not disconnect the service. Check credential storage and try again.",
  PLUGIN_CONFLICT:
    "The service or repository has changed. Check for updates and try again.",
  PLUGIN_UNAVAILABLE:
    "The repository or service is unavailable. Try refreshing the catalog.",
  PLUGIN_VERIFICATION_FAILED:
    "StreamerAI could not verify this download. Check the repository and signing key.",
  PLUGIN_REVOKED:
    "This service version has been withdrawn. Choose a different version.",
  CONNECTION_CLOUD_REQUIRED:
    "Link this household to StreamerAI Cloud to create an invitation.",
  CONNECTION_ADDRESS_REQUIRED:
    "Configure an HTTPS address that the new device can reach.",
  CONNECTION_SERVER_CHANGED:
    "Refresh this household's cloud connection before creating an invitation.",
  CONNECTION_CLOUD_UNAVAILABLE:
    "StreamerAI Cloud could not complete the request. Try again shortly.",
  CONNECTION_BUSY:
    "A connection invitation is being updated. Try again shortly.",
  CONNECTION_INVITE_CHANGED:
    "This invitation has been used, cancelled or replaced. Show a new code to pair another device.",
  DEVICE_CHANGED:
    "This device's connection changed. Reload the page and try again.",
  LAST_OWNER_REQUIRED:
    "Set a Master PIN in household administration before disconnecting the last administrator.",
  SPEECH_NOT_READY:
    "Ask the household owner to enable Voice search in Administration → Services.",
  SPEECH_NOT_INSTALLED:
    "The server needs the speech runtime. Update the server or run pnpm speech:runtime on the server.",
  SPEECH_BUSY:
    "The server is transcribing another voice search. Try again in a moment.",
  SPEECH_INVALID_AUDIO:
    "This recording could not be read. Please record your query again.",
  SPEECH_FAILED:
    "Speech recognition failed on your home server. Please try again.",
  SPEECH_TIMEOUT: "Speech recognition took too long. Try a shorter query.",
  SPEECH_MODEL_DOWNLOAD_FAILED:
    "The speech model could not be downloaded. Check the server connection and free disk space, then try again.",
  HOUSEHOLD_AUTHENTICATION_FAILED:
    "The source backup could not be unlocked. Check its 8-digit Master PIN.",
  HOUSEHOLD_PROFILE_LIMIT:
    "The combined household would exceed five profiles. Remove a profile before creating a new merge request.",
  HOUSEHOLD_MERGE_CONFLICT:
    "These households have changed. Create and approve a new merge request in the cloud account portal.",
  HOUSEHOLD_MERGE_UNAVAILABLE:
    "The merge could not be completed. The source household is retained. Check the cloud connection and try again.",
  ENCRYPTED_CHECKPOINT_TOO_LARGE:
    "The combined backup exceeds the cloud backup size limit. The source household is retained.",
  CLOUD_NOT_CONNECTED:
    "Connect this household to cloud services to complete the merge.",
  TITLE_NOT_FOUND:
    "This title is no longer in the validated local cache. Search for it again.",
  TITLE_NOT_PLAYABLE:
    "No verified playable version is available for this title right now.",
  PLAYBACK_NOT_CONFIGURED:
    "Connect a streaming source before starting playback.",
  PLAYBACK_RECHECK_FAILED:
    "Sorry, this title is currently unavailable. Try checking again in a moment.",
  PLAYBACK_GRANT_EXPIRED:
    "The playback session expired. Press Play on the title to start again.",
  PLAYBACK_MEDIA_UNAVAILABLE:
    "This video could not be opened. Try another title or stream later.",
  PROFILE_NOT_FOUND:
    "This profile is not available. Finish setup or choose another profile.",
  PROFILE_LIMIT_REACHED: "This account already has five profiles.",
  AUTH_REQUIRED: "Connect this device to your household to continue.",
  INSTALLATION_ACCESS_REQUIRED:
    "Connect this browser to your household using its Master PIN or a pairing code.",
  PROFILE_LOCKED: "Unlock this profile with its PIN to continue.",
  PIN_INVALID: "That PIN was not accepted. Please try again.",
  INVALID_PIN: "Use a PIN containing exactly 4 digits.",
  INVALID_MASTER_PIN: "Enter and confirm an 8-digit Master PIN.",
  MASTER_PIN_REQUIRED: "Choose an 8-digit Master PIN to create your household.",
  HOUSEHOLD_SETUP_IN_PROGRESS:
    "Household setup is already open in another browser. Continue there, or try again after that setup session expires.",
  HOUSEHOLD_ALREADY_CONFIGURED:
    "This server already has a household. Sign in with its Master PIN.",
  HOUSEHOLD_SETUP_REQUIRED:
    "Finish setting up the household with its Master PIN before signing in to administration.",
  HOUSEHOLD_RESTORE_REQUIRED:
    "Restore your cloud household using its existing Master PIN.",
  MASTER_PIN_IMMUTABLE:
    "A Master PIN is already set. Use Change Master PIN to update it.",
  MASTER_PIN_SETUP_PENDING:
    "Master PIN setup is already in progress. Try again shortly.",
  LOCAL_ACCOUNT_UNAVAILABLE:
    "This local account is no longer available. Choose another account.",
  SIGN_OUT_FIRST:
    "Sign out of the online account before opening a local account.",
  PIN_RESET_UNAVAILABLE:
    "Ask the household owner to reset this profile PIN in household administration.",
  ACCOUNT_SIGN_IN_REQUIRED: "Sign in to your StreamerAI account again.",
  PIN_INCORRECT: "That PIN was not accepted. Please try again.",
  PIN_RATE_LIMITED: "Too many PIN attempts. Wait a moment and try again.",
  MASTER_PIN_UPGRADE_REQUIRED:
    "Confirm your current household Master PIN in household administration.",
  MASTER_PIN_CLOUD_UNAVAILABLE:
    "Household ownership cannot be verified right now. Please try again.",
  MASTER_PIN_CHANGED:
    "The Master PIN changed on another device. Check the current PIN and try again.",
  HOUSEHOLD_CLOUD_CONFLICT:
    "This cloud account does not own the household connected to this server. Sign in with the household owner's account.",
  HOUSEHOLD_CLOUD_UNAVAILABLE:
    "Cloud services are unavailable. Your local household remains on this server. Try again later.",
  PAIRING_NOT_FOUND:
    "This sign-in request is no longer available. Get a new code and try again.",
  HOUSEHOLD_BACKUP_REQUIRED:
    "This household has no encrypted cloud backup. Import a local backup or create a new household.",
  HOUSEHOLD_NOT_FOUND:
    "This cloud household is no longer available. Refresh and choose another household.",
  ACCOUNT_REAUTH_REQUIRED:
    "Confirm household ownership with a fresh cloud sign-in and try again.",
  INSTALLATION_OWNER_REQUIRED:
    "Open household administration and sign in as the household owner.",
  AUTH_UNAVAILABLE: "Sign-in is temporarily unavailable. Please try again.",
  ACCOUNT_SERVICE_UNAVAILABLE:
    "Sign-in is temporarily unavailable. Please try again.",
  HISTORY_EVENT_NOT_FOUND: "That history item no longer exists.",
  IDEMPOTENCY_CONFLICT:
    "This request conflicts with an earlier discovery request. Please send it again.",
  DISCOVERY_SESSION_NOT_FOUND:
    "This conversation has expired. Start a new discovery request.",
  INTEGRATION_NOT_CONFIGURED:
    "Finish configuring the required integration and try again.",
  INVALID_REQUEST:
    "Some information is missing or invalid. Check it and try again.",
  LOCAL_AGENT_ADDRESS_INVALID:
    "Enter a local or private Ollama API address and a valid model name.",
  RATE_LIMITED: "The provider is busy. Wait a moment and try again.",
  ENVIRONMENT_LOCATIONS_UNAVAILABLE:
    "City search is temporarily unavailable. Please try again in a moment.",
  FOLDER_BROWSE_FAILED:
    "Cannot read that folder. Check the server's permissions or enter another path.",
  FOLDER_PICKER_LOCAL_ONLY:
    "Open StreamerAI on the home server to use Select folder, or enter the server path manually.",
  FOLDER_PICKER_BUSY: "A folder picker is already open on the home server.",
  MCP_HOST_CONFIG_FAILED:
    "The agent's configuration file could not be changed. Check that it is valid and not read-only.",
  MCP_HOST_FAILED: "The agent's configuration could not be changed.",
  MCP_BRIDGE_MISSING:
    "The StreamerAI MCP bridge is missing from this server build. Rebuild or reinstall the server.",
  FOLDER_PICKER_FAILED:
    "The folder picker is unavailable. Enter the folder path manually.",
  DOWNLOAD_STORAGE_INVALID:
    "Choose an existing, writable folder on the server that is not already connected.",
  DOWNLOAD_STORAGE_IN_USE:
    "This folder contains saved or active downloads. Manage them in Downloads before removing it.",
  LOCAL_FOLDER_INVALID:
    "The home server could not access that folder. Enter an absolute path that exists on the server and is available to StreamerAI.",
};

async function readPublicErrorCode(
  response: Response,
): Promise<string | undefined> {
  const value: unknown = await response.json().catch(() => undefined);
  if (!isRecord(value) || !isRecord(value.error)) return undefined;
  return typeof value.error.code === "string" ? value.error.code : undefined;
}

function request<T>(path: string, init?: RequestInit): Promise<T> {
  const operation = performRequest<T>(path, init);
  return init?.method && init.method !== "GET"
    ? trackUpdateWrite(operation)
    : operation;
}

async function performRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  const displayHeight =
    typeof window === "undefined"
      ? 1080
      : Math.round(
          Math.min(window.screen.width, window.screen.height) *
            (window.devicePixelRatio || 1),
        );

  try {
    response = await fetch(`/api/v1${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      headers: {
        Accept: "application/json",
        "Accept-Language": currentLocale(),
        "X-Streamer-Display-Height": String(
          displayHeight >= 240 && displayHeight <= 4320 ? displayHeight : 1080,
        ),
        ...(init?.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
        ...init?.headers,
      },
    });
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    if (typeof window !== "undefined")
      window.dispatchEvent(new Event(connectionInterrupted));
    throw new ApiConnectionError(
      translate(
        "The home server is unreachable. Check that StreamerAI is running.",
      ),
    );
  }

  if (!response.ok) {
    // Read only the stable domain code. Never surface upstream messages or bodies:
    // they can contain provider details or credentials.
    const code = await readPublicErrorCode(response);
    if (!code && isGatewayFailure(response)) {
      if (typeof window !== "undefined")
        window.dispatchEvent(new Event(connectionInterrupted));
      throw new ApiConnectionError(
        translate("The home server is currently unreachable."),
        response.status,
      );
    }
    if (
      (code === "AUTH_REQUIRED" ||
        code === "UNAUTHENTICATED" ||
        code === "INSTALLATION_ACCESS_REQUIRED") &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new Event("streamer:auth-required"));
    }
    if (code === "PROFILE_LOCKED" && typeof window !== "undefined") {
      window.dispatchEvent(new Event("streamer:profile-locked"));
    }
    const domainMessage =
      code && Object.hasOwn(domainErrorMessages, code)
        ? domainErrorMessages[code]
        : undefined;
    if (domainMessage) {
      throw new ApiError(translate(domainMessage), response.status, code);
    }
    if (response.status === 401 || response.status === 403) {
      throw new ApiError(
        translate("The credential was not accepted. Check it and try again."),
        response.status,
      );
    }
    throw new ApiError(
      translate("The connection could not be completed. Please try again."),
      response.status,
    );
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readNetworkStorageStatus(value: unknown): NetworkStorageStatus {
  if (
    !isRecord(value) ||
    typeof value.configured !== "boolean" ||
    typeof value.fileCount !== "number" ||
    !Number.isSafeInteger(value.fileCount) ||
    value.fileCount < 0 ||
    (value.checkedAt !== null &&
      (typeof value.checkedAt !== "string" ||
        !Number.isFinite(Date.parse(value.checkedAt))))
  )
    throw new ApiError(
      translate("The home server returned an invalid storage status."),
    );
  return {
    configured: value.configured,
    fileCount: value.fileCount,
    checkedAt:
      value.checkedAt === null ? null : new Date(value.checkedAt).toISOString(),
  };
}

const integrationErrors = new Set<PublicIntegrationErrorCode>([
  "CREDENTIAL_REQUIRED",
  "CREDENTIAL_REJECTED",
  "RATE_LIMITED",
  "TIMEOUT",
  "INVALID_RESPONSE",
  "PROVIDER_UNAVAILABLE",
  "SECURE_STORAGE_UNAVAILABLE",
  "UNKNOWN",
]);

/** Copies only public contract fields so an unexpected server body can never reach UI state. */
function readIntegrationResult(
  value: unknown,
  expectedIntegrationId: IntegrationId,
): IntegrationConnectionResult | undefined {
  if (
    !isRecord(value) ||
    value.integrationId !== expectedIntegrationId ||
    typeof value.ok !== "boolean"
  )
    return undefined;
  const persistence =
    value.persistence === "memory" || value.persistence === "secure-local"
      ? value.persistence
      : undefined;

  if (value.ok) {
    if (
      (value.status !== "verified" && value.status !== "connected") ||
      (value.messageCode !== "VERIFIED" && value.messageCode !== "CONNECTED")
    )
      return undefined;
    return {
      ok: true,
      integrationId: expectedIntegrationId,
      status: value.status,
      messageCode: value.messageCode,
      ...(persistence ? { persistence } : {}),
    };
  }

  if (
    (value.status !== "action-required" && value.status !== "unavailable") ||
    typeof value.messageCode !== "string" ||
    !integrationErrors.has(value.messageCode as PublicIntegrationErrorCode)
  )
    return undefined;
  return {
    ok: false,
    integrationId: expectedIntegrationId,
    status: value.status,
    messageCode: value.messageCode as PublicIntegrationErrorCode,
    ...(persistence ? { persistence } : {}),
  };
}

async function connectWithToken(
  token: string,
  profileId = "default",
  id: "tmdb" | "opensubtitles" = "tmdb",
): Promise<IntegrationConnectionResult> {
  let response: Response;
  try {
    response = await fetch(`/api/v1/integrations/${id}/connect`, {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      headers: {
        Accept: "application/json",
        "Accept-Language": currentLocale(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ token, profileId }),
    });
  } catch {
    throw new ApiError(
      translate(
        "The home server is unreachable. Check that StreamerAI is running.",
      ),
    );
  }

  const body: unknown = await response.json().catch(() => undefined);
  const result = readIntegrationResult(body, id);
  if (result) return result;
  if (response.status === 401 || response.status === 403) {
    throw new ApiError(
      translate("The credential was not accepted. Check it and try again."),
      response.status,
    );
  }
  throw new ApiError(
    translate("The connection could not be completed. Please try again."),
    response.status,
  );
}

async function connectWebshare(
  username: string,
  password: string,
  profileId = "default",
  id: "webshare" | "webshare-subtitles" = "webshare",
): Promise<IntegrationConnectionResult> {
  let response: Response;
  try {
    response = await fetch(`/api/v1/integrations/${id}/connect`, {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      headers: {
        Accept: "application/json",
        "Accept-Language": currentLocale(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ username, password, profileId }),
    });
  } catch {
    throw new ApiError(
      translate(
        "The home server is unreachable. Check that StreamerAI is running.",
      ),
    );
  }
  const body: unknown = await response.json().catch(() => undefined);
  const result = readIntegrationResult(body, id);
  if (result) return result;
  throw new ApiError(
    response.status === 401
      ? translate(
          "Webshare did not accept these credentials. Check them and try again.",
        )
      : translate(
          "The Webshare connection could not be completed. Please try again.",
        ),
    response.status,
  );
}

async function connectHellspy(
  username: string,
  password: string,
  profileId = "default",
): Promise<IntegrationConnectionResult> {
  let response: Response;
  try {
    response = await fetch("/api/v1/integrations/hellspy/connect", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-Language": currentLocale(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ username, password, profileId }),
    });
  } catch {
    throw new ApiError(
      translate(
        "The home server is unreachable. Check that StreamerAI is running.",
      ),
    );
  }
  const result = readIntegrationResult(
    await response.json().catch(() => undefined),
    "hellspy",
  );
  if (result) return result;
  throw new ApiError(
    translate(
      "The Hellspy connection could not be completed. Please try again.",
    ),
    response.status,
  );
}

interface SetupStatusResponse {
  complete: boolean;
  requiredSteps: string[];
  profile: unknown;
  integrations: {
    tmdb?: { configured?: boolean; status?: string };
    webshare?: { configured?: boolean; status?: string };
    localAi?: { enabled?: boolean; configured?: boolean; status?: string };
  };
  capabilities?: { playback?: boolean };
}

function readProfile(value: unknown): ProfileDraft | undefined {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.name !== "string" ||
    !["en", "cs", "de"].includes(String(value.locale)) ||
    !Array.isArray(value.preferences) ||
    !value.preferences.every((preference) => typeof preference === "string")
  ) {
    return undefined;
  }
  const appearance = AppearancePreferencesSchema.safeParse(
    value.appearance ?? {},
  );
  return {
    name: value.name,
    locale: value.locale as ProfileDraft["locale"],
    preferences: value.preferences,
    playback: DEFAULT_PLAYBACK_PREFERENCES,
    appearance: appearance.success
      ? appearance.data
      : AppearancePreferencesSchema.parse({}),
  };
}

export const apiClient: StreamerApi = {
  getPlugins: () => request("/plugins"),
  managePlugin: (action) =>
    request("/plugins/actions", {
      method: "POST",
      body: JSON.stringify(action),
    }),
  getMovieGlossary: async (pair) => {
    const query = pair
      ? "?" + new URLSearchParams({ from: pair.from, to: pair.to })
      : "";
    const catalog = await request<MovieGlossaryCatalog>(
      "/admin/subtitle-translation/glossary" + query,
    );
    // Older servers only shipped the English to Czech catalog.
    if (catalog.availablePairs) return catalog;
    const legacy = { from: "en", to: "cs" } as const;
    return { ...catalog, ...legacy, availablePairs: [legacy] };
  },
  getSubtitleLookup: () =>
    request<SubtitleLookupSettings>("/admin/subtitle-lookup"),
  saveSubtitleLookup: (settings) =>
    request<SubtitleLookupSettings>("/admin/subtitle-lookup", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  getSubtitleTranslation: (setup = false) =>
    request<SubtitleTranslationAdmin & { configured?: boolean }>(
      "/admin/subtitle-translation" + (setup ? "?setup=1" : ""),
    ),
  saveSubtitleTranslation: (settings) =>
    request<SubtitleTranslationAdmin>("/admin/subtitle-translation", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  getHarnessSettings: () => request<HarnessSettings>("/admin/harness"),
  getModelKeepAlive: () =>
    request<ModelKeepAlive>("/admin/inference/keep-alive"),
  saveModelKeepAlive: (value) =>
    request<ModelKeepAlive>("/admin/inference/keep-alive", {
      method: "PUT",
      body: JSON.stringify(value),
    }),
  getBuiltinInference: (refresh) =>
    request<BuiltinInferenceStatus>(
      "/admin/inference" + (refresh ? "?refresh=1" : ""),
    ),
  startAutoAgent: (input) =>
    request<AutoAgentJob>("/admin/inference/auto", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  confirmAutoAgent: (input) =>
    request<{ ok: boolean }>("/admin/inference/auto/confirm", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  recommendCli: (provider) =>
    request<CliRecommendation>("/admin/inference/recommend", {
      method: "POST",
      body: JSON.stringify({ provider }),
    }),
  prepareInference: (input) =>
    request<BuiltinInferenceStatus>("/admin/inference/prepare", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  cancelInference: () =>
    request<BuiltinInferenceStatus>("/admin/inference/prepare", {
      method: "DELETE",
    }),
  saveHarnessSettings: (settings) =>
    request<HarnessSettings>("/admin/harness", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  getTranscriptionSetup: () => request("/admin/transcription"),
  prepareTranscription: (update = false) =>
    request("/admin/transcription/prepare", {
      method: "POST",
      body: JSON.stringify({ update }),
    }),
  removeTranscriptionModel: () =>
    request("/admin/transcription/model", { method: "DELETE" }),
  getSpeechSetup: () => request("/admin/speech"),
  prepareSpeech: (update = false) =>
    request("/admin/speech/prepare", {
      method: "POST",
      body: JSON.stringify({ update }),
    }),
  removeSpeechModel: () => request("/admin/speech/model", { method: "DELETE" }),
  transcribeSpeech: (profileId, audio, signal) =>
    request(`/profiles/${encodeURIComponent(profileId)}/speech/transcribe`, {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: audio,
      signal,
    }),
  startLocalSession: (recoveredAccountId, masterPin) =>
    request("/auth/local", {
      method: "POST",
      body: JSON.stringify({
        recoveredAccountId,
        masterPin,
        ...(!masterPin ? { deferMasterPin: true } : {}),
      }),
    }),
  setupMasterPin: (pin, confirmation) =>
    request("/account/master-pin", {
      method: "POST",
      body: JSON.stringify({ pin, confirmation }),
    }),
  verifyMasterPin: (pin) =>
    request<void>("/account/master-pin/verify", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  changeMasterPin: (currentPin, newPin, confirmation) =>
    request("/account/master-pin", {
      method: "PUT",
      body: JSON.stringify({ currentPin, newPin, confirmation }),
    }),
  requestProfilePinReset: (profileId, purpose = "reset") =>
    request(`/profiles/${encodeURIComponent(profileId)}/pin-reset`, {
      method: "POST",
      body: JSON.stringify({ purpose }),
    }),
  pollProfilePinReset: (profileId, requestId) =>
    request(`/profiles/${encodeURIComponent(profileId)}/pin-reset/poll`, {
      method: "POST",
      body: JSON.stringify({ requestId }),
    }),
  setAccountSync: (enabled) =>
    request("/account/sync", {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
  getAuthStatus: () => request<AuthStatus>("/auth/status"),
  getInstallationStatus: () => request("/installation/status"),
  getWarpHealth: () => request("/installation/cloudflare-tunnel/health"),
  getCloudflareTunnel: () => request("/installation/cloudflare-tunnel"),
  setWarpInvites: (requiresWarp, warpTeam) =>
    request("/installation/cloudflare-tunnel/warp", {
      method: "PUT",
      body: JSON.stringify({ requiresWarp, warpTeam }),
    }),
  getServerConnectionSettings: () => request("/installation/connection"),
  setLanDiscovery: (lanVisible) =>
    request("/installation/connection", {
      method: "PUT",
      body: JSON.stringify({ lanVisible }),
    }),
  publishConnectionInvite: (inviteId) =>
    request("/installation/connection/invite", {
      method: "POST",
      body: JSON.stringify({ inviteId }),
    }),
  stopConnectionInvite: (inviteId) =>
    request("/installation/connection/invite", {
      method: "DELETE",
      body: JSON.stringify({ inviteId }),
    }),
  beginHouseholdSetup: () =>
    request("/installation/setup", { method: "POST", body: "{}" }),
  startDeviceAuthorization: (input) =>
    request<DeviceAuthorization>("/account/cloud/device", {
      method: "POST",
      ...(input ? { body: JSON.stringify(input) } : {}),
    }),
  pollDeviceAuthorization: (deviceCode) =>
    request("/account/cloud/device/poll", {
      method: "POST",
      body: JSON.stringify({ deviceCode }),
    }),
  getCloudHouseholds: () => request("/account/cloud/households"),
  selectCloudHousehold: (input) =>
    request("/account/cloud/households/select", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  authorizeInstallation: (input) =>
    request("/installation/authorize", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  resetProfilePin: (profileId) =>
    request(`/admin/profiles/${encodeURIComponent(profileId)}/pin-reset`, {
      method: "POST",
      body: JSON.stringify({ confirm: "reset-profile-pin" }),
    }),
  getProfilePinResetRequests: () => request("/admin/pin-resets"),
  decideProfilePinReset: (requestId, approve) =>
    request(`/admin/pin-resets/${encodeURIComponent(requestId)}/decision`, {
      method: "POST",
      body: JSON.stringify({ approve }),
    }),
  resetMasterPin: (newPin, confirmation) =>
    request("/admin/master-pin/reset", {
      method: "POST",
      body: JSON.stringify({ newPin, confirmation }),
    }),
  getBackupSchedule: () => request("/account/backup-schedule"),
  renameHousehold: (name) =>
    request("/admin/household", {
      method: "PUT",
      body: JSON.stringify({ name }),
    }),
  setAdminOnboarding: (state) =>
    request("/admin/onboarding", {
      method: "PUT",
      body: JSON.stringify({ state }),
    }),
  getHouseholdMerges: () => request("/admin/household-merges"),
  previewHouseholdMerge: (requestId, sourcePin) =>
    request("/admin/household-merge/preview", {
      method: "POST",
      body: JSON.stringify({ requestId, sourcePin }),
    }),
  completeHouseholdMerge: (requestId, sourcePin) =>
    request("/admin/household-merge/complete", {
      method: "POST",
      body: JSON.stringify({
        requestId,
        sourcePin,
        confirm: "merge-households",
      }),
    }),
  saveBackupSchedule: (input) =>
    request("/account/backup-schedule", {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  disconnectServer: (clientId) =>
    request<void>("/auth/disconnect", {
      method: "POST",
      body: JSON.stringify({ clientId }),
    }),
  disconnectCloud: () =>
    request("/account/cloud/disconnect", { method: "POST" }),
  getAccount: () => request<AccountOverview>("/account"),
  getAccountConnections: () =>
    request<AccountConnections>("/account/connections"),
  revokeAccountDevice: (deviceId) =>
    request<void>(`/account/devices/${encodeURIComponent(deviceId)}`, {
      method: "DELETE",
    }),
  syncAccount: () => request("/account/sync", { method: "POST" }),
  getProfileSync: (profileId) =>
    request(`/account/sync/profile/${encodeURIComponent(profileId)}`),
  setProfileSyncPaused: (profileId, paused) =>
    request(`/account/sync/profile/${encodeURIComponent(profileId)}`, {
      method: "PUT",
      body: JSON.stringify({ paused }),
    }),
  unlockProfile: (profileId, pin) =>
    request<void>(`/profiles/${encodeURIComponent(profileId)}/unlock`, {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  lockProfile: (profileId) =>
    request<void>(`/profiles/${encodeURIComponent(profileId)}/lock`, {
      method: "POST",
    }),
  setProfilePin: (profileId, pin, currentPin) =>
    request<{ pinEnabled: boolean }>(
      `/profiles/${encodeURIComponent(profileId)}/pin`,
      {
        method: "PUT",
        body: JSON.stringify({ pin, ...(currentPin ? { currentPin } : {}) }),
      },
    ),
  getMediaSourcePreferences: (profileId = "default") =>
    request<unknown>(
      `/profiles/${encodeURIComponent(profileId)}/media-source-preferences`,
    ).then((value) => MediaSourcePreferencesSchema.parse(value)),
  getSourceFeedback: (profileId, titleId) =>
    request<unknown>(
      `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}/source-feedback`,
    ).then((value) => SourceFeedbackResponseSchema.parse(value)),
  saveSourceFeedback: (profileId, titleId, sourceId, vote) =>
    request<unknown>(
      `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}/source-feedback`,
      { method: "PUT", body: JSON.stringify({ sourceId, vote }) },
    ).then((value) => SourceFeedbackResponseSchema.parse(value)),
  getSourceFeedbackSettings: (profileId) =>
    request<unknown>(
      `/profiles/${encodeURIComponent(profileId)}/source-feedback-settings`,
    ).then((value) => SourceFeedbackSettingsSchema.parse(value)),
  saveSourceFeedbackSettings: (profileId, enabled) =>
    request<unknown>(
      `/profiles/${encodeURIComponent(profileId)}/source-feedback-settings`,
      { method: "PUT", body: JSON.stringify({ enabled }) },
    ).then((value) => SourceFeedbackSettingsSchema.parse(value)),
  saveMediaSourcePreferences: (preferences, profileId = "default") =>
    request<unknown>(
      `/profiles/${encodeURIComponent(profileId)}/media-source-preferences`,
      { method: "PUT", body: JSON.stringify(preferences) },
    ).then((value) => MediaSourcePreferencesSchema.parse(value)),
  searchEnvironmentLocations: (query, language = "en", signal) =>
    request<EnvironmentLocationsResponse>(
      `/environment/locations?${new URLSearchParams({ q: query, language })}`,
      { signal },
    ),
  getEnvironmentWeather: (latitude, longitude, signal) =>
    request<EnvironmentWeatherResponse>(
      `/environment/weather?${new URLSearchParams({ latitude: String(latitude), longitude: String(longitude) })}`,
      { signal },
    ),
  getIntegrations: (profileId = "default") =>
    request<{ items: IntegrationCatalogItem[] }>(
      `/integrations?profileId=${encodeURIComponent(profileId)}`,
    ),
  setIntegrationSelected: (id, selected, profileId = "default") =>
    request<IntegrationCatalogItem>(
      `/integrations/${encodeURIComponent(id)}/selection`,
      {
        method: "PUT",
        body: JSON.stringify({ selected, profileId }),
      },
    ),
  disconnectIntegration: (id, profileId = "default") =>
    request<void>(
      `/integrations/${encodeURIComponent(id)}?profileId=${encodeURIComponent(profileId)}`,
      {
        method: "DELETE",
      },
    ),
  connectNetworkStorage: (id, settings, profileId = "default") =>
    request<unknown>(`/integrations/${encodeURIComponent(id)}/connect`, {
      method: "POST",
      redirect: "error",
      body: JSON.stringify({
        profileId,
        host: settings.host,
        port: settings.port,
        username: settings.username,
        password: settings.password,
        path: settings.path,
        share: id === "nas" ? settings.share : undefined,
        domain: id === "nas" ? settings.domain : undefined,
        hostKey: id === "sftp" ? settings.hostKey : undefined,
        allowInsecure: id === "ftp" ? settings.allowInsecure : undefined,
      }),
    }).then(readNetworkStorageStatus),
  recheckNetworkStorage: (id, profileId = "default") =>
    request<unknown>(`/integrations/${encodeURIComponent(id)}/recheck`, {
      method: "POST",
      body: JSON.stringify({ profileId }),
    }).then(readNetworkStorageStatus),
  getDownloadDestinations: () =>
    request<{ roots: { id: string; path: string }[] }>(
      "/download-destinations",
    ),
  getDownloadStorage: () => request<DownloadStorageConfig>("/admin/storage"),
  configureDownloadStorage: (settings) =>
    request<DownloadStorageConfig>("/admin/storage", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  addDownloadDestination: (path) =>
    request<DownloadStorageConfig>("/admin/storage/roots", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  removeDownloadDestination: (id) =>
    request<DownloadStorageConfig>(
      "/admin/storage/roots/" + encodeURIComponent(id),
      { method: "DELETE" },
    ),
  setLocalScanInterval: (hours) =>
    request<LocalFolderConfig>("/integrations/local-files/auto-scan", {
      method: "PUT",
      body: JSON.stringify({ hours }),
    }),
  getLocalFolders: () =>
    request<LocalFolderConfig>("/integrations/local-files"),
  browseServerFolders: (path) =>
    request<ServerFolders>("/admin/local-folders/browse", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  selectLocalFolder: async () =>
    (await request<LocalFolderConfig | undefined>(
      "/integrations/local-files/select-folder",
      { method: "POST" },
    )) ?? null,
  addLocalFolder: (path) =>
    request<LocalFolderConfig>("/integrations/local-files/roots", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  removeLocalFolder: (rootId) =>
    request<LocalFolderConfig>(
      `/integrations/local-files/roots/${encodeURIComponent(rootId)}`,
      { method: "DELETE" },
    ),
  setLocalFormats: (extensions) =>
    request<LocalFolderConfig>("/integrations/local-files/formats", {
      method: "PUT",
      body: JSON.stringify({ extensions }),
    }),
  scanLocalFolders: () =>
    request<LocalFolderConfig>("/integrations/local-files/scan", {
      method: "POST",
    }),
  getOfflineDownloads: (profileId) =>
    request<{ items: OfflineDownload[] }>(
      `/profiles/${encodeURIComponent(profileId)}/offline-downloads`,
    ),
  getPreferredSource: (profileId, titleId, episode) => {
    const query = episode
      ? `?seasonNumber=${episode.seasonNumber}&episodeNumber=${episode.episodeNumber}`
      : "";
    return request<PreferredSourceSelection>(
      `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}/preferred-source${query}`,
    );
  },
  pickSourceWithAi: async (profileId, titleId, sources, episode) =>
    SourceAiPickResponseSchema.parse(
      await request<SourceAiPickResponse>(
        `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}/ai-pick`,
        { method: "POST", body: JSON.stringify({ sources, episode }) },
      ),
    ),
  startOfflineDownload: (
    profileId,
    titleId,
    sourceId,
    rootId,
    replaceExisting = false,
  ) =>
    request<OfflineDownload>(
      `/profiles/${encodeURIComponent(profileId)}/offline-downloads`,
      {
        method: "POST",
        body: JSON.stringify({ titleId, sourceId, rootId, replaceExisting }),
      },
    ),
  startDirectDownload: (
    profileId,
    candidateId,
    rootId,
    replaceExisting,
    providerId,
  ) =>
    request<OfflineDownload>(
      `/profiles/${encodeURIComponent(profileId)}/offline-downloads/direct`,
      {
        method: "POST",
        body: JSON.stringify({
          candidateId,
          rootId,
          replaceExisting,
          providerId,
        }),
      },
    ),
  getDirectSearchProviders: (profileId) =>
    request<{ providers: DirectSearchProvider[] }>(
      `/profiles/${encodeURIComponent(profileId)}/direct-search/providers`,
    ),
  getDirectSearchDetails: (profileId, providerId, candidateIds) =>
    request<{
      items: { candidateId: string; format: DirectSearchFormat | null }[];
    }>(`/profiles/${encodeURIComponent(profileId)}/direct-search/details`, {
      method: "POST",
      body: JSON.stringify({ providerId, candidateIds }),
    }),
  directSearch: (profileId, providerId, query, offset = 0) =>
    request<DirectSearchPage>(
      `/profiles/${encodeURIComponent(profileId)}/direct-search?${new URLSearchParams({ provider: providerId, q: query, offset: String(offset) })}`,
    ),
  inspectDirectSource: (profileId, item) =>
    request<DirectSearchDetails>(
      `/profiles/${encodeURIComponent(profileId)}/direct-search/inspect`,
      {
        method: "POST",
        body: JSON.stringify({
          providerId: item.providerId,
          candidateId: item.candidateId,
        }),
      },
    ),
  prepareDirectPlayback: (profileId, item) =>
    request<{ playback: PlaybackGrantContract; title: CatalogTitle }>(
      `/profiles/${encodeURIComponent(profileId)}/direct-search/play`,
      {
        method: "POST",
        body: JSON.stringify({
          providerId: item.providerId,
          candidateId: item.candidateId,
          releaseName: item.releaseName,
        }),
      },
    ),
  cancelOfflineDownload: (profileId, downloadId) =>
    request<void>(
      `/profiles/${encodeURIComponent(profileId)}/offline-downloads/${encodeURIComponent(downloadId)}`,
      { method: "DELETE" },
    ),
  deleteOfflineDownload: (profileId, downloadId) =>
    request<void>(
      `/profiles/${encodeURIComponent(profileId)}/offline-downloads/${encodeURIComponent(downloadId)}`,
      { method: "DELETE" },
    ),
  getSetupStatus: async (profileId = "default") => {
    const status = await request<SetupStatusResponse>(
      `/setup/status?profileId=${encodeURIComponent(profileId)}`,
    );
    const complete = status.complete;
    const tmdbIntegration = status.integrations.tmdb;
    const tmdbConnected =
      tmdbIntegration?.configured === true ||
      tmdbIntegration?.status === "connected" ||
      (tmdbIntegration === undefined &&
        !status.requiredSteps.includes("connect_metadata") &&
        !status.requiredSteps.includes("connect_tmdb") &&
        complete);
    const localAi = status.integrations.localAi;
    const webshare = status.integrations.webshare;
    const localAiConnected =
      localAi?.enabled === true &&
      ["connected", "ready", "available"].includes(localAi.status ?? "ready");
    const profile = readProfile(status.profile);
    return {
      complete,
      tmdb: tmdbConnected ? "connected" : "not-configured",
      webshare:
        webshare?.configured === true || webshare?.status === "connected"
          ? "connected"
          : "not-configured",
      localAi: localAiConnected ? "connected" : "not-configured",
      playback: status.capabilities?.playback === true,
      ...(profile ? { profile } : {}),
    };
  },
  connectTmdb: (...args) => trackUpdateWrite(connectWithToken(...args)),
  connectOpenSubtitles: (token, profileId) =>
    trackUpdateWrite(connectWithToken(token, profileId, "opensubtitles")),
  connectWebshareSubtitles: (user, password, profileId) =>
    trackUpdateWrite(
      connectWebshare(user, password, profileId, "webshare-subtitles"),
    ),
  connectWebshare: (...args) => trackUpdateWrite(connectWebshare(...args)),
  connectHellspy: (...args) => trackUpdateWrite(connectHellspy(...args)),
  detectLocalAi: (profileId = "default") =>
    request<LocalAiResult>("/inference/detect", {
      method: "POST",
      body: JSON.stringify({ profileId }),
    }),
  getLocalAgent: (profileId = "default") =>
    request<LocalAgentInfo>(
      `/inference/agent?profileId=${encodeURIComponent(profileId)}`,
    ),
  getOllamaConfig: (profileId = "default") =>
    request<{ model: string; baseUrl: string }>(
      `/inference/agent/ollama-config?profileId=${encodeURIComponent(profileId)}`,
    ),
  getAgentSelection: (profileId = "default") =>
    request<AgentSelection>(
      `/inference/selection?profileId=${encodeURIComponent(profileId)}`,
    ),
  getLocalAgentCapabilities: (profileId = "default") =>
    request<{ providers: LocalAgentCapability[] }>(
      `/inference/local-providers?profileId=${encodeURIComponent(profileId)}`,
    ),
  getCustomLocalAgent: (profileId = "default") =>
    request<{ configured: boolean; baseUrl: string; model: string }>(
      `/inference/custom?profileId=${encodeURIComponent(profileId)}`,
    ),
  saveCustomLocalAgent: (input) =>
    request<{ configured: boolean; baseUrl: string; model: string }>(
      "/inference/custom",
      { method: "PUT", body: JSON.stringify(input) },
    ),
  verifyCustomLocalAgent: (profileId = "default") =>
    request<{ ok: boolean }>("/inference/custom/verify", {
      method: "POST",
      body: JSON.stringify({ profileId }),
    }),
  verifyCustomLocalCandidate: (input) =>
    request<{ ok: boolean }>("/inference/custom/verify", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  getAgentModels: (
    provider,
    profileId = "default",
    reasoningEffort = "low",
    refresh = false,
  ) =>
    request<AgentModelCatalog>(
      `/inference/models?profileId=${encodeURIComponent(profileId)}&provider=${encodeURIComponent(provider)}&reasoningEffort=${encodeURIComponent(reasoningEffort)}${refresh ? "&refresh=1" : ""}`,
    ),
  setAgentSelection: (input) =>
    request<AgentSelection>("/inference/selection", {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  saveAgentApiKey: (input) =>
    request<{ provider: AgentBackend; configured: boolean }>(
      "/inference/api-credential",
      { method: "PUT", body: JSON.stringify(input) },
    ),
  getAgentApiKeyStatus: (provider, profileId = "default") =>
    request<{ provider: AgentBackend; configured: boolean }>(
      `/inference/api-credential?profileId=${encodeURIComponent(profileId)}&provider=${encodeURIComponent(provider)}`,
    ),
  deleteAgentApiKey: (input) =>
    request<{ provider: AgentBackend; configured: boolean }>(
      "/inference/api-credential",
      { method: "DELETE", body: JSON.stringify(input) },
    ),
  getMcpHosts: (profileId) =>
    request<McpHostsOverview>(
      `/profiles/${encodeURIComponent(profileId)}/mcp/hosts`,
    ),
  connectMcpHosts: (profileId, hosts) =>
    request<McpHostsOverview>(
      `/profiles/${encodeURIComponent(profileId)}/mcp/hosts`,
      { method: "POST", body: JSON.stringify(hosts ? { hosts } : {}) },
    ),
  removeMcpHost: (profileId, host) =>
    request<McpHostsOverview>(
      `/profiles/${encodeURIComponent(profileId)}/mcp/hosts/${encodeURIComponent(host)}`,
      { method: "DELETE" },
    ),
  createMcpManualSetup: (profileId) =>
    request<McpManualSetup>(
      `/profiles/${encodeURIComponent(profileId)}/mcp/manual`,
      { method: "POST", body: "{}" },
    ),
  startMcpConnector: (profileId) =>
    request<McpConnectorLaunch>(
      `/profiles/${encodeURIComponent(profileId)}/mcp/connector`,
      { method: "POST", body: "{}" },
    ),
  getMcpConnector: (profileId, ticket) =>
    request<McpConnectorStatus>(
      `/profiles/${encodeURIComponent(profileId)}/mcp/connector/${encodeURIComponent(ticket)}`,
    ),
  connectLocalAgent: (input) =>
    request<LocalAgentConnectResult>("/inference/agent/connect", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  verifyOllamaModel: (input) =>
    request<{ ok: boolean; model: string; message: string }>(
      "/inference/agent/verify",
      { method: "POST", body: JSON.stringify(input) },
    ),
  pullLocalAgentModel: (profileId = "default", expectedModel) =>
    request<{ ok: boolean; model: string }>("/inference/agent/pull", {
      method: "POST",
      body: JSON.stringify({ profileId, expectedModel }),
    }),
  discoverLocalAgents: (profileId = "default") =>
    request<LocalAgentDiscovery>("/inference/discover", {
      method: "POST",
      body: JSON.stringify({ profileId }),
    }),
  getInferenceResidency: (signal, record = false, profileId = "default") =>
    request<{ state: "loaded" | "unloaded" | "unknown"; checkedAt: string }>(
      `/inference/residency?profileId=${encodeURIComponent(profileId)}${record ? "&record=true" : ""}`,
      { signal },
    ),
  completeSetup: (payload) =>
    request<void>("/setup/complete", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getProfiles: () =>
    request<{ items: ViewerProfile[]; limit: number }>("/profiles"),
  createProfile: (payload) =>
    request<ViewerProfile>("/profiles", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteProfile: (profileId) =>
    request<void>(`/profiles/${encodeURIComponent(profileId)}`, {
      method: "DELETE",
    }),
  updateProfile: (profileId, patch) =>
    request<ViewerProfile>(`/profiles/${encodeURIComponent(profileId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  getHome: (profileId) =>
    request<HomeFeed>(`/home?profileId=${encodeURIComponent(profileId)}`),
  setTitleLanguages: (profileId, titleId, languages) =>
    request<TitleLanguages>(
      `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}/languages`,
      { method: "PUT", body: JSON.stringify(languages) },
    ),
  getTitleDetail: (profileId, titleId, retry = false, prefetch = false) => {
    const query = new URLSearchParams();
    if (retry) query.set("retry", "true");
    if (prefetch) query.set("prefetch", "true");
    return request<TitleDetail>(
      `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}${query.size ? `?${query}` : ""}`,
    );
  },
  recordTitleOpen: (profileId, titleId) =>
    request<{ priority: "low" | "high" }>(
      `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}/open`,
      { method: "POST" },
    ),
  toggleTitlePriority: (profileId, titleId) =>
    request<{ priority: "low" | "high" }>(
      `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}/priority`,
      { method: "POST" },
    ),
  forceTitleSearch: (profileId, titleId) =>
    request<{ detail: TitleDetail; foundSources: number }>(
      `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}/force-search`,
      { method: "POST" },
    ),
  forceEpisodeSearch: (profileId, titleId, episode) =>
    request<{ detail: TitleDetail; sources: TitleSource[] }>(
      `/profiles/${encodeURIComponent(profileId)}/titles/${encodeURIComponent(titleId)}/episodes/force-search`,
      { method: "POST", body: JSON.stringify(episode) },
    ),
  planDiscovery: async (payload, signal) =>
    DiscoveryPlanSchema.parse(
      await request<unknown>("/discovery/plan", {
        method: "POST",
        body: JSON.stringify(payload),
        signal,
      }),
    ),
  discover: (payload, signal) =>
    request<DiscoveryResponse>("/discovery/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    }),
  discoverFast: (payload, signal) =>
    request<DiscoveryResponse>("/discovery/fast", {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    }),
  cancelDiscovery: (profileId, idempotencyKey) =>
    request<void>("/discovery/cancel", {
      method: "POST",
      body: JSON.stringify({ profileId, idempotencyKey }),
      signal: AbortSignal.timeout(10_000),
    }),
  getLibrary: (profileId) =>
    request<LibraryResponse>(
      `/profiles/${encodeURIComponent(profileId)}/library`,
    ),
  addToLibrary: (profileId, titleId) =>
    request<LibraryResponse>(
      `/profiles/${encodeURIComponent(profileId)}/library/${encodeURIComponent(titleId)}`,
      {
        method: "PUT",
      },
    ),
  removeFromLibrary: (profileId, titleId) =>
    request<void>(
      `/profiles/${encodeURIComponent(profileId)}/library/${encodeURIComponent(titleId)}`,
      {
        method: "DELETE",
      },
    ),
  getHistory: (profileId) =>
    request<HistoryResponse>(
      `/profiles/${encodeURIComponent(profileId)}/history`,
    ),
  removeHistoryEvent: (profileId, eventId) =>
    request<void>(
      `/profiles/${encodeURIComponent(profileId)}/history/${encodeURIComponent(eventId)}`,
      { method: "DELETE" },
    ),
  clearHistory: (profileId) =>
    request<void>(`/profiles/${encodeURIComponent(profileId)}/history/clear`, {
      method: "POST",
      body: JSON.stringify({ confirmationToken: "clear-history" }),
    }),
  startPlayback: (profileId, titleId) =>
    request<PlaybackStartResult>(
      `/profiles/${encodeURIComponent(profileId)}/playback/start`,
      { method: "POST", body: JSON.stringify({ titleId }) },
    ),
  preparePlayback: (profileId, titleId, episode, sourceId) =>
    request<PlaybackPrepareResult>(
      `/profiles/${encodeURIComponent(profileId)}/playback/prepare`,
      {
        method: "POST",
        body: JSON.stringify({ titleId, ...episode, sourceId }),
      },
    ),
  checkPlayback: (profileId, titleId, episode, sourceId) =>
    request<PlaybackCheckResult>(
      `/profiles/${encodeURIComponent(profileId)}/playback/check`,
      {
        method: "POST",
        body: JSON.stringify({ titleId, ...episode, sourceId }),
      },
    ),
  getPlaybackManifest: (grantId, lookup, manualAudioIndex) =>
    request<PlaybackMediaInfo>(
      `/playback/grants/${encodeURIComponent(grantId)}/manifest` +
        (lookup === "manual"
          ? "?subtitles=manual" +
            (manualAudioIndex === undefined
              ? ""
              : "&audioStreamIndex=" + manualAudioIndex)
          : lookup === undefined
            ? ""
            : `?audioStreamIndex=${lookup}`),
    ),
  closePlayback: (grantId) =>
    request<void>(`/playback/grants/${encodeURIComponent(grantId)}`, {
      method: "DELETE",
    }),
  savePlaybackProgress: (
    grantId,
    progressPercent,
    positionSeconds = 0,
    durationSeconds = 0,
    interruption,
  ) =>
    request<void>(`/playback/grants/${encodeURIComponent(grantId)}/progress`, {
      method: "POST",
      body: JSON.stringify({
        progressPercent,
        positionSeconds,
        durationSeconds,
        interruption,
      }),
    }),
};

export function safeErrorMessage(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : translate(
        "Something unexpected happened. No credentials were logged; please try again.",
      );
}
