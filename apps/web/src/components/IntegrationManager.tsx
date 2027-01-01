import { useSubtitleLookupPanels } from "./SubtitleLookupPanel";
import { agentStatus } from "./agent-status";
import { translate, useTranslation } from "../i18n";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { UpdateSaveError, useUpdateSave, useUpdatePending } from "./updateSave";
import { resolveMediaSourceOrder } from "@streamer-ai/contracts";
import type {
  AccountOverview,
  ConnectionState,
  IntegrationCatalogItem,
  StreamerApi,
} from "../api/client";
import { safeErrorMessage } from "../api/client";
import {
  isNetworkStorageId,
  type NetworkStorageId,
  type NetworkStorageSettings,
} from "../api/networkStorage";
import type {
  BundledService,
  InstalledPlugin,
  PluginOffer,
} from "../api/plugins";
import { isMediaAccountId, publisherName } from "./pluginCatalog";
import { InfoTip } from "./InfoTip";
import { SourceIcon } from "./SourceIcon";
import { LocalFolderSettings } from "./LocalFolderSettings";
import { NetworkStorageForm } from "./NetworkStorageForm";
import { SourceFeedbackSettings } from "./SourceFeedback";
import { AgentBackendSettings } from "./AgentBackendSettings";
import { useToasts } from "./ToastProvider";
import { Icon } from "./Icon";

type SourceCategory = IntegrationCatalogItem["category"];

function ServicePublisher({
  service,
}: {
  service?: BundledService | PluginOffer;
}) {
  const t = useTranslation();
  if (!service) return null;
  return (
    <span className="service-publisher">
      {t(publisherName(service))}
      {"preinstalled" in service &&
        service.preinstalled &&
        " · " + t("Preinstalled")}
    </span>
  );
}

const groups: {
  id: SourceCategory;
  title: string;
  emptyLabel: string;
  description: string;
}[] = [
  {
    id: "metadata",
    title: "Movie databases",
    emptyLabel: "Choose a movie database",
    description: "Title details, artwork and ratings.",
  },
  {
    id: "media",
    title: "Stream sources",
    emptyLabel: "Choose a stream source",
    description: "Choose where StreamerAI looks for videos.",
  },
  {
    id: "subtitle",
    title: "Subtitle sources",
    emptyLabel: "Choose a subtitle source",
    description: "External subtitles for the selected video.",
  },
  {
    id: "inference",
    title: "Local agents",
    emptyLabel: "Choose a local AI service",
    description: "",
  },
  {
    id: "enrichment",
    title: "Enrichment sources",
    emptyLabel: "Choose an enrichment source",
    description: "Additional context for matching titles.",
  },
  {
    id: "search",
    title: "Search sources",
    emptyLabel: "Choose a search source",
    description: "Additional ways to discover titles.",
  },
  {
    id: "sync",
    title: "Sync services",
    emptyLabel: "Choose a sync service",
    description: "Keep your data in step across devices.",
  },
];

const coreIntegration = (
  t: typeof translate,
  id: "tmdb" | "webshare",
  configured: boolean,
): IntegrationCatalogItem => ({
  id,
  name: id === "tmdb" ? "TMDB" : "Webshare",
  description:
    id === "tmdb"
      ? t("Movie and series details, artwork and ratings.")
      : t("Find and play media from your Webshare account."),
  category: id === "tmdb" ? "metadata" : "media",
  planned: false,
  selected: false,
  configured,
  setup: { documentationUrl: null, supportsDisconnect: true },
});

function connectionError(id: string, code: string): string {
  if (id === "tmdb") {
    const messages: Record<string, string> = {
      CREDENTIAL_REQUIRED: translate(
        "Paste your TMDB Read Access Token first.",
      ),
      CREDENTIAL_REJECTED: translate(
        "TMDB did not accept this token. Copy the Read Access Token and try again.",
      ),
      RATE_LIMITED: translate(
        "TMDB is receiving too many requests. Try again shortly.",
      ),
      TIMEOUT: translate(
        "TMDB did not respond in time. Your token was not saved.",
      ),
      INVALID_RESPONSE: translate("TMDB returned an unexpected response."),
      PROVIDER_UNAVAILABLE: translate("TMDB is unavailable right now."),
      SECURE_STORAGE_UNAVAILABLE: translate(
        "The token was verified but the home server could not store it securely.",
      ),
    };
    return (
      messages[code] ??
      translate("TMDB could not be connected. Your token was not saved.")
    );
  }
  if (id === "opensubtitles")
    return code === "CREDENTIAL_REJECTED"
      ? translate(
          "OpenSubtitles rejected the API key. Check your consumer key and try again.",
        )
      : code === "RATE_LIMITED"
        ? translate("OpenSubtitles request limit reached. Try again later.")
        : translate("Could not verify the OpenSubtitles API key.");
  const name = id === "hellspy" ? "Hellspy" : "Webshare";
  return code === "CREDENTIAL_REJECTED"
    ? translate(
        "{0} did not accept these credentials. Check them and try again.",
        name,
      )
    : code === "TIMEOUT"
      ? translate("{0} did not respond in time. Nothing was saved.", name)
      : code === "RATE_LIMITED"
        ? translate(
            "{0} is receiving too many requests. Try again shortly.",
            name,
          )
        : translate("{0} could not be connected. Nothing was saved.", name);
}

type LoginId =
  "tmdb" | "webshare" | "hellspy" | "webshare-subtitles" | "opensubtitles";
function isLoginId(id: string | null): id is LoginId {
  return (
    id === "tmdb" ||
    id === "webshare" ||
    id === "hellspy" ||
    id === "webshare-subtitles" ||
    id === "opensubtitles"
  );
}
interface IntegrationManagerProps {
  marketplace?: {
    categories: ReadonlySet<string>;
    browse: (category: SourceCategory) => void;
    addons: (
      category: SourceCategory,
      visible: ReadonlySet<string>,
    ) => ReactNode;
    actions: (id: string) => ReactNode;
  };
  api: StreamerApi;
  managedIds?: readonly string[];
  bundled?: readonly BundledService[];
  accounts?: ReadonlyMap<string, PluginOffer | InstalledPlugin>;
  setupRequest?: { id: string };
  context: "onboarding" | "settings";
  profileId?: string;
  category?: "services" | "agents" | "sync";
  showAgentSelector?: boolean;
  initialTmdbState?: ConnectionState;
  initialWebshareState?: ConnectionState;
  onConnectionChange?: (id: string, connected: boolean) => void;
  agentModel?: string;
  agentBaseUrl?: string;
  onAgentConfigured?: (agent: { model: string; baseUrl: string }) => void;
  onCheckAgent?: () => void;
  checkingAgent?: boolean;
  agentCheck?: string;
  discoveryRevision?: number;
  discoveredAgentIds?: string[] | null;
}

function TargetIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function AgentConnectionForm({
  baseUrl,
  model,
  onBaseUrlChange,
  onModelChange,
  onSubmit,
  busy,
  error,
  submitLabel,
}: {
  baseUrl: string;
  model: string;
  onBaseUrlChange: (value: string) => void;
  onModelChange: (value: string) => void;
  onSubmit: () => void;
  busy: boolean;
  error: string;
  submitLabel: string;
}) {
  const t = useTranslation();
  return (
    <form
      className="integration-agent-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <p>
        {t("Connect to an Ollama API on this device or your private network.")}
      </p>
      <label className="field">
        <span>{t("Local API address")}</span>
        <input
          type="text"
          value={baseUrl}
          onChange={(event) => onBaseUrlChange(event.target.value)}
          placeholder="http://192.168.1.10:11434"
          autoComplete="url"
          required
        />
      </label>
      <label className="field">
        <span>{t("Model name")}</span>
        <input
          type="text"
          value={model}
          onChange={(event) => onModelChange(event.target.value)}
          placeholder="qwen3.5:4b"
          spellCheck={false}
          required
        />
      </label>
      <p className="integration-block__hint">
        {t(
          "We’ll check what the model can do. To use it as your agent, choose Ollama above.",
        )}
      </p>
      {error && (
        <p className="integration-agent-form__error" role="alert">
          {agentStatus(t, error)}
        </p>
      )}
      <button
        className="button button--secondary"
        type="submit"
        disabled={busy}
      >
        <TargetIcon />
        {busy ? t("Verifying…") : submitLabel}
      </button>
    </form>
  );
}

function ActionIcon({
  kind,
}: {
  kind: "connect" | "settings" | "disconnect" | "remove";
}) {
  return kind === "connect" ? (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8Zm5 8v5" />
    </svg>
  ) : kind === "settings" ? (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="m19.4 15 .5 1.5-2 2-1.5-.5-1.4.8-.3 1.7h-2.8l-.3-1.7-1.4-.8-1.5.5-2-2 .5-1.5-.8-1.4-1.7-.3v-2.8l1.7-.3.8-1.4-.5-1.5 2-2 1.5.5 1.4-.8.3-1.7h2.8l.3 1.7 1.4.8 1.5-.5 2 2-.5 1.5.8 1.4 1.7.3v2.8l-1.7.3-.8 1.4Z" />
    </svg>
  ) : kind === "disconnect" ? (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 7v4M15 7v4M7 11h10v2a5 5 0 0 1-10 0v-2ZM12 18v3M4 4l16 16" />
    </svg>
  ) : (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 7h16M10 11v6M14 11v6M5 7l1 14h12l1-14M9 7V4h6v3" />
    </svg>
  );
}

/** The same source catalogue and connection controls serve setup and Settings. */
export function IntegrationManager({
  api,
  marketplace,
  managedIds,
  bundled,
  accounts,
  setupRequest,
  context,
  profileId = "default",
  category = "services",
  showAgentSelector = true,
  initialTmdbState,
  initialWebshareState,
  onConnectionChange,
  agentModel,
  agentBaseUrl,
  onAgentConfigured,
  onCheckAgent,
  checkingAgent = false,
  agentCheck,
  discoveryRevision = 0,
  discoveredAgentIds = null,
}: IntegrationManagerProps) {
  const t = useTranslation();
  const { showToast } = useToasts();
  const [integrations, setItems] = useState<IntegrationCatalogItem[]>(() =>
    api.getPlugins
      ? []
      : [
          coreIntegration(t, "tmdb", initialTmdbState === "connected"),
          coreIntegration(t, "webshare", initialWebshareState === "connected"),
        ],
  );
  const bundledById = new Map(bundled?.map((service) => [service.id, service]));
  const installedVersion = [
    ...(bundled ?? [])
      .filter((service) => service.installed)
      .map((service) => service.id),
    ...Array.from(accounts?.values() ?? [], (service) =>
      "enabled" in service
        ? [
            service.manifest.id,
            service.manifest.version,
            service.enabled,
            service.revoked,
          ].join("/")
        : service.manifest.id + "/legacy",
    ),
  ].join(",");
  const installedServices = context === "settings" && category === "services";
  const items = integrations.flatMap((item) => {
    if (installedServices && item.planned) return [];
    const service = accounts?.get(item.id);
    if (service && "enabled" in service) {
      if (item.disabled || !service.enabled || service.revoked)
        return item.configured ? [{ ...item, disabled: true }] : [];
      return [item];
    }
    if (
      item.managed ||
      managedIds?.includes(item.id) ||
      bundledById.get(item.id)?.installed === false
    )
      return [];
    return [item];
  });
  const [addedIds, setAddedIds] = useState<string[]>([]);
  const [connectionRevision, setConnectionRevision] = useState(0);
  const [sourceOrder, setSourceOrder] = useState<string[]>([]);
  const [sourceMode, setSourceMode] = useState<"auto" | "by-order">("auto");
  const [requireSeeking, setRequireSeeking] = useState(false);
  const [requireDirectPlay, setRequireDirectPlay] = useState(false);
  const [orderReady, setOrderReady] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [orderMessage, setOrderMessage] = useState("");
  const [orderError, setOrderError] = useState(false);
  const [draggedSource, setDraggedSource] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [picker, setPicker] = useState<SourceCategory | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const subtitleFoldersOpen = expandedId === "local-subtitles";
  const lookup = useSubtitleLookupPanels({
    api,
    enabled: category === "services",
    localOpen: subtitleFoldersOpen,
  });
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    id: string;
    text: string;
    error: boolean;
  } | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [accountOverview, setAccountOverview] =
    useState<AccountOverview | null>(null);
  const [profileSync, setProfileSync] = useState<{ paused: boolean } | null>(
    null,
  );
  const [profileSyncError, setProfileSyncError] = useState("");
  const [profileSyncBusy, setProfileSyncBusy] = useState(false);
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [memoryOnlyIds, setMemoryOnlyIds] = useState<string[]>([]);
  const [manualOpen, setManualOpen] = useState(false);
  const [agentFormBaseUrl, setAgentFormBaseUrl] = useState("");
  const [agentFormModel, setAgentFormModel] = useState("");
  const [agentFormError, setAgentFormError] = useState("");

  // Keep unrelated drafts intact while discarding state for removed services,
  // even when the subsequent integrations refresh fails or arrives late.
  const previousServices = useRef(new Set<string>());
  useEffect(() => {
    const installed = new Set([
      ...(bundled ?? [])
        .filter((service) => service.installed)
        .map((service) => service.id),
      ...(accounts?.keys() ?? []),
    ]);
    const removed = previousServices.current;
    previousServices.current = installed;
    for (const id of installed) removed.delete(id);
    if (!removed.size) return;
    setItems((items) => items.filter((item) => !removed.has(item.id)));
    setAddedIds((ids) => ids.filter((id) => !removed.has(id)));
    setMemoryOnlyIds((ids) => ids.filter((id) => !removed.has(id)));
    setConfirmId((id) => (id && removed.has(id) ? null : id));
    setMessage((message) =>
      message && removed.has(message.id) ? null : message,
    );
  }, [bundled, accounts]);

  useEffect(() => {
    let active = true;
    setOrderReady(false);
    setOrderMessage("");
    if (!api.getMediaSourcePreferences) {
      setOrderReady(true);
      return;
    }
    void api
      .getMediaSourcePreferences(profileId)
      .then((result) => {
        if (active) {
          setSourceOrder(result.providerOrder);
          setSourceMode(result.mode);
          setRequireSeeking(result.requireSeeking);
          setRequireDirectPlay(result.requireDirectPlay);
          setOrderReady(true);
        }
      })
      .catch(() => {
        if (active) {
          setOrderMessage(
            t(
              "We couldn’t load your service order. Reopen Administration → Services to try again.",
            ),
          );
          setOrderError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [t, api, profileId, installedVersion]);

  useEffect(() => {
    let active = true;
    let revision = 0;
    const refresh = (openPicker = false) => {
      const requestRevision = ++revision;
      void api
        .getIntegrations(profileId)
        .then((response) => {
          if (!active || requestRevision !== revision) return;
          setItems((current) => {
            if (api.getPlugins) return response.items;
            const byId = new Map(current.map((item) => [item.id, item]));
            for (const item of response.items) byId.set(item.id, item);
            return [...byId.values()];
          });
          setCatalogError("");
          if (openPicker && discoveryRevision > 0) setPicker("inference");
        })
        .catch((error: unknown) => {
          if (active && requestRevision === revision)
            setCatalogError(safeErrorMessage(error));
        });
    };
    refresh(true);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener("streamer:household-changed", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("streamer:household-changed", onFocus);
    };
  }, [
    api,
    discoveryRevision,
    profileId,
    installedVersion,
    connectionRevision,
    t,
  ]);

  useEffect(() => {
    if (category === "agents" || !api.getAccount) return;
    let active = true;
    const refresh = () => {
      void api.getAccount!()
        .then((result) => {
          if (active) setAccountOverview(result);
        })
        .catch(() => {
          if (active) setAccountOverview(null);
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("streamer:household-changed", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("streamer:household-changed", refresh);
    };
  }, [api, category, profileId]);

  useEffect(() => {
    if (
      context !== "settings" ||
      !accountOverview?.account.cloudLinked ||
      !api.getProfileSync
    ) {
      setProfileSync(null);
      return;
    }
    let active = true;
    const refresh = () => {
      void api.getProfileSync!(profileId)
        .then((result) => {
          if (active) {
            setProfileSync(result);
            setProfileSyncError("");
          }
        })
        .catch(() => {
          if (active) {
            setProfileSync(null);
            setProfileSyncError(
              t("Could not load profile synchronization settings."),
            );
          }
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [
    t,
    api,
    context,
    profileId,
    accountOverview?.account.id,
    accountOverview?.account.cloudLinked,
  ]);

  const toggleProfileSync = async () => {
    if (!profileSync || !api.setProfileSyncPaused || profileSyncBusy) return;
    setProfileSyncBusy(true);
    setProfileSyncError("");
    try {
      setProfileSync(
        await api.setProfileSyncPaused(profileId, !profileSync.paused),
      );
    } catch (error) {
      setProfileSyncError(safeErrorMessage(error));
    } finally {
      setProfileSyncBusy(false);
    }
  };

  const visible = (item: IntegrationCatalogItem) =>
    item.configured ||
    item.selected ||
    addedIds.includes(item.id) ||
    !!(
      marketplace &&
      (bundledById.get(item.id)?.installed || accounts?.has(item.id))
    );
  const visibleIds = new Set(items.filter(visible).map((item) => item.id));
  const orderedIds = resolveMediaSourceOrder(
    sourceOrder,
    items
      .filter(
        (item) => item.category === "media" && !item.planned && !item.disabled,
      )
      .map((item) => item.id),
  );
  const sourceRank = (id: string) => {
    const index = orderedIds.indexOf(id);
    return index < 0 ? orderedIds.length : index;
  };
  const saveSourcePreferences = async (
    nextOrder: string[],
    nextMode: "auto" | "by-order",
    nextSeeking = requireSeeking,
    nextDirectPlay = requireDirectPlay,
  ) => {
    if (savingOrder || !orderReady || !api.saveMediaSourcePreferences) return;
    const previousOrder = [...orderedIds];
    const previousMode = sourceMode;
    const previousSeeking = requireSeeking;
    const previousDirectPlay = requireDirectPlay;
    setSourceOrder(nextOrder);
    setSourceMode(nextMode);
    setRequireSeeking(nextSeeking);
    setRequireDirectPlay(nextDirectPlay);
    setSavingOrder(true);
    setOrderError(false);
    setOrderMessage(t("Saving source preference…"));
    try {
      const result = await api.saveMediaSourcePreferences(
        {
          mode: nextMode,
          providerOrder: nextOrder,
          requireSeeking: nextSeeking,
          requireDirectPlay: nextDirectPlay,
        },
        profileId,
      );
      setSourceOrder(result.providerOrder);
      setSourceMode(result.mode);
      setRequireSeeking(result.requireSeeking);
      setRequireDirectPlay(result.requireDirectPlay);
      setOrderMessage("");
      showToast(t("Source preference saved."), "success");
      onConnectionChange?.("source-priority", true);
    } catch {
      setSourceOrder(previousOrder);
      setSourceMode(previousMode);
      setRequireSeeking(previousSeeking);
      setRequireDirectPlay(previousDirectPlay);
      setOrderError(true);
      setOrderMessage(
        t(
          "We couldn’t save your source preferences. Your previous choices still apply.",
        ),
      );
    } finally {
      setSavingOrder(false);
    }
  };
  const moveSource = async (id: string, target: string) => {
    if (id === target) return;
    const next = orderedIds.filter((entry) => entry !== id);
    const targetIndex = orderedIds.indexOf(target);
    if (!orderedIds.includes(id) || targetIndex < 0) return;
    next.splice(targetIndex, 0, id);
    await saveSourcePreferences(next, sourceMode);
  };
  const pickerItems = items.filter(
    (item) =>
      !visibleIds.has(item.id) &&
      item.category === picker &&
      (picker !== "inference" ||
        discoveredAgentIds === null ||
        discoveredAgentIds.includes(item.id)),
  );

  const openSetup = useCallback((id: string | null) => {
    setExpandedId((current) => (current === id ? null : id));
    setConfirmId(null);
    setMessage(null);
    setToken("");
    setUsername("");
    setPassword("");
    setShowToken(false);
    setShowPassword(false);
  }, []);

  async function setLocalSubtitles(connected: boolean) {
    const result = await lookup.setConnected?.(connected);
    if (!result) return;
    setItems((current) =>
      current.map((entry) =>
        entry.id === "local-subtitles"
          ? {
              ...entry,
              configured: result.local,
              selected: true,
              status: result.local ? "connected" : "not_configured",
            }
          : entry,
      ),
    );
    onConnectionChange?.("local-subtitles", result.local);
    openSetup(null);
  }

  const handled = useRef<typeof setupRequest>();
  const setupUnavailable =
    expandedId &&
    !items.some((item) => item.id === expandedId && !item.disabled);
  const setupAvailable = items.some(
    (item) => item.id === setupRequest?.id && !item.disabled,
  );
  const setupVisible = setupRequest && visibleIds.has(setupRequest.id);
  useEffect(() => {
    if (setupUnavailable) openSetup(null);
  }, [setupUnavailable, openSetup]);

  useEffect(() => {
    if (!setupRequest || !setupAvailable || setupRequest === handled.current)
      return;
    const { id } = setupRequest;
    if (!setupVisible) {
      setAddedIds((current) =>
        current.includes(id) ? current : [...current, id],
      );
      return;
    }
    handled.current = setupRequest;
    setPicker(null);
    // Keep unfinished forms intact, but switch away from empty account forms.
    if (
      !expandedId ||
      (expandedId !== id &&
        isLoginId(expandedId) &&
        !token &&
        !username &&
        !password)
    )
      openSetup(id);
    document.getElementById("service-card-" + id)?.focus();
  }, [
    setupRequest,
    setupAvailable,
    setupVisible,
    expandedId,
    openSetup,
    token,
    username,
    password,
  ]);

  const openAgentSettings = () => {
    const opening = expandedId !== "ollama";
    setExpandedId(opening ? "ollama" : null);
    setPicker(null);
    setManualOpen(false);
    setAgentFormBaseUrl(agentBaseUrl ?? "");
    setAgentFormModel(agentModel ?? "");
    setAgentFormError("");
  };

  const configureAgent = async (forUpdate = false) => {
    if (forUpdate && (!agentFormBaseUrl.trim() || !agentFormModel.trim()))
      throw new UpdateSaveError(
        t("Enter the local agent’s address and model before updating."),
      );
    setWorkingId("ollama");
    setAgentFormError("");
    try {
      const result = await api.connectLocalAgent({
        baseUrl: agentFormBaseUrl,
        model: agentFormModel,
        profileId,
      });
      if (!result.ok) {
        setAgentFormError(
          result.message
            ? agentStatus(t, result.message)
            : t("The local agent could not be verified."),
        );
        if (forUpdate)
          throw new UpdateSaveError(
            t(
              "We couldn’t save the local agent connection. Check the address and model, then try again.",
            ),
          );
        return;
      }
      const model = result.model || agentFormModel.trim();
      const baseUrl = result.baseUrl || agentFormBaseUrl.trim();
      setItems((current) =>
        current.map((item) =>
          item.id === "ollama"
            ? { ...item, configured: true, status: "connected" }
            : item,
        ),
      );
      onAgentConfigured?.({ model, baseUrl });
      onConnectionChange?.("ollama", true);
      setExpandedId(null);
      setManualOpen(false);
      setPicker(null);
      showToast(t("Local agent verified and connected."), "success");
    } catch (reason) {
      setAgentFormError(safeErrorMessage(reason));
      if (forUpdate) throw reason;
    } finally {
      setWorkingId(null);
    }
  };

  const choose = async (item: IntegrationCatalogItem) => {
    setCatalogError("");
    if (item.planned) {
      setWorkingId(item.id);
      try {
        const updated = await api.setIntegrationSelected(
          item.id,
          true,
          profileId,
        );
        setItems((current) =>
          current.map((entry) =>
            entry.id === item.id
              ? { ...entry, ...updated, selected: true }
              : entry,
          ),
        );
        setPicker(null);
      } catch (error) {
        setCatalogError(safeErrorMessage(error));
      } finally {
        setWorkingId(null);
      }
      return;
    }
    setAddedIds((current) => [...new Set([...current, item.id])]);
    setPicker(null);
    openSetup(item.id);
  };

  const connect = async (id: LoginId, forUpdate = false) => {
    const cleanToken = token.trim().replace(/^Bearer\s+/i, "");
    const needsToken = id === "tmdb" || id === "opensubtitles";
    if (needsToken && !cleanToken) {
      setMessage({
        id,
        text:
          id === "opensubtitles"
            ? t("Paste your OpenSubtitles API key first.")
            : t("Paste your TMDB Read Access Token first."),
        error: true,
      });
      if (forUpdate)
        throw new UpdateSaveError(
          t("Enter the service key or close its setup before updating."),
        );
      return;
    }
    if (!needsToken && (!username.trim() || !password)) {
      setMessage({
        id,
        text:
          id === "hellspy"
            ? t("Enter your Hellspy email and password first.")
            : t("Enter your Webshare username and password first."),
        error: true,
      });
      if (forUpdate)
        throw new UpdateSaveError(
          t(
            "Enter the username and password for this service or close its setup before updating.",
          ),
        );
      return;
    }
    setWorkingId(id);
    setMessage(null);
    try {
      const result =
        id === "tmdb"
          ? await api.connectTmdb(cleanToken, profileId)
          : id === "opensubtitles"
            ? await api.connectOpenSubtitles(cleanToken, profileId)
            : id === "webshare-subtitles"
              ? await api.connectWebshareSubtitles(
                  username.trim(),
                  password,
                  profileId,
                )
              : id === "hellspy"
                ? await api.connectHellspy(username.trim(), password, profileId)
                : await api.connectWebshare(
                    username.trim(),
                    password,
                    profileId,
                  );
      setPassword("");
      setShowPassword(false);
      if (!result.ok) {
        setMessage({
          id,
          text: connectionError(id, result.messageCode),
          error: true,
        });
        if (forUpdate)
          throw new UpdateSaveError(
            t(
              "The service didn’t recognise those sign-in details. Check them and try again.",
            ),
          );
        return;
      }
      setToken("");
      setShowToken(false);
      setMemoryOnlyIds((current) =>
        result.persistence === "memory"
          ? [...new Set([...current, id])]
          : current.filter((entry) => entry !== id),
      );
      setItems((current) =>
        current.map((item) =>
          item.id === id
            ? { ...item, configured: true, status: "connected" }
            : item,
        ),
      );
      setExpandedId(null);
      showToast(
        result.persistence === "memory"
          ? t("Connection verified for this development session.")
          : !needsToken
            ? t(
                "Connected. The session token is stored in the encrypted local vault.",
              )
            : t(
                "Connection verified. Your token is stored securely by the home server.",
              ),
        "success",
      );
      onConnectionChange?.(id, true);
    } catch (error) {
      setPassword("");
      setShowPassword(false);
      setMessage({ id, text: safeErrorMessage(error), error: true });
      if (forUpdate) throw error;
    } finally {
      setWorkingId(null);
    }
  };

  const checkStorage = async (
    id: NetworkStorageId,
    settings?: NetworkStorageSettings,
  ) => {
    if (workingId) return;
    setWorkingId(id);
    setMessage(null);
    setConfirmId(null);
    try {
      const { configured, fileCount, checkedAt } = settings
        ? await api.connectNetworkStorage(id, settings, profileId)
        : await api.recheckNetworkStorage(id, profileId);
      setItems((current) =>
        current.map((item) =>
          item.id === id
            ? {
                ...item,
                configured,
                status: configured ? "connected" : "not_configured",
              }
            : item,
        ),
      );
      if (!configured)
        setAddedIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
      else if (settings)
        setExpandedId((current) => (current === id ? null : current));
      const checked = checkedAt
        ? " " +
          t("Checked") +
          " " +
          new Date(checkedAt).toLocaleString(t.locale) +
          "."
        : "";
      setMessage({
        id,
        text: configured
          ? t(
              "Found {0} {1}.{2}",
              fileCount,
              t.unit(fileCount, "file"),
              checked,
            )
          : t("Enter the connection settings to reconnect this storage."),
        error: !configured,
      });
      onConnectionChange?.(id, configured);
    } catch (error) {
      setMessage({ id, text: safeErrorMessage(error), error: true });
    } finally {
      setWorkingId(null);
    }
  };

  useUpdatePending(Boolean(workingId) || savingOrder || profileSyncBusy);
  useUpdateSave(
    (expandedId === "ollama" &&
      (agentFormBaseUrl !== (agentBaseUrl ?? "") ||
        agentFormModel !== (agentModel ?? ""))) ||
      (isLoginId(expandedId) && Boolean(token || username || password)),
    async () => {
      if (workingId)
        throw new UpdateSaveError(
          t(
            "We’re still saving a service connection. Give it a moment, then try again.",
          ),
        );
      if (expandedId === "ollama") await configureAgent(true);
      else if (isLoginId(expandedId)) await connect(expandedId, true);
    },
  );

  const remove = async (item: IntegrationCatalogItem) => {
    setWorkingId(item.id);
    setMessage(null);
    try {
      if (item.planned) {
        await api.setIntegrationSelected(item.id, false, profileId);
      } else if (item.configured) {
        await api.disconnectIntegration(item.id, profileId);
        onConnectionChange?.(item.id, false);
        // A legacy account may disappear after its last profile disconnects,
        // even when an offline catalog has no corresponding offer.
        if (
          managedIds &&
          isMediaAccountId(item.id) &&
          !item.managed &&
          !bundledById.has(item.id) &&
          !accounts?.has(item.id)
        )
          setConnectionRevision((value) => value + 1);
      }
      setItems((current) =>
        current.map((entry) =>
          entry.id === item.id
            ? {
                ...entry,
                configured: false,
                selected: false,
                status: "not_configured",
              }
            : entry,
        ),
      );
      setAddedIds((current) => current.filter((id) => id !== item.id));
      setMemoryOnlyIds((current) => current.filter((id) => id !== item.id));
      setExpandedId(null);
      setConfirmId(null);
    } catch (error) {
      setMessage({ id: item.id, text: safeErrorMessage(error), error: true });
    } finally {
      setWorkingId(null);
    }
  };

  return (
    <div className={"integration-manager integration-manager--" + context}>
      {category === "agents" && showAgentSelector && (
        <AgentBackendSettings
          api={api}
          profileId={profileId}
          onChanged={(available) => onConnectionChange?.("agent", available)}
        />
      )}
      {groups
        .filter((group) =>
          category === "agents"
            ? group.id === "inference"
            : category === "sync"
              ? group.id === "sync"
              : group.id !== "inference",
        )
        .map((group) => {
          const groupItems = items
            .filter((item) => item.category === group.id && visible(item))
            .sort((a, b) =>
              group.id === "media" ? sourceRank(a.id) - sourceRank(b.id) : 0,
            );
          const canAdd = items.some(
            (item) => item.category === group.id && !visibleIds.has(item.id),
          );
          const showPicker = !marketplace && (!installedServices || canAdd);
          const addons = marketplace?.addons(group.id, visibleIds);
          // Source ordering and playback preferences remain available even
          // when no stream source is currently connected.
          const keepEmptyGroup = installedServices
            ? group.id === "media"
            : ["metadata", "media", "subtitle"].includes(group.id);
          if (
            !groupItems.length &&
            !keepEmptyGroup &&
            !canAdd &&
            !addons &&
            !marketplace?.categories.has(group.id)
          ) {
            return null;
          }
          return (
            <section
              className="integration-group"
              key={group.id}
              aria-label={t(group.title)}
            >
              {category !== "agents" && (
                <div className="integration-group__heading">
                  <h3>{t(group.title)}</h3>
                  <p>
                    {group.id === "media" && context === "settings"
                      ? t(
                          "Drag services into the order you want to see them. Downloads appear with local files. Choose how StreamerAI recommends what to play.",
                        )
                      : t(group.description)}
                  </p>
                  {group.id === "media" && context === "settings" && (
                    <fieldset
                      className="source-ranking-mode"
                      disabled={!orderReady || savingOrder}
                    >
                      <legend>
                        {t("Recommended source")}
                        <InfoTip label={t("About recommended source")}>
                          <strong>{t("Auto")}</strong>{" "}
                          {t(
                            "compares all services using your preferred audio language, how closely the title matches, the file rating and your screen resolution.",
                          )}{" "}
                          <strong>{t("By Order")}</strong>{" "}
                          {t(
                            "looks at your preferred services first, then compares matches. Both options keep the list in the order you set below.",
                          )}
                        </InfoTip>
                      </legend>
                      <label>
                        <input
                          type="radio"
                          name="source-ranking-mode"
                          value="auto"
                          checked={sourceMode === "auto"}
                          onChange={() =>
                            void saveSourcePreferences(orderedIds, "auto")
                          }
                        />
                        {t("Auto")}
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="source-ranking-mode"
                          value="by-order"
                          checked={sourceMode === "by-order"}
                          onChange={() =>
                            void saveSourcePreferences(orderedIds, "by-order")
                          }
                        />
                        {t("By Order")}
                      </label>
                    </fieldset>
                  )}
                  {group.id === "media" && context === "settings" && (
                    <fieldset
                      className="source-capability-filters"
                      disabled={!orderReady || savingOrder}
                    >
                      <legend>{t("Required playback features")}</legend>
                      <label>
                        <input
                          type="checkbox"
                          aria-label={t("Only videos I can skip through")}
                          checked={requireSeeking}
                          onChange={(event) =>
                            void saveSourcePreferences(
                              orderedIds,
                              sourceMode,
                              event.target.checked,
                            )
                          }
                        />
                        <span>
                          {t("Only videos I can skip through")}{" "}
                          <InfoTip label={t("About skipping through videos")}>
                            {t(
                              "Show a source only if we know you can jump to another point in the video. This hides untested sources too.",
                            )}
                          </InfoTip>
                        </span>
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          aria-label={t("Only videos that play directly")}
                          checked={requireDirectPlay}
                          onChange={(event) =>
                            void saveSourcePreferences(
                              orderedIds,
                              sourceMode,
                              requireSeeking,
                              event.target.checked,
                            )
                          }
                        />
                        <span>
                          {t("Only videos that play directly")}{" "}
                          <InfoTip label={t("About direct play")}>
                            {t(
                              "Show a source only if we know it supports playback without converting the video. This hides untested sources too.",
                            )}
                          </InfoTip>
                        </span>
                      </label>
                    </fieldset>
                  )}
                  {group.id === "media" && orderMessage && (
                    <p
                      className={
                        orderError
                          ? "source-priority-message is-error"
                          : "source-priority-message"
                      }
                      role={orderError ? "alert" : "status"}
                    >
                      {orderMessage}
                    </p>
                  )}
                  {group.id === "media" && context === "settings" && (
                    <SourceFeedbackSettings api={api} profileId={profileId} />
                  )}
                </div>
              )}
              <div className="integration-group__cards">
                {groupItems.length === 0 && showPicker && (
                  <button
                    className="integration-empty"
                    type="button"
                    onClick={() => setPicker(group.id)}
                  >
                    <span aria-hidden="true">
                      <Icon name="plus" size={23} />
                    </span>
                    <strong>{t(group.emptyLabel)}</strong>
                    <small>{t("View available services")}</small>
                  </button>
                )}
                {groupItems.map((item, itemIndex) => {
                  const networkId =
                    !item.planned && isNetworkStorageId(item.id)
                      ? item.id
                      : undefined;
                  const supported =
                    isLoginId(item.id) ||
                    !!networkId ||
                    item.id === "local-files" ||
                    (item.id === "local-subtitles" && !!api.getSubtitleLookup);
                  const localSubtitles = item.id === "local-subtitles";
                  const busy =
                    workingId === item.id || (localSubtitles && !!lookup.busy);
                  return (
                    <article
                      className={`integration-block${item.id === "cloudflare-sync" ? " integration-block--cloud-sync" : ""}${dropTarget === item.id ? " integration-block--drop-target" : ""}${draggedSource === item.id ? " integration-block--dragging" : ""}`}
                      key={item.id}
                      aria-label={marketplace ? item.name : undefined}
                      data-source-id={item.id}
                      id={managedIds ? "service-card-" + item.id : undefined}
                      tabIndex={managedIds ? -1 : undefined}
                      onDragOver={(event) => {
                        if (
                          draggedSource &&
                          item.category === "media" &&
                          !item.disabled &&
                          !item.planned
                        ) {
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "move";
                          setDropTarget(item.id);
                        }
                      }}
                      onDrop={(event) => {
                        if (!draggedSource) return;
                        event.preventDefault();
                        const source = draggedSource;
                        setDraggedSource(null);
                        setDropTarget(null);
                        void moveSource(source, item.id);
                      }}
                    >
                      <div className="integration-block__top">
                        <div className="integration-block__identity">
                          {group.id === "media" &&
                            !item.disabled &&
                            !item.planned &&
                            context === "settings" && (
                              <div className="source-priority-controls">
                                <button
                                  type="button"
                                  className="source-priority-grip"
                                  aria-label={t(
                                    "Drag {0} to reorder",
                                    item.name,
                                  )}
                                  title={t(
                                    "Drag to reorder, or use the arrow keys",
                                  )}
                                  disabled={!orderReady || savingOrder}
                                  draggable={orderReady && !savingOrder}
                                  onDragStart={(event) => {
                                    setDraggedSource(item.id);
                                    event.dataTransfer.effectAllowed = "move";
                                    event.dataTransfer.setData(
                                      "text/plain",
                                      item.id,
                                    );
                                  }}
                                  onDragEnd={() => {
                                    setDraggedSource(null);
                                    setDropTarget(null);
                                  }}
                                  onKeyDown={(event) => {
                                    if (
                                      event.key !== "ArrowUp" &&
                                      event.key !== "ArrowDown"
                                    )
                                      return;
                                    event.preventDefault();
                                    const target =
                                      groupItems[
                                        itemIndex +
                                          (event.key === "ArrowUp" ? -1 : 1)
                                      ];
                                    if (
                                      target &&
                                      !target.planned &&
                                      !target.disabled
                                    )
                                      void moveSource(item.id, target.id);
                                  }}
                                >
                                  <svg
                                    viewBox="0 0 16 24"
                                    aria-hidden="true"
                                    fill="currentColor"
                                  >
                                    {[6, 12, 18].flatMap((y) =>
                                      [5, 11].map((x) => (
                                        <circle
                                          key={`${x}:${y}`}
                                          cx={x}
                                          cy={y}
                                          r="1.5"
                                        />
                                      )),
                                    )}
                                  </svg>
                                </button>
                                <span
                                  className="source-priority-number"
                                  aria-label={t("Priority {0}", itemIndex + 1)}
                                >
                                  {itemIndex + 1}
                                </span>
                                <div className="source-priority-arrows">
                                  <button
                                    type="button"
                                    aria-label={t("Move {0} up", item.name)}
                                    disabled={
                                      !orderReady ||
                                      savingOrder ||
                                      itemIndex === 0
                                    }
                                    onClick={() =>
                                      void moveSource(
                                        item.id,
                                        groupItems[itemIndex - 1]!.id,
                                      )
                                    }
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={t("Move {0} down", item.name)}
                                    disabled={
                                      !orderReady ||
                                      savingOrder ||
                                      !groupItems[itemIndex + 1] ||
                                      groupItems[itemIndex + 1]!.disabled ||
                                      groupItems[itemIndex + 1]!.planned
                                    }
                                    onClick={() =>
                                      void moveSource(
                                        item.id,
                                        groupItems[itemIndex + 1]!.id,
                                      )
                                    }
                                  >
                                    ↓
                                  </button>
                                </div>
                              </div>
                            )}
                          <SourceIcon providerId={item.id} />
                          <div>
                            <h4>
                              {item.id === "ollama"
                                ? agentModel || t("Loading model…")
                                : item.name}
                            </h4>
                            <span
                              className={
                                "integration-block__status " +
                                (item.configured &&
                                !item.disabled &&
                                !(
                                  item.id === "cloudflare-sync" &&
                                  profileSync?.paused
                                ) &&
                                item.status !== "unavailable"
                                  ? "is-connected"
                                  : item.planned
                                    ? "is-planned"
                                    : "")
                              }
                            >
                              {item.disabled
                                ? t("Inactive · Connection saved")
                                : item.id === "cloudflare-sync" &&
                                    profileSync?.paused
                                  ? t("Paused for this profile")
                                  : item.id === "cloudflare-sync" &&
                                      item.status === "unavailable"
                                    ? t("Sync issue")
                                    : item.id === "cloudflare-sync" &&
                                        item.selected &&
                                        !item.configured
                                      ? t("Paused")
                                      : item.configured
                                        ? item.id === "cloudflare-sync"
                                          ? t("Active")
                                          : t("Connected")
                                        : item.planned
                                          ? t("Planned")
                                          : item.id === "local-subtitles"
                                            ? t("Off")
                                            : t("Ready to connect")}
                            </span>
                            <ServicePublisher
                              service={
                                accounts?.get(item.id) ??
                                bundledById.get(item.id)
                              }
                            />
                          </div>
                        </div>
                        <div className="integration-block__actions">
                          {item.id === "cloudflare-sync" &&
                            context === "settings" &&
                            accountOverview?.account.cloudLinked &&
                            api.setProfileSyncPaused && (
                              <button
                                type="button"
                                className={`integration-block__sync-toggle${profileSyncBusy ? " is-busy" : ""}`}
                                title={
                                  profileSync?.paused
                                    ? t("Resume sync")
                                    : t("Pause sync")
                                }
                                aria-label={
                                  profileSync?.paused
                                    ? t("Resume sync")
                                    : t("Pause sync")
                                }
                                aria-pressed={profileSync?.paused ?? false}
                                aria-busy={profileSyncBusy}
                                disabled={profileSyncBusy || !profileSync}
                                onClick={() => void toggleProfileSync()}
                              >
                                <svg
                                  className="sync-icon sync-icon--pause"
                                  aria-hidden="true"
                                  viewBox="0 0 24 24"
                                  fill="currentColor"
                                >
                                  <rect
                                    x="6"
                                    y="5"
                                    width="4"
                                    height="14"
                                    rx="1"
                                  />
                                  <rect
                                    x="14"
                                    y="5"
                                    width="4"
                                    height="14"
                                    rx="1"
                                  />
                                </svg>
                                <svg
                                  className="sync-icon sync-icon--resume"
                                  aria-hidden="true"
                                  viewBox="0 0 24 24"
                                  fill="currentColor"
                                >
                                  <path d="M7 4.8c0-.7.76-1.13 1.36-.77l11.1 6.68a1.5 1.5 0 0 1 0 2.58l-11.1 6.68A.9.9 0 0 1 7 19.2V4.8Z" />
                                </svg>
                              </button>
                            )}
                          {item.id === "ollama" && (
                            <button
                              type="button"
                              className="integration-block__settings"
                              aria-label={t("Agent settings")}
                              aria-expanded={expandedId === "ollama"}
                              onClick={openAgentSettings}
                              disabled={busy}
                            >
                              <ActionIcon kind="settings" />
                            </button>
                          )}
                          {item.id === "ollama" && onCheckAgent && (
                            <button
                              type="button"
                              onClick={onCheckAgent}
                              disabled={checkingAgent}
                            >
                              <TargetIcon />
                              {checkingAgent
                                ? t("Checking…")
                                : t("Check agent")}
                            </button>
                          )}
                          {!item.planned && !item.disabled && supported && (
                            <button
                              type="button"
                              onClick={() =>
                                localSubtitles && !item.configured
                                  ? void setLocalSubtitles(true)
                                  : openSetup(item.id)
                              }
                              aria-expanded={
                                localSubtitles && !item.configured
                                  ? undefined
                                  : expandedId === item.id
                              }
                              disabled={busy}
                            >
                              <ActionIcon
                                kind={item.configured ? "settings" : "connect"}
                              />
                              {marketplace && accounts?.has(item.id)
                                ? t("Connection settings")
                                : item.configured
                                  ? t("Settings")
                                  : t("Connect")}
                            </button>
                          )}
                          {networkId && item.configured && !item.disabled && (
                            <button
                              type="button"
                              disabled={workingId !== null}
                              onClick={() => void checkStorage(networkId)}
                            >
                              <TargetIcon />
                              {busy ? t("Checking…") : t("Recheck")}
                            </button>
                          )}
                          {(!localSubtitles || item.configured) &&
                            (!marketplace ||
                              item.configured ||
                              (!accounts?.has(item.id) &&
                                !bundledById.has(item.id))) &&
                            (item.id !== "cloudflare-sync" || !item.selected) &&
                            (!item.configured || supported) && (
                              <button
                                type="button"
                                className="integration-block__remove"
                                onClick={() =>
                                  item.configured
                                    ? setConfirmId(item.id)
                                    : void remove(item)
                                }
                                disabled={busy}
                              >
                                <ActionIcon
                                  kind={
                                    item.configured ? "disconnect" : "remove"
                                  }
                                />
                                {item.configured
                                  ? t("Disconnect")
                                  : t("Remove")}
                              </button>
                            )}
                        </div>
                      </div>
                      <p>{item.description}</p>
                      {localSubtitles &&
                        !installedServices &&
                        !subtitleFoldersOpen &&
                        lookup.error && <p role="alert">{lookup.error}</p>}
                      {item.id === "ollama" && agentCheck && (
                        <p className="integration-block__hint" role="status">
                          {agentStatus(t, agentCheck)}
                        </p>
                      )}
                      {item.planned && (
                        <p className="integration-block__hint">
                          {t(
                            "Saved for later. This service can’t connect yet.",
                          )}
                        </p>
                      )}
                      {item.id === "cloudflare-sync" && (
                        <>
                          <p className="integration-block__hint">
                            {accountOverview?.sync?.error ===
                            "CLOUD_ACCOUNT_MERGE_CONFLICT"
                              ? t(
                                  "The merged account is already connected to another local account on this installation. Sign out, sign in to the surviving account and sync to access its profiles.",
                                )
                              : item.status === "unavailable"
                                ? t(
                                    "Sync needs attention. Your changes are safe on this home server.",
                                  )
                                : item.selected && !item.configured
                                  ? t(
                                      "Sync is paused. You can turn it back on in Account settings.",
                                    )
                                  : item.configured
                                    ? t(
                                        "Profiles, library and watch progress synchronize with your StreamerAI account.",
                                      )
                                    : t(
                                        "Sign in to a StreamerAI account to enable cloud synchronization.",
                                      )}
                          </p>
                          {accountOverview?.sync?.lastSyncedAt && (
                            <p className="integration-block__hint">
                              {t("Last synchronized")}{" "}
                              {new Date(
                                accountOverview.sync.lastSyncedAt,
                              ).toLocaleString(t.locale)}
                            </p>
                          )}
                          {accountOverview?.manageUrl && (
                            <a
                              href={accountOverview.manageUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {t("Manage account")}{" "}
                              <Icon name="arrow" size={15} />
                            </a>
                          )}
                          {profileSync?.paused && (
                            <p className="integration-block__hint">
                              {t(
                                "While sync is paused, your changes stay on this server. When you resume, we’ll sync changes in both directions. Other profiles keep syncing.",
                              )}
                            </p>
                          )}
                          {profileSyncError && (
                            <p className="integration-block__hint" role="alert">
                              {profileSyncError}
                            </p>
                          )}
                        </>
                      )}
                      {!item.planned &&
                        !supported &&
                        item.id !== "ollama" &&
                        item.id !== "cloudflare-sync" && (
                          <p className="integration-block__hint">
                            {item.configured
                              ? t(
                                  "Open this service’s setup to manage its connection.",
                                )
                              : t(
                                  "This service needs a separate setup before you can manage it here.",
                                )}
                          </p>
                        )}
                      {item.setup.documentationUrl && (
                        <a
                          href={item.setup.documentationUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t("Provider information")}{" "}
                          <Icon name="arrow" size={15} />
                        </a>
                      )}
                      {confirmId === item.id && (
                        <div className="integration-block__confirm">
                          <p>
                            {networkId || localSubtitles
                              ? t(
                                  "Disconnect {0} for all profiles on this account?",
                                  item.name,
                                )
                              : t(
                                  "Disconnect {0}? It will stop supplying new results.",
                                  item.name,
                                )}
                          </p>
                          <button
                            type="button"
                            onClick={() => setConfirmId(null)}
                            disabled={busy}
                          >
                            {t("Cancel")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              localSubtitles
                                ? void setLocalSubtitles(false)
                                : void remove(item)
                            }
                            disabled={busy}
                          >
                            {busy ? t("Disconnecting…") : t("Disconnect now")}
                          </button>
                        </div>
                      )}
                      {expandedId === item.id &&
                        item.id === "local-subtitles" && (
                          <div className="integration-block__form">
                            {lookup.local}
                          </div>
                        )}
                      {expandedId === item.id && item.id === "local-files" && (
                        <div className="integration-block__form">
                          <LocalFolderSettings
                            api={api}
                            onConfigured={(configured) => {
                              // Keep the picker available after the last folder is removed.
                              if (!configured)
                                setAddedIds((ids) => [
                                  ...new Set([...ids, item.id]),
                                ]);
                              setItems((current) =>
                                current.map((entry) =>
                                  entry.id === item.id
                                    ? {
                                        ...entry,
                                        configured,
                                        status: configured
                                          ? "connected"
                                          : "not_configured",
                                      }
                                    : entry,
                                ),
                              );
                              onConnectionChange?.(item.id, configured);
                            }}
                          />
                        </div>
                      )}
                      {expandedId === "ollama" && item.id === "ollama" && (
                        <div className="integration-block__form">
                          <AgentConnectionForm
                            baseUrl={agentFormBaseUrl}
                            model={agentFormModel}
                            onBaseUrlChange={setAgentFormBaseUrl}
                            onModelChange={setAgentFormModel}
                            onSubmit={() => void configureAgent()}
                            busy={busy}
                            error={agentFormError}
                            submitLabel={t("Verify and save")}
                          />
                        </div>
                      )}
                      {expandedId === item.id &&
                        networkId &&
                        !item.disabled && (
                          <NetworkStorageForm
                            key={profileId}
                            id={networkId}
                            name={item.name}
                            configured={item.configured}
                            busy={workingId !== null}
                            onConnect={(settings) =>
                              void checkStorage(networkId, settings)
                            }
                          />
                        )}
                      {expandedId === item.id &&
                        !item.disabled &&
                        isLoginId(item.id) && (
                          <div className="integration-block__form">
                            {item.id === "tmdb" ||
                            item.id === "opensubtitles" ? (
                              <>
                                <label className="field token-field">
                                  <span>
                                    {item.id === "opensubtitles"
                                      ? t("OpenSubtitles API key")
                                      : t("TMDB Read Access Token")}
                                  </span>
                                  <span className="input-with-action">
                                    <input
                                      type={showToken ? "text" : "password"}
                                      autoComplete="off"
                                      spellCheck={false}
                                      value={token}
                                      onChange={(event) =>
                                        setToken(event.target.value)
                                      }
                                      placeholder={t("Paste token")}
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setShowToken((value) => !value)
                                      }
                                    >
                                      {showToken ? t("Hide") : t("Show")}
                                    </button>
                                  </span>
                                </label>
                                <p className="integration-block__hint">
                                  {item.id === "opensubtitles" ? (
                                    <>
                                      {t("Use an")}{" "}
                                      <a
                                        href="https://www.opensubtitles.com/en/consumers"
                                        target="_blank"
                                        rel="noreferrer"
                                      >
                                        {t("OpenSubtitles.com consumer key")}
                                      </a>
                                      {t(
                                        ". Search shares the title, year or episode and language. Downloads count against your quota.",
                                      )}{" "}
                                    </>
                                  ) : (
                                    t(
                                      "Get the API Read Access Token from your TMDB account settings.",
                                    )
                                  )}
                                </p>
                                <button
                                  className="button button--secondary"
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void connect(
                                      item.id === "opensubtitles"
                                        ? "opensubtitles"
                                        : "tmdb",
                                    )
                                  }
                                >
                                  <ActionIcon kind="connect" />
                                  {busy
                                    ? t("Verifying…")
                                    : t("Verify and connect")}
                                </button>
                              </>
                            ) : (
                              <>
                                <p className="integration-block__hint">
                                  {t(
                                    "We only use your password to request a session token.",
                                  )}
                                </p>
                                <label className="field">
                                  <span>
                                    {item.id === "hellspy"
                                      ? t("Email")
                                      : t("Username or email")}
                                  </span>
                                  <input
                                    type={
                                      item.id === "hellspy" ? "email" : "text"
                                    }
                                    autoComplete="username"
                                    value={username}
                                    onChange={(event) =>
                                      setUsername(event.target.value)
                                    }
                                  />
                                </label>
                                <label className="field">
                                  <span>{t("Password")}</span>
                                  <span className="input-with-action">
                                    <input
                                      type={showPassword ? "text" : "password"}
                                      autoComplete="current-password"
                                      value={password}
                                      onChange={(event) =>
                                        setPassword(event.target.value)
                                      }
                                    />
                                    <button
                                      type="button"
                                      aria-label={
                                        showPassword
                                          ? t("Hide {0} password", item.name)
                                          : t("Show {0} password", item.name)
                                      }
                                      onClick={() =>
                                        setShowPassword((value) => !value)
                                      }
                                    >
                                      {showPassword ? t("Hide") : t("Show")}
                                    </button>
                                  </span>
                                </label>
                                <button
                                  className="button button--secondary"
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void connect(
                                      item.id === "hellspy"
                                        ? "hellspy"
                                        : item.id === "webshare-subtitles"
                                          ? "webshare-subtitles"
                                          : "webshare",
                                    )
                                  }
                                >
                                  <ActionIcon kind="connect" />
                                  {busy
                                    ? t("Connecting…")
                                    : t("Connect {0}", item.name)}
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      {message?.id === item.id && (
                        <p
                          className={
                            "integration-block__message " +
                            (message.error ? "is-error" : "is-success")
                          }
                          role={message.error ? "alert" : "status"}
                        >
                          {message.text}
                        </p>
                      )}
                      {memoryOnlyIds.includes(item.id) && (
                        <p className="integration-block__hint" role="status">
                          {t(
                            "Development mode: this credential is held in memory only.",
                          )}
                        </p>
                      )}
                      {marketplace?.actions(item.id)}
                    </article>
                  );
                })}
              </div>
              {addons}
              {group.id === "subtitle" && installedServices && lookup.shared}
              {marketplace && (
                <button
                  type="button"
                  className="integration-add-more"
                  onClick={() => marketplace.browse(group.id)}
                >
                  <span aria-hidden="true">+ </span>
                  {t("Add More")}
                </button>
              )}
              {!marketplace &&
                (!installedServices || (canAdd && groupItems.length > 0)) && (
                  <button
                    className="integration-add-more"
                    type="button"
                    aria-expanded={picker === group.id}
                    aria-controls={"integration-picker-" + group.id}
                    onClick={() =>
                      setPicker((current) =>
                        current === group.id ? null : group.id,
                      )
                    }
                  >
                    <Icon name="plus" size={16} /> {t("Add more")}
                  </button>
                )}
              {picker === group.id && showPicker && (
                <section
                  className="integration-picker"
                  id={"integration-picker-" + group.id}
                  aria-label={
                    t(group.title) + (" " + t("available integrations"))
                  }
                >
                  <div className="integration-picker__heading">
                    <h3>
                      {t("Available")} {t(group.title).toLowerCase()}
                    </h3>
                    <button type="button" onClick={() => setPicker(null)}>
                      {t("Close")}
                    </button>
                  </div>
                  {pickerItems.length === 0 ? (
                    <p
                      className={
                        category === "agents"
                          ? "integration-picker__empty"
                          : undefined
                      }
                    >
                      {category === "agents"
                        ? t("Sorry, no more agents found.")
                        : t(
                            "You’ve already added every service in this group.",
                          )}
                    </p>
                  ) : (
                    <div className="integration-picker__options">
                      {pickerItems.map((item) => (
                        <button
                          type="button"
                          key={item.id}
                          onClick={() => void choose(item)}
                          disabled={workingId !== null}
                        >
                          <SourceIcon providerId={item.id} />
                          <span>
                            <strong>{item.name}</strong>
                            <small>
                              {item.planned ? t("Planned ·") + " " : ""}
                              <ServicePublisher
                                service={
                                  accounts?.get(item.id) ??
                                  bundledById.get(item.id)
                                }
                              />
                              {item.description}
                            </small>
                          </span>
                          <span aria-hidden="true">
                            <Icon name="plus" />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  {category === "agents" && (
                    <>
                      <button
                        className="integration-picker__manual-link"
                        type="button"
                        aria-expanded={manualOpen}
                        onClick={() => {
                          setManualOpen((current) => !current);
                          setExpandedId(null);
                          setAgentFormBaseUrl("");
                          setAgentFormModel("");
                          setAgentFormError("");
                        }}
                      >
                        {t("You can try to add your local agent manually")}
                      </button>
                      {manualOpen && (
                        <AgentConnectionForm
                          baseUrl={agentFormBaseUrl}
                          model={agentFormModel}
                          onBaseUrlChange={setAgentFormBaseUrl}
                          onModelChange={setAgentFormModel}
                          onSubmit={() => void configureAgent()}
                          busy={workingId === "ollama"}
                          error={agentFormError}
                          submitLabel={t("Verify and add agent")}
                        />
                      )}
                    </>
                  )}
                </section>
              )}
            </section>
          );
        })}
      {catalogError && (
        <p className="integration-manager__error" role="alert">
          {catalogError}
        </p>
      )}
    </div>
  );
}
