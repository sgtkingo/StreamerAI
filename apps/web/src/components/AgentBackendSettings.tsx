import { agentStatus } from "./agent-status";
import { DesktopCli } from "./DesktopCli";
import { useTranslation } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { UpdateSaveError, useUpdateSave, useUpdatePending } from "./updateSave";
import { useUpdateDraft } from "./updateDraft";
import { createPortal } from "react-dom";
import type {
  AgentBackend,
  AgentModelCatalog,
  AgentModelOption,
  AgentReasoningEffort,
  AgentSelection,
  LocalAgentCapability,
  StreamerApi,
} from "../api/client";
import { safeErrorMessage } from "../api/client";
import { InfoTip } from "./InfoTip";
import {
  canStartMcpConnector,
  installableMcpHosts,
  McpHostSetup,
  useMcpHosts,
} from "./McpHostSetup";
import { useToasts } from "./ToastProvider";
import { Icon } from "./Icon";
import { ServerAiSetup } from "./ServerAiSetup";
import { BuiltinSetup } from "./BuiltinSetup";
import { ComputeBackend, type ComputeChoice } from "./ComputeBackend";
import {
  ModelKeepAliveSettings,
  useModelKeepAlive,
} from "./ModelKeepAliveSettings";
import {
  LocalDiscovery,
  AutoButton,
  SetupProgress,
  localProviderNames,
} from "./LocalAgentSetup";
import {
  AGENT_FAMILIES,
  agentFamily,
  ollamaModelDownload,
} from "@streamer-ai/contracts";
import { DownloadConfirmation } from "./DownloadConfirmation";
import { useLocalSetup } from "./useLocalSetup";
import { HarnessSettingsPanel } from "./HarnessSettingsPanel";

type LocalProvider = "ollama" | "custom" | "builtin";
type RemoteProvider = Exclude<
  AgentBackend,
  LocalAgentCapability["provider"] | "builtin"
>;
type Side = "local" | "external";
type Transport = "api" | "mcp" | "cli";
type GuideLocalState =
  | "idle"
  | "scanning"
  | "ready"
  | "missing-runtime"
  | "missing-model"
  | "needs-attention"
  | "downloading"
  | "error";
const localProviders: LocalProvider[] = ["ollama", "custom"];
const remoteProviders: { id: RemoteProvider; name: string }[] = [
  { id: "openai", name: "OpenAI / ChatGPT" },
  { id: "anthropic", name: "Anthropic / Claude" },
  { id: "gemini", name: "Gemini" },
  { id: "grok", name: "Grok" },
  { id: "kimi", name: "Kimi" },
  { id: "deepseek", name: "DeepSeek" },
];
const effortLabels: Record<AgentReasoningEffort, string> = {
  none: "No reasoning",
  low: "Light",
  medium: "Balanced",
  high: "High reasoning",
};
function resolveModel(catalog: AgentModelCatalog | null, model: string) {
  const id = model || catalog?.recommendedModel;
  return catalog?.models.find((item) => item.id === id);
}
function selectionEffort(selection: AgentSelection) {
  const effective = selection.effectiveReasoningEffort;
  return effective && effective !== "minimal"
    ? effective
    : selection.reasoningEffort;
}

function ContextSettings({
  value,
  onChange,
  maximum,
  effective,
}: {
  value: string;
  onChange: (value: string) => void;
  maximum?: number;
  effective?: number;
}) {
  const t = useTranslation();
  return (
    <label
      className="field"
      title={t(
        "How much the model can read and write in one go, measured in tokens. Leave this blank to let StreamerAI choose.",
      )}
    >
      <span>{t("Context window (tokens)")}</span>
      <input
        aria-label={t("Context window (tokens)")}
        type="number"
        min={2048}
        max={Math.min(maximum ?? 131072, 131072)}
        step={1}
        placeholder={t("Automatic")}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <small>
        {t("Choose 2048–")}
        {Math.min(maximum ?? 131072, 131072)}{" "}
        {t("tokens, or leave this blank for Automatic")}
        {effective ? " " + t("({0} tokens currently)", effective) : ""}.
        {maximum
          ? " " + t("This model supports up to {0} tokens.", maximum)
          : " " + t("We couldn’t check this model’s limit.")}{" "}
        {t(
          "A larger window lets the agent read more of your conversation but uses more memory. Instructions, reasoning and the answer count towards the same limit.",
        )}
      </small>
    </label>
  );
}
function localMode(_provider: LocalProvider): AgentSelection["mode"] {
  return "api";
}
function isLocal(selection: AgentSelection) {
  return (
    selection.mode === "api" &&
    (selection.provider === "builtin" ||
      localProviders.includes(selection.provider as LocalProvider))
  );
}
function isEnabled(selection: AgentSelection) {
  return (
    selection.mode === "mcp" ||
    (selection.mode !== "disabled" && selection.available)
  );
}
function Mark({ active }: { active: boolean }) {
  return active ? (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <path
        d="m4 10 4 4 8-8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="10" cy="10" r="2" fill="currentColor" />
    </svg>
  );
}

function GuideTarget({ active }: { active: boolean }) {
  return (
    <span
      className={`agent-backend__guide-target ${active ? "is-scanning" : ""}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 48 48" fill="none">
        <circle
          cx="24"
          cy="24"
          r="20"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <circle
          cx="24"
          cy="24"
          r="12"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <circle cx="24" cy="24" r="4" fill="currentColor" />
        <path
          d="M24 1v9M24 38v9M1 24h9M38 24h9"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

function ModelSettings({
  label,
  model,
  catalog,
  loading,
  error,
  onChange,
  onRefresh,
}: {
  label: string;
  model: string;
  catalog: AgentModelCatalog | null;
  loading: boolean;
  error: string;
  onChange: (model: string) => void;
  onRefresh: () => void;
}) {
  const t = useTranslation();
  const models = catalog?.models ?? [];
  const selected = resolveModel(catalog, model);
  return (
    <div className="agent-backend__model-settings">
      <label
        className="field"
        title={t(
          "Choose a model or leave this on Automatic to use the provider’s recommendation.",
        )}
      >
        <span>
          {label} {t("model")}
        </span>
        <select
          value={model}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">{t("Automatic")}</option>
          {model && !selected && <option value={model}>{model}</option>}
          {models.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <p className="integration-block__hint" role="status">
        {loading
          ? t("Checking available models…")
          : model
            ? selected
              ? t("Selected model: {0}", selected.label)
              : t("Selected model: {0} (availability unverified)", model)
            : catalog?.recommendedModel
              ? t(
                  "Automatic model: {0}{1}",
                  catalog.recommendedModel,
                  catalog.status === "available"
                    ? ""
                    : " " + t("(availability unverified)"),
                )
              : catalog?.message
                ? agentStatus(t, catalog.message)
                : t("We haven’t checked for models yet.")}
      </p>
      {selected && (
        <p className="integration-block__hint">
          {t("Supported thinking:")}{" "}
          {selected.reasoningEfforts.map((level) => t(level)).join(", ")}.
        </p>
      )}
      {error && <p role="alert">{agentStatus(t, error)}</p>}
      <button
        className="button button--ghost"
        type="button"
        title={t("See which models this provider offers.")}
        disabled={loading}
        onClick={onRefresh}
      >
        {t("Refresh models")}
      </button>
    </div>
  );
}

export function AgentBackendSettings({
  api,
  profileId,
  onChanged,
  onSelectionChange,
  admin = false,
  guideAtTop = false,
}: {
  api: StreamerApi;
  profileId: string;
  onChanged?: (available: boolean) => void;
  onSelectionChange?: (selection: AgentSelection | null) => void;
  admin?: boolean;
  guideAtTop?: boolean;
}) {
  const t = useTranslation();
  const [current, setCurrent] = useState<AgentSelection | null>(null);
  useEffect(() => {
    onSelectionChange?.(current);
  }, [current, onSelectionChange]);
  const [loaded, setLoaded] = useState(false);
  const [side, setSide] = useState<Side>("local");
  const [localProvider, setLocalProvider] = useState<LocalProvider>(
    api.getBuiltinInference ? "builtin" : "ollama",
  );
  const [remoteProvider, setRemoteProvider] =
    useState<RemoteProvider>("openai");
  const [transport, setTransport] = useState<Transport>("api");
  const [effort, setEffort] = useState<AgentReasoningEffort>("low");
  const [contextTokens, setContextTokens] = useState("");
  const [localModel, setLocalModel] = useState("");
  const [manualReady, setManualReady] = useState(false);
  const [compute, setCompute] = useState<ComputeChoice | null>(null);
  const [externalModel, setExternalModel] = useState("");
  const [localSettingsOpen, setLocalSettingsOpen] = useState(false);
  const [externalSettingsOpen, setExternalSettingsOpen] = useState(false);
  const [catalog, setCatalog] = useState<AgentModelCatalog | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelError, setModelError] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [keyConfigured, setKeyConfigured] = useState<boolean | null>(null);
  const [apiKeyInvalid, setApiKeyInvalid] = useState(false);
  const apiKeyFieldRef = useRef<HTMLLabelElement | null>(null);
  const apiKeyInputRef = useRef<HTMLInputElement | null>(null);
  const [capabilities, setCapabilities] = useState<
    LocalAgentCapability[] | null
  >(null);
  const [discoveredModels, setDiscoveredModels] = useState<Record<
    LocalProvider,
    AgentModelOption[]
  > | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [manageOllama, setManageOllama] = useState(false);
  const [ollamaUrl, setOllamaUrl] = useState("");
  const [ollamaModel, setOllamaModel] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [customModel, setCustomModel] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmGuideDownload, setConfirmGuideDownload] = useState(false);
  const [guideStep, setGuideStep] = useState(0);
  const [guideSide, setGuideSide] = useState<Side>("local");
  const [guideTransport, setGuideTransport] = useState<Transport>("api");
  const [guidePriority, setGuidePriority] = useState<
    "speed" | "balanced" | "quality"
  >("speed");
  const [guideLocalState, setGuideLocalState] =
    useState<GuideLocalState>("idle");
  const [guideLocalMessage, setGuideLocalMessage] = useState("");
  const [guideReadyProvider, setGuideReadyProvider] =
    useState<LocalProvider | null>(null);
  const [guideModelName, setGuideModelName] = useState("");
  const [guideLocalModels, setGuideLocalModels] = useState<AgentModelOption[]>(
    [],
  );
  const [guideRuntimeAvailable, setGuideRuntimeAvailable] = useState(false);
  const [guideCanDownload, setGuideCanDownload] = useState(false);
  const [guideModelCandidate, setGuideModelCandidate] = useState("");
  const [guideCustomOpen, setGuideCustomOpen] = useState(false);
  const [guideConfigurationOpen, setGuideConfigurationOpen] = useState(false);
  const [guideConfigurationDirty, setGuideConfigurationDirty] = useState(false);
  const [guideCustomBusy, setGuideCustomBusy] = useState(false);
  const [guideApiProvider, setGuideApiProvider] =
    useState<RemoteProvider>("openai");
  const [guideApiKey, setGuideApiKey] = useState("");
  const [guideSavedKey, setGuideSavedKey] = useState<boolean | null>(null);
  const [guideKeyInvalid, setGuideKeyInvalid] = useState(false);
  const [guideKeyError, setGuideKeyError] = useState("");
  const guideDialogRef = useRef<HTMLDivElement | null>(null);
  const guideApiKeyRef = useRef<HTMLInputElement | null>(null);
  const guideApiKeyFieldRef = useRef<HTMLLabelElement | null>(null);
  const guideScanRunRef = useRef(0);
  const [saving, setBusy] = useState(false);
  const [cliProvider, setCliProvider] = useState<"codex" | "claude">("codex");
  const [cliStatus, setCliStatus] = useState<LocalAgentCapability[]>([]);
  const cliPicked = useRef(false);
  const [localRevision, setLocalRevision] = useState(0);
  const [selectionEdited, setSelectionEdited] = useState(false);
  const [connectionEdited, setConnectionEdited] = useState(false);
  const [turnOffComplete, setTurnOffComplete] = useState(false);
  const [error, setError] = useState("");
  const { showToast } = useToasts();
  const timer = useModelKeepAlive(api, admin);
  const timerProvider =
    side === "local" && localProvider !== "custom" ? localProvider : null;
  const timerDirty = !!timerProvider && timer.dirty;
  const saveTimerAfterSetup = useRef(false);
  const [showDiscovery, setShowDiscovery] = useState(false);
  const adoptLocal = (next: AgentSelection) => {
    setCompute(null);
    setCurrent(next);
    setSide("local");
    setLocalProvider(next.provider as LocalProvider);
    setLocalModel(next.model ?? next.effectiveModel ?? "");
    setLocalRevision((n) => n + 1);
    setManualReady(next.provider === "builtin");
    setContextTokens(next.contextTokens?.toString() ?? "");
    setEffort(selectionEffort(next) ?? "none");
    setSelectionEdited(false);
    setConnectionEdited(false);
    setLocalSettingsOpen(false);
    setManageOllama(false);
    setExternalSettingsOpen(false);
    setError("");
    setGuideOpen(false);
    onChanged?.(true);
    showToast(t("Local agent verified and activated."), "success");
    if (saveTimerAfterSetup.current && next.provider !== "custom")
      void timer.save();
    saveTimerAfterSetup.current = false;
  };
  const setup = useLocalSetup(api, profileId, adoptLocal);
  const busy = saving || setup.pending || timer.busy;
  const builtinModel = setup.status?.models.find((m) => m.id === localModel);
  // Hardware probes fluctuate with VRAM use. Keep the verified device until
  // the user explicitly selects a different one or runs Auto again.
  const verifiedBackend =
    localProvider === "builtin" &&
    current?.provider === "builtin" &&
    (current.model ?? current.effectiveModel) === localModel
      ? builtinModel?.backend
      : null;
  const computeChoice = compute ?? verifiedBackend ?? "auto";
  const requestedBackend = compute && compute !== "auto" ? compute : undefined;
  const automatic =
    current?.automatic === true &&
    current.available &&
    current.provider === localProvider &&
    current.model === localModel &&
    (localProvider !== "builtin" || (compute === null && !!verifiedBackend));
  const showAutomatic = automatic && !localSettingsOpen;
  const computePicker = setup.status?.hardware &&
    setup.status.backends.length > 0 && (
      <ComputeBackend
        status={setup.status}
        model={localModel}
        value={guideOpen ? (compute ?? "auto") : computeChoice}
        disabled={busy}
        locked={showAutomatic && !guideOpen}
        onChange={(choice) => {
          chooseSide("local");
          setCompute(choice);
          setManualReady(false);
        }}
      />
    );
  useEffect(() => {
    if (
      !setup.status ||
      localProvider !== "builtin" ||
      localSettingsOpen ||
      setup.pending
    )
      return;
    if (!localModel) setLocalModel(setup.status.recommendedModel);
  }, [
    setup.status,
    setup.pending,
    localModel,
    localProvider,
    localSettingsOpen,
  ]);
  const builtinReady =
    localSettingsOpen || !api.startAutoAgent
      ? manualReady
      : !!builtinModel?.backend &&
        builtinModel.backend ===
          (computeChoice === "auto"
            ? builtinModel.recommendedBackend
            : computeChoice);
  const family = agentFamily(localModel);
  const recommendation = agentFamily(setup.status?.recommendedModel ?? "");
  const cli = side === "external" && transport === "cli";
  const provider: AgentBackend =
    side === "local" ? localProvider : cli ? cliProvider : remoteProvider;
  const mcp = side === "external" && transport === "mcp";
  const activeLocal = !!current && isLocal(current) && current.available;
  const draftLocalActive =
    activeLocal &&
    current.provider === localProvider &&
    (current.model ?? current.effectiveModel ?? "") === localModel &&
    (localProvider !== "builtin" || builtinReady);
  const activeExternal =
    !!current &&
    !isLocal(current) &&
    current.mode !== "disabled" &&
    (current.mode === "mcp" || current.available);
  const draftExternalActive =
    activeExternal &&
    (current.mode === "mcp"
      ? transport === "mcp"
      : current.mode === "local"
        ? transport === "cli" && current.provider === cliProvider
        : transport === "api" && current.provider === remoteProvider);
  const model = side === "local" ? localModel : externalModel;
  const activeCatalog = catalog?.provider === provider ? catalog : null;
  const models = activeCatalog?.models ?? [];
  const localModels = catalog?.provider === localProvider ? catalog.models : [];
  const extraLocalModels =
    localProvider === "custom"
      ? localModels
      : localProvider === "ollama"
        ? localModels.filter(
            (m) => !AGENT_FAMILIES.some((f) => f.ollama === m.id),
          )
        : [];
  const chosenModel = resolveModel(activeCatalog, model);
  const allowedLevels =
    provider === "custom" || provider === "builtin"
      ? (["none"] as AgentReasoningEffort[])
      : chosenModel
        ? chosenModel.reasoningEfforts
        : [];
  const selectedEffort =
    mcp || allowedLevels.includes(effort)
      ? effort
      : (allowedLevels[0] ?? effort);
  const guideAllowedLevels: AgentReasoningEffort[] =
    guideReadyProvider === "custom"
      ? ["none"]
      : (discoveredModels?.ollama.find((item) => item.id === guideModelName)
          ?.reasoningEfforts ?? []);
  const guideSelectedEffort = guideAllowedLevels.includes(effort)
    ? effort
    : (guideAllowedLevels[0] ?? "none");

  useEffect(() => {
    let mounted = true;
    setLoaded(false);
    setCurrent(null);
    void api
      .getAgentSelection(profileId)
      .then((status) => {
        if (!mounted) return;
        setCurrent(status);
        setContextTokens(status.contextTokens?.toString() ?? "");
        setLoaded(true);
        const fresh =
          !!api.getBuiltinInference &&
          status.provider === "ollama" &&
          status.mode === "api" &&
          status.code === "SETUP_REQUIRED" &&
          !status.model;
        if (isLocal(status)) {
          setSide("local");
          setLocalProvider(
            fresh ? "builtin" : (status.provider as LocalProvider),
          );
        } else if (status.mode === "mcp") {
          setSide("external");
          setTransport("mcp");
        } else if (status.mode === "local") {
          setSide("external");
          setTransport("cli");
          setCliProvider(status.provider === "claude" ? "claude" : "codex");
        } else if (status.mode === "api") {
          setSide("external");
          setTransport("api");
          setRemoteProvider(status.provider as RemoteProvider);
        }
        setEffort(selectionEffort(status) ?? "low");
        setLocalModel(
          isLocal(status) && !fresh
            ? (status.model ??
                (status.provider === "builtin"
                  ? status.effectiveModel
                  : null) ??
                "")
            : "",
        );
        setExternalModel(
          !isLocal(status) && (status.mode === "api" || status.mode === "local")
            ? (status.model ?? "")
            : "",
        );
      })
      .catch((cause: unknown) => {
        if (mounted) {
          setError(safeErrorMessage(cause));
          setLoaded(true);
        }
      });
    return () => {
      mounted = false;
    };
  }, [api, profileId]);

  useEffect(() => {
    if (!loaded || mcp) return;
    let mounted = true;
    setCatalog((previous) =>
      previous?.provider === provider ? previous : null,
    );
    setModelError("");
    setLoadingModels(true);
    void api
      .getAgentModels(provider, profileId, effort)
      .then((result) => {
        if (mounted) setCatalog(result);
      })
      .catch((cause: unknown) => {
        if (mounted) setModelError(safeErrorMessage(cause));
      })
      .finally(() => {
        if (mounted) setLoadingModels(false);
      });
    return () => {
      mounted = false;
    };
  }, [api, effort, loaded, mcp, profileId, provider, localRevision]);

  useEffect(() => {
    if (!loaded || !cli) return;
    let live = true;
    void api
      .getLocalAgentCapabilities(profileId)
      .then(({ providers }) => {
        if (!live) return;
        const available = providers.filter(
          (p) => p.provider === "codex" || p.provider === "claude",
        );
        setCliStatus(available);
        if (
          !cliPicked.current &&
          current?.mode !== "local" &&
          available.some((p) => p.provider === "claude" && p.ready) &&
          !available.some((p) => p.provider === "codex" && p.ready)
        ) {
          setCliProvider("claude");
          setExternalModel("");
        }
      })
      .catch(() => {
        if (live) setCliStatus([]);
      });
    return () => {
      live = false;
    };
  }, [api, cli, loaded, current?.mode, profileId, localRevision]);
  useEffect(() => {
    if (!loaded || side !== "external" || transport !== "api") return;
    let mounted = true;
    setKeyConfigured(null);
    void api
      .getAgentApiKeyStatus(remoteProvider, profileId)
      .then((result) => {
        if (mounted) setKeyConfigured(result.configured);
      })
      .catch((cause: unknown) => {
        if (mounted) setError(safeErrorMessage(cause));
      });
    return () => {
      mounted = false;
    };
  }, [api, loaded, transport, profileId, remoteProvider, side]);

  useEffect(() => {
    if (!loaded) return;
    let mounted = true;
    void api
      .getOllamaConfig(profileId)
      .then(({ model: configured, baseUrl }) => {
        if (mounted) {
          setOllamaModel(configured);
          setOllamaUrl(baseUrl ?? "");
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [api, loaded, profileId, localRevision]);

  useEffect(() => {
    if (!loaded) return;
    let mounted = true;
    void api
      .getCustomLocalAgent(profileId)
      .then((config) => {
        if (!mounted) return;
        setCustomUrl(config.baseUrl);
        setCustomModel(config.model);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [api, loaded, profileId]);

  useEffect(() => {
    if (
      !guideOpen ||
      guideStep !== 1 ||
      guideSide !== "external" ||
      guideTransport !== "api"
    )
      return;
    let mounted = true;
    setGuideSavedKey(null);
    setGuideKeyError("");
    void api
      .getAgentApiKeyStatus(guideApiProvider, profileId)
      .then((result) => {
        if (mounted) setGuideSavedKey(result.configured);
      })
      .catch(() => {
        if (mounted) {
          setGuideSavedKey(false);
          setGuideKeyError(
            t("We couldn’t check your saved key. Enter a new one to continue."),
          );
        }
      });
    return () => {
      mounted = false;
    };
  }, [
    t,
    api,
    guideApiProvider,
    guideOpen,
    guideSide,
    guideStep,
    guideTransport,
    profileId,
  ]);

  useEffect(() => {
    if (!guideOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    guideDialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setGuideOpen(false);
        return;
      }
      if (event.key !== "Tab" || !guideDialogRef.current) return;
      const focusable = Array.from(
        guideDialogRef.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]",
        ),
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [guideOpen]);

  useEffect(() => {
    if (!guideOpen) guideScanRunRef.current += 1;
  }, [guideOpen]);

  const mcpHosts = useMcpHosts(api, profileId, loaded && transport === "mcp");
  /**
   * One-click MCP: find agents on the server computer and install StreamerAI.
   * A service-account server starts the user-side connector instead.
   */
  const connectDetectedMcpHosts = async (): Promise<string[] | "connector"> => {
    const overview = mcpHosts.overview ?? (await mcpHosts.scan());
    if (canStartMcpConnector(overview)) {
      if (overview!.hosts.some((host) => host.state === "installed")) return [];
      return (await mcpHosts.startConnector()) ? "connector" : [];
    }
    const targets = installableMcpHosts(overview);
    if (!targets.length) return [];
    const result = await mcpHosts.install(targets.map((host) => host.id));
    return (result?.hosts ?? [])
      .filter(
        (host) =>
          host.state === "installed" &&
          targets.some((target) => target.id === host.id),
      )
      .map((host) => host.name);
  };
  const announceMcpHosts = (names: string[] | "connector") => {
    if (names === "connector")
      showToast(
        t(
          "When your browser asks, open StreamerAI Agent Connector so it can find the agents in your account.",
        ),
        "info",
      );
    else if (names.length)
      showToast(
        t(
          "StreamerAI MCP installed in {0}. Restart {1} to load the tools.",
          names.join(", "),
          names.length > 1 ? t("them") : t("it"),
        ),
        "success",
      );
  };

  const discover = async () => {
    setDiscovering(true);
    setError("");
    try {
      const result = await api.getLocalAgentCapabilities(profileId);
      const [ollamaCatalog, customCatalog, builtinCatalog] = await Promise.all([
        api.getAgentModels("ollama", profileId, effort, true),
        api.getAgentModels("custom", profileId, "none"),
        api.getBuiltinInference
          ? api.getAgentModels("builtin", profileId, "none")
          : null,
      ]);
      const local = result.providers.filter((item) =>
        localProviders.includes(item.provider as LocalProvider),
      );
      setCapabilities(local);
      const foundModels = {
        builtin:
          builtinCatalog?.status === "available" ? builtinCatalog.models : [],
        ollama:
          ollamaCatalog.status === "available" ? ollamaCatalog.models : [],
        custom:
          customCatalog.status === "available" ? customCatalog.models : [],
      };
      setDiscoveredModels(foundModels);
      if (side === "local")
        setCatalog(
          localProvider === "custom"
            ? customCatalog
            : localProvider === "builtin"
              ? builtinCatalog
              : ollamaCatalog,
        );
      return { providers: local, models: foundModels, failed: false };
    } catch (cause) {
      setError(safeErrorMessage(cause));
      return {
        providers: [],
        models: { builtin: [], ollama: [], custom: [] },
        failed: true,
      };
    } finally {
      setDiscovering(false);
    }
  };
  const refreshModels = async (target: Side) => {
    setLoadingModels(true);
    setModelError("");
    try {
      const targetProvider =
        target === "local" ? localProvider : cli ? cliProvider : remoteProvider;
      setCatalog(
        await api.getAgentModels(targetProvider, profileId, effort, true),
      );
    } catch (cause) {
      setModelError(safeErrorMessage(cause));
    } finally {
      setLoadingModels(false);
    }
  };

  const requestApiKey = () => {
    setApiKeyInvalid(true);
    const field = apiKeyFieldRef.current;
    if (field) {
      field.classList.remove("is-shaking");
      void field.offsetWidth;
      field.classList.add("is-shaking");
    }
    apiKeyInputRef.current?.focus();
  };

  const apply = async (
    choice: {
      side: Side;
      local: LocalProvider;
      remote: RemoteProvider;
      transport: Transport;
      effort: AgentReasoningEffort;
      model?: string;
      normalizeEffort?: boolean;
      saveTimer?: boolean;
    },
    key = apiKey,
    onMissingKey = requestApiKey,
  ) => {
    if (
      (choice.side === "local" || choice.transport !== "mcp") &&
      contextTokens !== "" &&
      (!Number.isInteger(Number(contextTokens)) ||
        Number(contextTokens) < 2048 ||
        Number(contextTokens) > 131072)
    ) {
      setError(t("Enter a whole number between 2048 and 131072 tokens."));
      return false;
    }
    setBusy(true);
    setError("");
    try {
      if (
        choice.side === "external" &&
        choice.transport === "api" &&
        !key.trim()
      ) {
        const configured = (
          await api.getAgentApiKeyStatus(choice.remote, profileId)
        ).configured;
        setKeyConfigured(configured);
        if (!configured) {
          onMissingKey();
          return false;
        }
      }
      if (
        choice.side === "external" &&
        choice.transport === "api" &&
        key.trim()
      ) {
        await api.saveAgentApiKey({
          profileId,
          provider: choice.remote,
          apiKey: key.trim(),
        });
        setKeyConfigured(true);
      }
      const mode: AgentSelection["mode"] =
        choice.side === "local"
          ? localMode(choice.local)
          : choice.transport === "mcp"
            ? "mcp"
            : choice.transport === "cli"
              ? "local"
              : "api";
      const selectedProvider: AgentBackend =
        mode === "mcp"
          ? "ollama"
          : mode === "local"
            ? cliProvider
            : choice.side === "local"
              ? choice.local
              : choice.remote;
      let chosenEffort: AgentReasoningEffort =
        selectedProvider === "builtin" ? "none" : choice.effort;
      if (selectedProvider === "builtin" && (!builtinReady || !choice.model)) {
        setError(
          t("Prepare and test the GGUF model before you start using it."),
        );
        return false;
      }
      const ollama = selectedProvider === "ollama" && mode === "api";
      const catalog =
        ollama || choice.normalizeEffort
          ? await api.getAgentModels(selectedProvider, profileId, chosenEffort)
          : null;
      const modelOption = resolveModel(catalog, choice.model ?? "");
      if (
        choice.normalizeEffort &&
        modelOption &&
        !modelOption.reasoningEfforts.includes(chosenEffort)
      )
        chosenEffort = modelOption.reasoningEfforts[0] ?? "none";
      const connectOllamaForSelection = async () => {
        const config = await api.getOllamaConfig(profileId);
        const connectionModel =
          choice.model || catalog?.recommendedModel || config.model;
        const connected = await api.connectLocalAgent({
          profileId,
          baseUrl: config.baseUrl,
          model: connectionModel,
        });
        if (!connected.ok) setError(connected.message);
        return connected.ok;
      };
      if (
        ollama &&
        catalog?.ollamaConnected === false &&
        !(await connectOllamaForSelection())
      )
        return false;
      let result = await api.setAgentSelection({
        profileId,
        mode,
        provider: selectedProvider,
        ...(showAutomatic &&
        choice.side === "local" &&
        choice.local === localProvider &&
        choice.model === localModel
          ? { automatic: true }
          : {}),
        reasoningEffort: chosenEffort,
        ...(mode !== "mcp" && contextTokens !== ""
          ? { contextTokens: Number(contextTokens) }
          : {}),
        ...(choice.model && mode !== "mcp" ? { model: choice.model } : {}),
      });
      if (result.code === "CREDENTIAL_REQUIRED") {
        setKeyConfigured(false);
        onMissingKey();
        return false;
      }
      if (
        ollama &&
        catalog?.ollamaConnected === undefined &&
        result.code === "SETUP_REQUIRED"
      ) {
        setCurrent(result);
        onChanged?.(isEnabled(result));
        if (!(await connectOllamaForSelection())) return false;
        result = await api.getAgentSelection(profileId);
      }
      setCurrent(result);
      setContextTokens(result.contextTokens?.toString() ?? "");
      setTurnOffComplete(false);
      setSide(choice.side);
      setLocalProvider(choice.local);
      setRemoteProvider(choice.remote);
      setTransport(choice.transport);
      setEffort(selectionEffort(result) ?? chosenEffort);
      if (choice.side === "local") setLocalModel(choice.model ?? "");
      else if (choice.transport !== "mcp") setExternalModel(choice.model ?? "");
      setApiKey("");
      setSelectionEdited(false);
      onChanged?.(isEnabled(result));
      if (!result.available && result.mode !== "mcp") {
        setError(result.message);
        return false;
      }
      if (choice.saveTimer && !(await timer.save())) return false;
      showToast(t("Agent preference saved."), "success");
      return true;
    } catch (cause) {
      const message = safeErrorMessage(cause);
      if (
        /configure\s+an?\s+.+?\s+api key for this profile\.?/i.test(message)
      ) {
        setKeyConfigured(false);
        onMissingKey();
      } else {
        setError(message);
      }
      return false;
    } finally {
      setBusy(false);
    }
  };
  const needsSetup =
    side === "local" &&
    api.startAutoAgent &&
    localProvider !== "custom" &&
    family &&
    !showAutomatic &&
    ((localProvider === "builtin" && !!setup.status && !builtinReady) ||
      (localProvider === "ollama" &&
        !loadingModels &&
        !models.some((m) => m.id === localModel)));
  const saveDraft = (explicit = false) => {
    if (
      timerDirty &&
      draftLocalActive &&
      !selectionEdited &&
      !connectionEdited &&
      !apiKey
    ) {
      return timer.save().then((ok) => {
        if (ok) showToast(t("Agent preference saved."), "success");
        return ok;
      });
    }
    if (needsSetup) {
      if (!explicit) return false;
      saveTimerAfterSetup.current = timerDirty;
      void setup.start({
        provider: localProvider,
        model: family[localProvider],
        ...(localProvider === "builtin" && requestedBackend
          ? { backend: requestedBackend }
          : {}),
      });
      return false;
    }
    return apply({
      saveTimer: timerDirty,
      side,
      local: localProvider,
      remote: remoteProvider,
      transport,
      effort: selectedEffort,
      ...(model ? { model } : {}),
    });
  };
  const chooseSide = (value: Side) => {
    if (value === side) return;
    setSelectionEdited(true);
    setSide(value);
    if (value === "local") setExternalSettingsOpen(false);
    else setLocalSettingsOpen(false);
    setError("");
  };
  const removeKey = async () => {
    setBusy(true);
    setError("");
    try {
      await api.deleteAgentApiKey({ profileId, provider: remoteProvider });
      setKeyConfigured(false);
      const selection = await api.getAgentSelection(profileId);
      setCurrent(selection);
      onChanged?.(isEnabled(selection));
    } catch (cause) {
      setError(safeErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  const disableAgent = async () => {
    setBusy(true);
    setError("");
    setTurnOffComplete(false);
    try {
      const status = await api.setAgentSelection({
        profileId,
        mode: "disabled",
        provider: "ollama",
        reasoningEffort: "low",
      });
      setCurrent(status);
      setTurnOffComplete(true);
      setSelectionEdited(false);
      onChanged?.(false);
      showToast(t("Agent turned off."), "success");
    } catch (cause) {
      setError(safeErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  const connectOllama = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await api.connectLocalAgent({
        profileId,
        model: ollamaModel.trim(),
        baseUrl: ollamaUrl.trim(),
      });
      if (!result.ok) {
        setError(result.message);
        return false;
      }
      setLocalModel(ollamaModel.trim());
      await discover();
      const selection = await api.getAgentSelection(profileId);
      setCurrent(selection);
      onChanged?.(isEnabled(selection));
      showToast(t("Ollama connected."), "success");
      setConnectionEdited(false);
      setLocalSettingsOpen(false);
      return true;
    } catch (cause) {
      setError(safeErrorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const connectCustom = async () => {
    setBusy(true);
    setError("");
    try {
      const config = await api.saveCustomLocalAgent({
        profileId,
        baseUrl: customUrl.trim(),
        model: customModel.trim(),
      });
      setCustomUrl(config.baseUrl);
      setCustomModel(config.model);
      setLocalModel(config.model);
      await discover();
      showToast(t("Custom local agent settings saved."), "success");
      setConnectionEdited(false);
      return true;
    } catch (cause) {
      setError(safeErrorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const autoLocal = async () => {
    chooseSide("local");
    setError("");
    if (api.startAutoAgent) {
      saveTimerAfterSetup.current = false;
      setShowDiscovery(false);
      setLocalSettingsOpen(false);
      await setup.start(
        requestedBackend && (localProvider === "builtin" || guideOpen)
          ? { backend: requestedBackend }
          : undefined,
      );
      return;
    }
    const found = (await discover()).providers;
    const candidates = localProviders
      .map((id) => found.find((item) => item.provider === id))
      .filter((item) => item !== undefined);
    const best =
      candidates.find((item) => item.ready) ??
      candidates.find((item) => item.provider === "ollama" && item.detected);
    if (!best) {
      setError(
        t(
          "No local provider is ready. Set up Ollama or Custom in Settings, then choose Discover.",
        ),
      );
      return;
    }
    setLocalProvider(best.provider as LocalProvider);
    await apply({
      side: "local",
      local: best.provider as LocalProvider,
      remote: remoteProvider,
      transport: "api",
      effort:
        side === "local" &&
        best.provider === localProvider &&
        allowedLevels.includes(selectedEffort)
          ? selectedEffort
          : "none",
      ...(best.provider === "custom" && customModel
        ? { model: customModel }
        : {}),
    });
  };
  const activateLocal = async () => {
    chooseSide("local");
    await apply({
      side: "local",
      local: localProvider,
      remote: remoteProvider,
      transport: "api",
      effort: localProvider === "custom" ? "none" : effort,
      normalizeEffort: true,
      ...(localModel ? { model: localModel } : {}),
    });
  };
  const openGuide = () => {
    setGuideStep(0);
    setShowDiscovery(false);
    setGuideSide(side);
    setGuideTransport(transport === "cli" ? "api" : transport);
    setGuideApiProvider(remoteProvider);
    setGuideApiKey("");
    setGuideKeyInvalid(false);
    setGuideKeyError("");
    setGuideLocalState("idle");
    setGuideLocalMessage("");
    setGuideReadyProvider(null);
    setGuideRuntimeAvailable(false);
    setGuideCanDownload(false);
    setGuideModelCandidate("");
    setGuideCustomOpen(false);
    setGuideConfigurationOpen(false);
    setGuideConfigurationDirty(false);
    setError("");
    setGuideOpen(true);
  };
  const scanGuideLocal = async (
    preferredModel?: string,
    preferredProvider?: LocalProvider,
  ) => {
    const run = ++guideScanRunRef.current;
    setGuideLocalState("scanning");
    setGuideLocalMessage(
      t("Looking for Ollama, custom connections and installed models…"),
    );
    setGuideReadyProvider(null);
    try {
      const [found, runtime, ollamaConfig] = await Promise.all([
        discover(),
        api.discoverLocalAgents(profileId).catch(() => null),
        api.getOllamaConfig(profileId).catch(() => null),
      ]);
      if (run !== guideScanRunRef.current) return;
      if (found.failed) {
        setGuideLocalState("error");
        setGuideLocalMessage(
          t(
            "We couldn’t finish checking for local models. Try Discover again.",
          ),
        );
        return;
      }
      setGuideLocalModels(found.models.ollama);
      const configuredModel =
        ollamaConfig?.model || ollamaModel || "qwen3.5:4b";
      const configuredUrl =
        ollamaConfig?.baseUrl || ollamaUrl || "http://127.0.0.1:11434";
      setOllamaModel(configuredModel);
      setOllamaUrl(configuredUrl);
      setGuideModelCandidate(
        preferredModel ?? found.models.ollama[0]?.id ?? "",
      );
      let ready = found.providers.find(
        (item) => item.provider === "custom" && item.ready,
      );
      let verificationMessage = "";
      let verifiedModel = "";
      const runtimeAvailable =
        runtime?.runtimeAvailable ?? found.models.ollama.length > 0;
      setGuideRuntimeAvailable(runtimeAvailable);
      setGuideCanDownload(
        runtimeAvailable &&
          !found.models.ollama.some((item) => item.id === configuredModel),
      );
      if (
        runtimeAvailable &&
        found.models.ollama.length &&
        preferredProvider !== "custom"
      ) {
        const candidate =
          found.models.ollama.find((item) => item.id === preferredModel) ??
          found.models.ollama.find((item) => item.id === configuredModel) ??
          found.models.ollama.find((item) => /qwen/i.test(item.id)) ??
          found.models.ollama[0]!;
        const result = await api.verifyOllamaModel({
          profileId,
          model: candidate.id,
        });
        if (run !== guideScanRunRef.current) return;
        if (result.ok) {
          verifiedModel = candidate.id;
          ready = {
            provider: "ollama",
            detected: true,
            ready: true,
            code: "READY",
            message: result.message,
            recommendedModel: candidate.id,
          };
        } else {
          verificationMessage = agentStatus(t, result.message);
          ready = found.providers.find(
            (item) => item.provider === "custom" && item.ready,
          );
        }
      }
      let customVerificationFailed = false;
      if (ready?.provider === "custom") {
        setGuideLocalMessage(
          t("Testing whether your custom model can answer…"),
        );
        const verified = await api.verifyCustomLocalAgent(profileId);
        if (run !== guideScanRunRef.current) return;
        if (!verified.ok) {
          customVerificationFailed = true;
          ready = undefined;
          verificationMessage = t(
            "Your API lists this model, but it didn’t answer our test. Check the API address and model name.",
          );
        }
      }
      if (ready) {
        const provider = ready.provider as LocalProvider;
        setGuideReadyProvider(provider);
        setGuideModelName(
          provider === "custom"
            ? customModel || ready.recommendedModel || ""
            : verifiedModel || configuredModel || ready.recommendedModel || "",
        );
        setGuideLocalState("ready");
        setGuideLocalMessage(
          provider === "custom"
            ? t("Your custom model answered the test request.")
            : t("Ollama is installed and passed its model checks."),
        );
      } else if (customVerificationFailed) {
        setGuideLocalState("needs-attention");
        setGuideLocalMessage(verificationMessage);
      } else if (runtimeAvailable) {
        setGuideLocalState(
          found.models.ollama.length ? "needs-attention" : "missing-model",
        );
        setGuideLocalMessage(
          found.models.ollama.length
            ? verificationMessage ||
                t("We found Ollama, but couldn’t connect to its model.")
            : t("Ollama is running, but no model is installed yet."),
        );
      } else {
        setGuideLocalState("missing-runtime");
        setGuideLocalMessage(t("Ollama is not running on this device yet."));
      }
    } catch (cause) {
      if (run !== guideScanRunRef.current) return;
      setGuideLocalState("error");
      setGuideLocalMessage(safeErrorMessage(cause));
    }
  };
  const downloadGuideModel = async () => {
    const run = guideScanRunRef.current;
    setGuideLocalState("downloading");
    setGuideLocalMessage(
      t("Downloading your Ollama model. This can take a few minutes…"),
    );
    try {
      const result = await api.pullLocalAgentModel(
        profileId,
        ollamaModel || "qwen3.5:4b",
      );
      if (run !== guideScanRunRef.current) return;
      if (!result.ok)
        throw new Error(t("Ollama did not finish the model download."));
      setOllamaModel(result.model);
      await scanGuideLocal(result.model);
    } catch (cause) {
      if (run !== guideScanRunRef.current) return;
      setGuideLocalState("error");
      setGuideLocalMessage(safeErrorMessage(cause));
    }
  };
  const verifyGuideCustom = async () => {
    const run = ++guideScanRunRef.current;
    setGuideCustomBusy(true);
    setGuideLocalMessage("");
    try {
      const candidate = {
        profileId,
        baseUrl: customUrl.trim(),
        model: customModel.trim(),
      };
      const result = await api.verifyCustomLocalCandidate(candidate);
      if (run !== guideScanRunRef.current) return;
      if (!result.ok) {
        setGuideLocalState("needs-attention");
        setGuideLocalMessage(
          t(
            "Your custom model didn’t answer our test. Check the API address and model name.",
          ),
        );
        return;
      }
      setGuideReadyProvider("custom");
      setGuideModelName(candidate.model);
      setGuideLocalState("ready");
      setGuideLocalMessage(t("Your custom model answered the test request."));
    } catch (cause) {
      if (run !== guideScanRunRef.current) return;
      setGuideLocalState("error");
      setGuideLocalMessage(safeErrorMessage(cause));
    } finally {
      if (run === guideScanRunRef.current) setGuideCustomBusy(false);
    }
  };
  const requireGuideKey = () => {
    setGuideStep(1);
    setGuideKeyInvalid(true);
    setGuideKeyError(t("Enter an API key for this provider to continue."));
    const field = guideApiKeyFieldRef.current;
    if (field) {
      field.classList.remove("is-shaking");
      void field.offsetWidth;
      field.classList.add("is-shaking");
    }
    guideApiKeyRef.current?.focus();
  };
  const nextGuide = () => {
    if (guideStep === 0) {
      setGuideStep(1);
      if (guideSide === "local") void scanGuideLocal();
      return;
    }
    if (guideSide === "local" && guideLocalState !== "ready") return;
    if (guideSide === "external" && guideTransport === "api") {
      if (!guideApiKey.trim() && !guideSavedKey) {
        requireGuideKey();
        return;
      }
      if (guideApiKey.trim() && guideApiKey.trim().length < 8) {
        setGuideKeyError(t("The API key must have at least 8 characters."));
        setGuideKeyInvalid(true);
        guideApiKeyRef.current?.focus();
        return;
      }
    }
    setGuideStep(2);
  };
  const applyGuide = async () => {
    const requestedEffort: AgentReasoningEffort =
      guidePriority === "quality"
        ? "high"
        : guidePriority === "balanced"
          ? "medium"
          : "none";
    if (guideSide === "local") {
      if (!guideReadyProvider) return;
      if (guideReadyProvider === "ollama") {
        try {
          const result = await api.connectLocalAgent({
            profileId,
            model: guideModelName,
            baseUrl: ollamaUrl || "http://127.0.0.1:11434",
          });
          if (!result.ok) {
            setError(result.message);
            return;
          }
        } catch (cause) {
          setError(safeErrorMessage(cause));
          return;
        }
      } else {
        try {
          await api.saveCustomLocalAgent({
            profileId,
            baseUrl: customUrl.trim(),
            model: guideModelName,
          });
        } catch (cause) {
          setError(safeErrorMessage(cause));
          return;
        }
      }
      if (
        await apply({
          side: "local",
          local: guideReadyProvider,
          remote: remoteProvider,
          transport: "api",
          effort: guideSelectedEffort,
          ...(guideModelName ? { model: guideModelName } : {}),
        })
      )
        setGuideOpen(false);
    } else {
      const installed =
        guideTransport === "mcp"
          ? await connectDetectedMcpHosts()
          : ([] as string[]);
      if (
        await apply(
          {
            side: "external",
            local: localProvider,
            remote: guideApiProvider,
            transport: guideTransport,
            effort: guideTransport === "mcp" ? "low" : requestedEffort,
          },
          guideApiKey,
          requireGuideKey,
        )
      ) {
        setGuideOpen(false);
        announceMcpHosts(installed);
      }
    }
  };

  const activateServerModel = async (model: string) => {
    setBusy(true);
    try {
      const result = await api.connectLocalAgent({
        profileId,
        baseUrl: "http://127.0.0.1:11434",
        model,
      });
      if (!result.ok) throw new Error(result.message);
      const catalog = await api.getAgentModels(
        "ollama",
        profileId,
        "low",
        true,
      );
      const option = catalog.models.find((item) => item.id === model);
      if (catalog.status !== "available" || !option)
        throw new Error(
          t(
            "The connected model could not be found. Refresh the installed models and try again.",
          ),
        );
      const reasoningEffort = option.reasoningEfforts.includes("low")
        ? "low"
        : (option.reasoningEfforts[0] ?? "none");
      const selection = await api.setAgentSelection({
        profileId,
        mode: "api",
        provider: "ollama",
        model,
        reasoningEffort,
      });
      if (!selection.available) {
        onChanged?.(false);
        throw new Error(selection.message);
      }

      adoptLocal(selection);
    } finally {
      setBusy(false);
    }
  };

  const localSettingsContent = (inGuide: boolean) => {
    const markGuideConfigurationChanged = () => {
      if (!inGuide) return;
      guideScanRunRef.current += 1;
      setGuideConfigurationDirty(true);
      setGuideReadyProvider(null);
      setGuideLocalState("needs-attention");
      setGuideLocalMessage(
        t("Save and verify this configuration to continue."),
      );
    };
    const localCatalog: AgentModelCatalog | null = inGuide
      ? {
          provider: localProvider,
          models: discoveredModels?.[localProvider] ?? [],
          recommendedModel: discoveredModels?.[localProvider]?.[0]?.id ?? null,
          source: "local",
          status: discoveredModels?.[localProvider]?.length
            ? "available"
            : "unavailable",
          message: t("No models found. Check the connection and refresh."),
        }
      : side === "local"
        ? activeCatalog
        : null;
    const saveConnection = async () => {
      const saved =
        localProvider === "ollama"
          ? await connectOllama()
          : await connectCustom();
      if (saved && inGuide) {
        setGuideConfigurationDirty(false);
        await scanGuideLocal(
          localProvider === "ollama" ? ollamaModel.trim() : undefined,
          localProvider,
        );
      }
    };
    return (
      <>
        {inGuide && (
          <label className="field">
            <span>{t("Local provider")}</span>
            <select
              value={localProvider}
              onChange={(event) => {
                setLocalProvider(event.target.value as LocalProvider);
                setLocalModel("");
                markGuideConfigurationChanged();
              }}
            >
              <option value="ollama">Ollama</option>
              <option value="custom">{t("Custom")}</option>
            </select>
          </label>
        )}
        <ModelSettings
          label={t("Local")}
          model={localModel}
          catalog={localCatalog}
          loading={!inGuide && side === "local" && loadingModels}
          error={!inGuide && side === "local" ? modelError : ""}
          onChange={(value) => {
            setLocalModel(value);
            if (value) {
              if (localProvider === "ollama") setOllamaModel(value);
              else if (inGuide) setCustomModel(value);
            }
            markGuideConfigurationChanged();
            const option = localCatalog?.models.find(
              (item) => item.id === value,
            );
            if (option && !option.reasoningEfforts.includes(effort))
              setEffort(option.reasoningEfforts[0] ?? "low");
          }}
          onRefresh={() => {
            if (inGuide) void discover();
            else void refreshModels("local");
          }}
        />
        <div className="agent-backend__ollama">
          <p className="integration-block__hint">
            {localProvider === "ollama"
              ? t("Ollama runtime connection")
              : t("Local OpenAI-compatible server")}
          </p>
          {localProvider === "ollama" ? (
            <>
              <label
                className="field"
                title={t(
                  "Enter your Ollama server address, including the port.",
                )}
              >
                <span>{t("Ollama URL")}</span>
                <input
                  value={ollamaUrl}
                  onChange={(event) => {
                    setOllamaUrl(event.target.value);
                    markGuideConfigurationChanged();
                  }}
                  placeholder="http://127.0.0.1:11434"
                />
              </label>
              <label
                className="field"
                title={t(
                  "Enter the full name and tag of a model installed in Ollama.",
                )}
              >
                <span>{t("Model to verify for connection")}</span>
                <input
                  value={ollamaModel}
                  onChange={(event) => {
                    setOllamaModel(event.target.value);
                    markGuideConfigurationChanged();
                  }}
                  placeholder="qwen3.5:4b"
                />
              </label>
            </>
          ) : (
            <>
              <label
                className="field"
                title={t(
                  "Enter the address of your local OpenAI-compatible API, including /v1.",
                )}
              >
                <span>{t("API URL")}</span>
                <input
                  value={customUrl}
                  onChange={(event) => {
                    setCustomUrl(event.target.value);
                    markGuideConfigurationChanged();
                  }}
                  placeholder="http://127.0.0.1:1234/v1"
                />
              </label>
              <label
                className="field"
                title={t("Use the exact model ID your API provides.")}
              >
                <span>{t("Model")}</span>
                <input
                  value={customModel}
                  onChange={(event) => {
                    setCustomModel(event.target.value);
                    markGuideConfigurationChanged();
                  }}
                  placeholder="local-model"
                />
              </label>
            </>
          )}
          <button
            className="button button--secondary"
            type="button"
            disabled={
              busy ||
              (localProvider === "ollama"
                ? !ollamaModel.trim()
                : !customUrl.trim() || !customModel.trim())
            }
            onClick={() => void saveConnection()}
          >
            {localProvider === "ollama"
              ? t("Connect Ollama")
              : t("Save Custom connection")}
          </button>
        </div>
      </>
    );
  };

  useUpdateDraft(
    `agent-guide:${profileId}`,
    {
      guideOpen,
      guideStep,
      guideSide,
      guideTransport,
      guidePriority,
      guideApiProvider,
      localProvider,
      ollamaModel,
      customModel,
      side,
      remoteProvider,
      cliProvider,
      transport,
      effort,
      contextTokens,
      localModel,
      compute,
      externalModel,
      selectionEdited,
    },
    guideOpen,
    (value) => {
      if (!value || typeof value !== "object") return;
      const draft = value as Record<string, unknown>;
      if (draft.guideOpen !== true) return;
      setGuideOpen(true);
      if (
        typeof draft.guideStep === "number" &&
        [0, 1, 2].includes(draft.guideStep)
      )
        setGuideStep(Math.min(draft.guideStep, 1));
      if (draft.guideSide === "local" || draft.guideSide === "external")
        setGuideSide(draft.guideSide);
      if (draft.guideTransport === "api" || draft.guideTransport === "mcp")
        setGuideTransport(draft.guideTransport);
      if (
        draft.guidePriority === "quality" ||
        draft.guidePriority === "balanced" ||
        draft.guidePriority === "speed"
      )
        setGuidePriority(draft.guidePriority);
      if (
        remoteProviders.some(
          (provider) => provider.id === draft.guideApiProvider,
        )
      )
        setGuideApiProvider(draft.guideApiProvider as RemoteProvider);
      if (
        draft.localProvider === "ollama" ||
        draft.localProvider === "custom" ||
        draft.localProvider === "builtin"
      )
        setLocalProvider(draft.localProvider);
      if (typeof draft.ollamaModel === "string")
        setOllamaModel(draft.ollamaModel);
      if (typeof draft.customModel === "string")
        setCustomModel(draft.customModel);
      if (draft.side === "local" || draft.side === "external")
        setSide(draft.side);
      if (
        remoteProviders.some((provider) => provider.id === draft.remoteProvider)
      )
        setRemoteProvider(draft.remoteProvider as RemoteProvider);
      if (draft.cliProvider === "codex" || draft.cliProvider === "claude") {
        cliPicked.current = true;
        setCliProvider(draft.cliProvider);
      }
      if (
        draft.transport === "api" ||
        draft.transport === "mcp" ||
        draft.transport === "cli"
      )
        setTransport(draft.transport);
      if (
        ["none", "low", "medium", "high", "xhigh"].includes(
          String(draft.effort),
        )
      )
        setEffort(draft.effort as AgentReasoningEffort);
      if (typeof draft.contextTokens === "string")
        setContextTokens(draft.contextTokens);
      if (typeof draft.localModel === "string") setLocalModel(draft.localModel);
      if (
        draft.compute === "cpu" ||
        draft.compute === "cuda" ||
        draft.compute === "vulkan" ||
        draft.compute === "auto"
      )
        setCompute(draft.compute);
      if (typeof draft.externalModel === "string")
        setExternalModel(draft.externalModel);
      setSelectionEdited(draft.selectionEdited === true);
    },
    loaded,
  );
  useUpdatePending(busy || guideCustomBusy);
  useUpdateSave(
    timerDirty ||
      (!guideOpen &&
        (selectionEdited || connectionEdited || Boolean(apiKey))) ||
      (guideOpen &&
        Boolean(
          guideApiKey || apiKey || guideConfigurationDirty || connectionEdited,
        )),
    async () => {
      if (busy || !loaded)
        throw new UpdateSaveError(
          t(
            "We’re still loading or saving your agent settings. Give it a moment, then try again.",
          ),
        );
      if (guideOpen) {
        if (timerDirty && !(await timer.save()))
          throw new UpdateSaveError(t("The sleep timer could not be saved."));
        if (guideConfigurationDirty || connectionEdited) {
          if (
            localProvider === "ollama"
              ? !ollamaUrl.trim() || !ollamaModel.trim()
              : !customUrl.trim() || !customModel.trim()
          )
            throw new UpdateSaveError(
              t(
                "Enter the local agent’s address and model in the guide before updating.",
              ),
            );
          if (
            !(localProvider === "ollama"
              ? await connectOllama()
              : await connectCustom())
          )
            throw new UpdateSaveError(
              t(
                "We couldn’t save the connection. Check the address and model in the guide, then try again.",
              ),
            );
          setGuideConfigurationDirty(false);
        }
        if (guideApiKey) {
          if (guideApiKey.trim().length < 8)
            throw new UpdateSaveError(
              t("Enter the full API key in the agent guide before updating."),
            );
          await api.saveAgentApiKey({
            profileId,
            provider: guideApiProvider,
            apiKey: guideApiKey.trim(),
          });
          setGuideApiKey("");
        }
        if (apiKey) {
          await api.saveAgentApiKey({
            profileId,
            provider: remoteProvider,
            apiKey: apiKey.trim(),
          });
          setApiKey("");
        }
        return;
      }
      if (connectionEdited) {
        if (
          localProvider === "ollama"
            ? !ollamaUrl.trim() || !ollamaModel.trim()
            : !customUrl.trim() || !customModel.trim()
        )
          throw new UpdateSaveError(
            t("Enter the local agent’s address and model before updating."),
          );
        if (
          !(localProvider === "ollama"
            ? await connectOllama()
            : await connectCustom())
        )
          throw new UpdateSaveError(
            t(
              "We couldn’t save the connection. Check the address and model, then try again.",
            ),
          );
      }
      if ((selectionEdited || apiKey || timerDirty) && !(await saveDraft()))
        throw new UpdateSaveError(
          t(
            "We couldn’t save your agent preferences. Check the model and API key, then try again.",
          ),
        );
    },
  );

  const setupStatus = (
    <>
      {setup.pending && (
        <SetupProgress
          status={setup.status}
          cancel={() => void setup.cancel()}
        />
      )}
      {setup.error && !setup.confirmation && (
        <p role="alert">{agentStatus(t, setup.error)}</p>
      )}
    </>
  );
  const guideButton = (
    <button
      className="agent-backend__guide-button"
      type="button"
      aria-expanded={guideOpen}
      disabled={setup.pending}
      onClick={openGuide}
    >
      <span aria-hidden="true">?</span>
      <span>
        {t("A Guide to Choosing an Agent")}
        <small>
          {api.startAutoAgent
            ? t(
                "Let Auto set up your agent or choose a connection in three steps.",
              )
            : t("Answer three questions to find an agent that suits you.")}
        </small>
      </span>
      <span aria-hidden="true">{"\u2192"}</span>
    </button>
  );

  return (
    <section
      className="integration-group agent-backend"
      aria-label={t("AI agent")}
      onChangeCapture={(event) => {
        const target = event.target;
        if (
          !(target instanceof HTMLElement) ||
          guideDialogRef.current?.contains(target) ||
          target.closest(
            ".agent-backend__keep-alive, .admin-toggle, .agent-backend__server-ollama",
          )
        )
          return;
        if (target.closest(".agent-backend__ollama")) setConnectionEdited(true);
        else setSelectionEdited(true);
      }}
    >
      {guideAtTop && guideButton}
      {setup.confirmation && (
        <DownloadConfirmation
          key={setup.confirmation.id}
          downloads={setup.confirmation.downloads}
          busy={setup.answering}
          error={setup.error}
          onDecision={setup.respond}
          note={
            t("Setup will verify") +
            " " +
            setup.status?.auto?.model +
            (" " +
              t(
                "before activating it. Any further downloads will need your approval.",
              ))
          }
        />
      )}
      {guideOpen && confirmGuideDownload && (
        <DownloadConfirmation
          downloads={[ollamaModelDownload(ollamaModel || "qwen3.5:4b")]}
          note={t(
            "Ollama can reuse existing files. StreamerAI will test the model after the download.",
          )}
          onDecision={(accepted) => {
            setConfirmGuideDownload(false);
            if (accepted) void downloadGuideModel();
          }}
        />
      )}
      <div className="agent-backend__cards">
        <article
          className={`integration-block agent-backend__card ${activeLocal ? "is-active" : ""}`}
        >
          <div className="integration-block__top">
            <div className="integration-block__identity">
              <span className="agent-backend__icon" aria-hidden="true">
                <Icon name="agent" size={22} />
              </span>
              <div>
                <h4>{t("Local Agent")}</h4>
                <span
                  className={`integration-block__status ${activeLocal ? "is-connected" : ""}`}
                >
                  {activeLocal ? t("Active") : t("On this device")}
                </span>
              </div>
            </div>
            {needsSetup ? (
              <button
                className="agent-backend__activate"
                type="button"
                disabled={!loaded || busy || loadingModels || setup.pending}
                title={t(
                  "Download and verify the selected model on the server before activating it.",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  void saveDraft(true);
                }}
              >
                <Icon name="download" size={15} />
                {setup.pending ? t("Setting up…") : t("Download & activate")}
              </button>
            ) : (
              (!api.startAutoAgent ||
                localSettingsOpen ||
                (side === "local" &&
                  !!localModel &&
                  !draftLocalActive &&
                  !showAutomatic)) && (
                <button
                  className={`agent-backend__activate ${draftLocalActive ? "is-active" : ""}`}
                  type="button"
                  disabled={
                    busy ||
                    !loaded ||
                    loadingModels ||
                    (localProvider === "builtin" && !builtinReady)
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    void activateLocal();
                  }}
                >
                  <Mark active={draftLocalActive} />
                  {draftLocalActive ? t("Active") : t("Activate")}
                </button>
              )
            )}
          </div>
          <label
            className="field agent-backend__local-provider"
            title={t(
              "llama.cpp runs the model on this server. Ollama manages its own models. Choose Custom if you already run a compatible local API.",
            )}
          >
            <span>{t("Local provider")}</span>
            <select
              value={localProvider}
              disabled={busy || showAutomatic}
              title={
                showAutomatic
                  ? t("Open Settings to change the automatic selection.")
                  : undefined
              }
              onClick={() => chooseSide("local")}
              onChange={(event) => {
                chooseSide("local");
                setManualReady(false);
                setConnectionEdited(false);
                setCompute(null);
                setLocalProvider(event.target.value as LocalProvider);
                setLocalModel("");
              }}
            >
              {showAutomatic ? (
                <option value={localProvider}>
                  {t("Auto (")}
                  {t(localProviderNames[localProvider])})
                </option>
              ) : (
                <>
                  {api.getBuiltinInference && (
                    <option value="builtin">
                      {t("StreamerAI Inference (llama.cpp)")}
                    </option>
                  )}
                  <option value="ollama">Ollama</option>
                  <option value="custom">{t("Custom")}</option>
                </>
              )}
            </select>
          </label>
          {(!localSettingsOpen || localProvider === "builtin") && (
            <label
              className="field"
              title={t(
                "Large needs the most GPU memory. Optimal balances speed and accuracy. Mini uses the least memory. You’ll find more models in Settings.",
              )}
            >
              <span>{t("Model family")}</span>
              <select
                aria-label={t("Model family")}
                disabled={busy || showAutomatic}
                title={
                  showAutomatic
                    ? t("Open Settings to change the automatic selection.")
                    : undefined
                }
                value={localModel}
                onFocus={() => chooseSide("local")}
                onChange={(event) => {
                  chooseSide("local");
                  setLocalModel(event.target.value);
                  if (localProvider === "ollama" && event.target.value)
                    setOllamaModel(event.target.value);
                  setManualReady(false);
                  setEffort("none");
                }}
              >
                {showAutomatic && (
                  <option value={localModel}>
                    {t("Auto (")}
                    {family ? family.name + " · " + family.size : localModel})
                  </option>
                )}
                {!localModel && (
                  <option value="">
                    {t("Automatic")}
                    {recommendation && localProvider !== "custom"
                      ? " · " + recommendation.name
                      : ""}
                  </option>
                )}
                {!showAutomatic &&
                  localProvider !== "custom" &&
                  AGENT_FAMILIES.map((f) => (
                    <option key={f.name} value={f[localProvider]}>
                      {f.name} · {f.size}
                    </option>
                  ))}
                {!showAutomatic &&
                  extraLocalModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                {!showAutomatic &&
                  localModel &&
                  (localProvider === "custom" || !family) &&
                  !extraLocalModels.some((m) => m.id === localModel) && (
                    <option value={localModel}>{localModel}</option>
                  )}
              </select>
            </label>
          )}
          {localProvider === "builtin" &&
            api.startAutoAgent &&
            !localSettingsOpen &&
            computePicker}
          <div className="agent-backend__card-actions">
            <div className="agent-backend__card-actions-group">
              <button
                className="button button--ghost"
                type="button"
                disabled={busy || discovering}
                title={t(
                  "Check this server’s hardware, providers and models without installing anything.",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  setShowDiscovery(true);
                  setCapabilities(null);
                  setLocalSettingsOpen(false);
                  setup.refresh();
                  void discover();
                }}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                >
                  <circle cx="8.5" cy="8.5" r="5.5" />
                  <path d="m12.5 12.5 4 4" />
                </svg>
                {discovering ? t("Discovering…") : t("Discover")}
              </button>
            </div>
            <div className="agent-backend__card-actions-group">
              <AutoButton
                pending={setup.pending}
                disabled={busy || discovering || !loaded || showAutomatic}
                onRun={() => void autoLocal()}
              />
              <button
                className="button button--ghost agent-backend__settings-button"
                type="button"
                aria-label={t("Settings")}
                aria-expanded={localSettingsOpen}
                disabled={busy}
                title={t(
                  "Change the provider, model, CPU or GPU settings, or connection details.",
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  chooseSide("local");
                  setShowDiscovery(false);
                  if (localSettingsOpen) setup.refresh();
                  else setManualReady(builtinReady);
                  setLocalSettingsOpen((open) => !open);
                  setExternalSettingsOpen(false);
                }}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="10" cy="10" r="3" />
                  <path d="M10 2.5v2M10 15.5v2M2.5 10h2m11 0h2M4.7 4.7l1.4 1.4m7.8 7.8 1.4 1.4m0-10.6-1.4 1.4m-7.8 7.8-1.4 1.4" />
                </svg>
                {t("Settings")}
              </button>
            </div>
          </div>
          {showAutomatic && (
            <p className="settings-note">
              {t("Open Settings to change the automatic selection.")}
            </p>
          )}
          {!guideOpen && setupStatus}
          {showDiscovery &&
            !discovering &&
            capabilities &&
            discoveredModels && (
              <LocalDiscovery
                status={setup.status}
                capabilities={capabilities}
                models={discoveredModels}
                builtin={!!api.getBuiltinInference}
              />
            )}
          {localSettingsOpen && localProvider !== "builtin" && (
            <div
              className="agent-backend__settings"
              onClick={(event) => event.stopPropagation()}
            >
              {localSettingsContent(false)}
              {localProvider === "ollama" && (admin || guideAtTop) && (
                <details
                  className="agent-backend__server-ollama"
                  open={manageOllama}
                  onToggle={(event) =>
                    setManageOllama(event.currentTarget.open)
                  }
                >
                  <summary>{t("Prepare Ollama and a local model")}</summary>
                  {manageOllama && (
                    <ServerAiSetup
                      configuredModel={localModel || ollamaModel}
                      onUseLocalModel={activateServerModel}
                    />
                  )}
                </details>
              )}
            </div>
          )}
          {localProvider === "builtin" &&
            (localSettingsOpen || !api.startAutoAgent) && (
              <BuiltinSetup
                key={localRevision}
                api={api}
                choice={compute ?? verifiedBackend ?? null}
                onChoice={setCompute}
                telemetry={setup.status}
                model={localModel}
                onModel={setLocalModel}
                onReady={setManualReady}
              />
            )}
        </article>
        <article
          className={`integration-block agent-backend__card ${activeExternal ? "is-active" : ""}`}
        >
          <div className="integration-block__top">
            <div className="integration-block__identity">
              <span className="agent-backend__icon" aria-hidden="true">
                <Icon name="arrow" size={22} />
              </span>
              <div>
                <h4>{t("External Agent")}</h4>
                <span
                  className={`integration-block__status ${activeExternal ? "is-connected" : ""}`}
                >
                  {activeExternal ? t("Active") : t("API, CLI or MCP")}
                </span>
              </div>
            </div>
            <button
              className={`agent-backend__activate ${draftExternalActive ? "is-active" : ""}`}
              type="button"
              disabled={
                busy ||
                !loaded ||
                (transport === "cli" &&
                  (!cli || activeCatalog?.status !== "available"))
              }
              title={t("Activate the selected external connection.")}
              onClick={(event) => {
                event.stopPropagation();
                void (async () => {
                  const installed =
                    transport === "mcp"
                      ? await connectDetectedMcpHosts()
                      : ([] as string[]);
                  if (
                    await apply({
                      side: "external",
                      local: localProvider,
                      remote: remoteProvider,
                      transport,
                      effort: selectedEffort,
                      ...(transport !== "mcp" && externalModel
                        ? { model: externalModel }
                        : {}),
                    })
                  )
                    announceMcpHosts(installed);
                })();
              }}
            >
              <Mark active={draftExternalActive} />
              {draftExternalActive ? t("Active") : t("Activate")}
            </button>
          </div>
          <p>
            {t(
              "Connect with an API key, use Codex or Claude Code, or give your own agent access to StreamerAI tools.",
            )}
          </p>
          <p className="agent-backend__transport-label">
            {t("Connection mode")}{" "}
            <InfoTip label={t("About AI connection modes")}>
              <strong>API</strong>{" "}
              {t("sends searches to your provider using your API key.")}{" "}
              <strong>CLI</strong>{" "}
              {t(
                "uses the Codex or Claude Code account signed in on this server.",
              )}{" "}
              <strong>MCP</strong>{" "}
              {t(
                "lets your external agent use StreamerAI tools. That agent chooses and runs its own model.",
              )}
            </InfoTip>
          </p>
          <fieldset
            className="agent-backend__transport"
            aria-label={t("External connection mode")}
          >
            {(["api", "cli", "mcp"] as const).map((mode) => (
              <label
                className={transport === mode ? "is-selected" : ""}
                key={mode}
              >
                <input
                  checked={transport === mode}
                  disabled={busy}
                  name={`external-transport-${profileId}`}
                  onChange={() => {
                    chooseSide("external");
                    setTransport(mode);
                    if (mode !== transport) setExternalModel("");
                    if (mode !== "api") setApiKeyInvalid(false);
                    setExternalSettingsOpen(false);
                  }}
                  type="radio"
                  value={mode}
                />
                <span
                  title={
                    mode === "cli"
                      ? t(
                          "Search in StreamerAI using Codex or Claude Code on this server.",
                        )
                      : mode === "mcp"
                        ? t("Use StreamerAI tools from your own agent.")
                        : t("Use an external provider with an API key.")
                  }
                >
                  {mode.toUpperCase()}
                </span>
              </label>
            ))}
          </fieldset>
          {transport === "cli" ? (
            <div className="agent-backend__api">
              <label
                className="field"
                title={t(
                  "Install the CLI and sign in as the user who runs this server.",
                )}
              >
                <span>{t("CLI provider")}</span>
                <select
                  disabled={busy}
                  value={cliProvider}
                  onFocus={() => chooseSide("external")}
                  onChange={(event) => {
                    chooseSide("external");
                    cliPicked.current = true;
                    setCliProvider(
                      event.target.value === "claude" ? "claude" : "codex",
                    );
                    setExternalModel("");
                    setEffort("low");
                  }}
                >
                  <option value="codex">Codex</option>
                  <option value="claude">Claude Code</option>
                </select>
              </label>
              <DesktopCli
                key={cliProvider}
                provider={cliProvider}
                disabled={busy}
                onChange={() => {
                  cliPicked.current = true;
                  chooseSide("external");
                  setExternalModel("");
                  setLocalRevision((n) => n + 1);
                }}
              />
              {cliStatus.length > 0 && (
                <ul className="agent-backend__capabilities">
                  {cliStatus.map((item) => (
                    <li key={item.provider}>
                      <strong>
                        {item.provider === "codex" ? "Codex" : "Claude Code"}
                      </strong>
                      <span className={item.ready ? "is-ready" : ""}>
                        {item.ready
                          ? t("Signed in")
                          : agentStatus(t, item.message)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p>
                {t(
                  "Everyone’s searches count towards the limits of the CLI account signed in on this server. Only use an account that everyone here is authorised to use. Auto asks the default model to recommend a fast model and tests it before switching.",
                )}
              </p>
              <ModelSettings
                label="CLI"
                model={externalModel}
                catalog={cli ? activeCatalog : null}
                loading={loadingModels}
                error={modelError}
                onChange={setExternalModel}
                onRefresh={() => void refreshModels("external")}
              />
              <button
                type="button"
                className="button button--secondary"
                title={t(
                  "Ask the default model to recommend a fast model, then test its choice.",
                )}
                disabled={
                  busy ||
                  !api.recommendCli ||
                  !cli ||
                  activeCatalog?.status !== "available"
                }
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    const choice = await api.recommendCli!(cliProvider);
                    await apply({
                      side: "external",
                      local: localProvider,
                      remote: remoteProvider,
                      transport: "cli",
                      effort: choice.reasoningEffort,
                      model: choice.model,
                    });
                  } catch (cause) {
                    setError(safeErrorMessage(cause));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {saving ? t("Checking…") : t("Auto")}
              </button>
            </div>
          ) : transport === "api" ? (
            <div
              className="agent-backend__api"
              onClick={(event) => event.stopPropagation()}
            >
              <label
                className="field"
                title={t(
                  "StreamerAI sends your searches to this provider using your saved API key.",
                )}
              >
                <span>{t("API provider")}</span>
                <select
                  value={remoteProvider}
                  onFocus={() => chooseSide("external")}
                  onChange={(event) => {
                    chooseSide("external");
                    setRemoteProvider(event.target.value as RemoteProvider);
                    setExternalModel("");
                    setApiKey("");
                    setApiKeyInvalid(false);
                  }}
                >
                  {remoteProviders.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label
                className={`field agent-backend__api-key-field ${apiKeyInvalid ? "is-invalid" : ""}`}
                ref={apiKeyFieldRef}
                title={t(
                  "Enter a new API key or leave this blank to keep your saved key.",
                )}
              >
                <span>{t("API key")}</span>
                <input
                  ref={apiKeyInputRef}
                  onFocus={() => chooseSide("external")}
                  type="password"
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    if (event.target.value.trim()) setApiKeyInvalid(false);
                  }}
                  autoComplete="off"
                  placeholder={t("Leave blank to keep saved key")}
                />
              </label>
              <span className="integration-block__hint" role="status">
                {side !== "external"
                  ? t("Select an API provider to check the saved key.")
                  : keyConfigured === null
                    ? t("Checking saved key…")
                    : keyConfigured
                      ? t("Key saved for this profile.")
                      : t("No key saved for this profile.")}
              </span>
              {keyConfigured && (
                <button
                  className="button button--ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => void removeKey()}
                >
                  {t("Remove saved API key")}
                </button>
              )}
              <button
                className="button button--ghost agent-backend__settings-button"
                type="button"
                aria-label={t("Settings")}
                aria-expanded={externalSettingsOpen}
                onClick={() => {
                  chooseSide("external");
                  setShowDiscovery(false);
                  setExternalSettingsOpen((open) => !open);
                  setLocalSettingsOpen(false);
                }}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="10" cy="10" r="3" />
                  <path d="M10 2.5v2M10 15.5v2M2.5 10h2m11 0h2M4.7 4.7l1.4 1.4m7.8 7.8 1.4 1.4m0-10.6-1.4 1.4m-7.8 7.8-1.4 1.4" />
                </svg>
                {t("Settings")}
              </button>
              {externalSettingsOpen && (
                <div className="agent-backend__settings">
                  <ModelSettings
                    label={t("External")}
                    model={externalModel}
                    catalog={side === "external" ? activeCatalog : null}
                    loading={side === "external" && loadingModels}
                    error={side === "external" ? modelError : ""}
                    onChange={(value) => {
                      setExternalModel(value);
                      const option = models.find((item) => item.id === value);
                      if (option && !option.reasoningEfforts.includes(effort))
                        setEffort(option.reasoningEfforts[0] ?? "low");
                    }}
                    onRefresh={() => void refreshModels("external")}
                  />
                </div>
              )}
            </div>
          ) : (
            <McpHostSetup
              api={api}
              profileId={profileId}
              controller={mcpHosts}
            />
          )}
        </article>
      </div>
      <div className="agent-backend__shared">
        {!mcp && (
          <ContextSettings
            value={contextTokens}
            onChange={setContextTokens}
            maximum={
              provider === "builtin" ? 32768 : chosenModel?.maxContextTokens
            }
            effective={current?.effectiveContextTokens}
          />
        )}
        <div
          className="agent-backend__effort"
          title={t(
            "Giving the model more time to think uses more tokens and can slow down answers. The available levels depend on your model.",
          )}
        >
          <label htmlFor="agent-effort">
            {t("Thinking level")}{" "}
            <strong>
              {mcp
                ? t("Set in your MCP host")
                : allowedLevels.length
                  ? t(effortLabels[selectedEffort])
                  : loadingModels
                    ? t("Checking model…")
                    : t("Model capabilities unavailable")}
            </strong>
          </label>
          <input
            id="agent-effort"
            aria-label={t("Thinking level")}
            type="range"
            min="0"
            max={Math.max(0, allowedLevels.length - 1)}
            step="1"
            value={Math.max(0, allowedLevels.indexOf(selectedEffort))}
            disabled={mcp || allowedLevels.length <= 1}
            onChange={(event) =>
              setEffort(allowedLevels[Number(event.target.value)] ?? "low")
            }
          />
          <div className="agent-backend__range-labels">
            <span>{t("Speed")}</span>
            <span>{t("Quality")}</span>
          </div>
          <p>
            {mcp
              ? t(
                  "The external MCP host chooses its own model and thinking level.",
                )
              : !allowedLevels.length
                ? loadingModels
                  ? t("Checking which thinking levels this model offers…")
                  : t(
                      "Refresh the model list to see which thinking levels are available.",
                    )
                : allowedLevels.length <= 1
                  ? t("This model does not offer a thinking setting.")
                  : t(
                      "Choose Speed for quicker replies. Quality gives the model more time to think and may cost more.",
                    )}
          </p>
        </div>
        <ModelKeepAliveSettings
          timer={timer}
          provider={timerProvider}
          disabled={busy}
        />
        <div className="agent-backend__shared-actions">
          <button
            className={`button button--danger ${current?.mode === "disabled" ? "is-off" : ""} ${turnOffComplete ? "has-completed" : ""}`}
            type="button"
            disabled={busy || current?.mode === "disabled"}
            title={t(
              "Turn off AI search. You can use your saved connections again later.",
            )}
            onClick={() => void disableAgent()}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3v9" />
              <path d="M18.36 6.64a9 9 0 1 1-12.72 0" />
            </svg>
            {t("Turn off agent")}
          </button>
          {!needsSetup && (
            <button
              className="button button--secondary"
              type="button"
              disabled={
                !loaded ||
                busy ||
                (Boolean(model) && !mcp && loadingModels) ||
                (provider === "builtin" &&
                  !builtinReady &&
                  !(api.startAutoAgent && family)) ||
                (cli && activeCatalog?.status !== "available")
              }
              title={t(
                "Use the chosen provider, model and settings for future searches.",
              )}
              onClick={() => void saveDraft(true)}
            >
              {setup.pending
                ? t("Setting up…")
                : busy
                  ? t("Saving…")
                  : t("Save agent preference")}
            </button>
          )}
        </div>
        {error && (
          <p className="agent-backend__error" role="alert">
            {agentStatus(t, error)}
          </p>
        )}
        {admin && <HarnessSettingsPanel api={api} />}
      </div>
      {!guideAtTop && guideButton}
      {guideOpen &&
        createPortal(
          <div
            className="agent-backend__guide-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setGuideOpen(false);
            }}
          >
            <div
              className="agent-backend__guide"
              role="dialog"
              aria-modal="true"
              aria-label={t("Agent choice guide")}
              aria-describedby="agent-guide-intro"
              ref={guideDialogRef}
              tabIndex={-1}
            >
              <header className="agent-backend__guide-header">
                <span
                  className="agent-backend__guide-header-icon"
                  aria-hidden="true"
                >
                  <Icon name="sparkle" size={23} />
                </span>
                <div>
                  <p className="eyebrow">{t("YOUR AGENT, YOUR WAY")}</p>
                  <h3>{t("A Guide to Choosing an Agent")}</h3>
                  <p id="agent-guide-intro">
                    {api.startAutoAgent
                      ? t(
                          "Auto sets up a local agent for you. You can also choose a connection yourself.",
                        )
                      : t(
                          "We’ll check what’s available and walk you through setup.",
                        )}
                  </p>
                </div>
                <button
                  className="agent-backend__guide-close"
                  type="button"
                  aria-label={t("Close guide")}
                  onClick={() => setGuideOpen(false)}
                >
                  <Icon name="close" size={22} />
                </button>
              </header>
              {!setup.pending && (
                <div
                  className="agent-backend__guide-progress"
                  aria-label={t("Step {0} of 3", guideStep + 1)}
                >
                  {[0, 1, 2].map((step) => (
                    <span
                      key={step}
                      className={step <= guideStep ? "is-current" : ""}
                    />
                  ))}
                </div>
              )}
              <div className="agent-backend__guide-body">
                {!setup.pending && (
                  <p className="eyebrow">
                    {t("STEP")} {guideStep + 1} {t("OF 3")}
                  </p>
                )}
                {guideStep === 0 && (
                  <>
                    <h4>
                      {setup.pending
                        ? t("Setting up your local agent…")
                        : t("Where should the agent run?")}
                    </h4>
                    {api.startAutoAgent && (
                      <>
                        {computePicker}
                        <AutoButton
                          pending={setup.pending}
                          disabled={busy || !loaded || discovering}
                          onRun={() => void autoLocal()}
                        />
                        {setupStatus}
                        {!setup.pending && (
                          <p>
                            {t(
                              "Auto selects and tests a model for your server. Choosing CPU or GPU keeps the agent on that device with llama.cpp. We’ll ask before downloading anything.",
                            )}
                          </p>
                        )}
                      </>
                    )}
                    {!setup.pending && (
                      <>
                        <p>
                          {api.startAutoAgent
                            ? t("Or choose a connection manually.")
                            : t(
                                "Choose where to run your assistant. You can change this later.",
                              )}
                        </p>
                        <div className="agent-backend__guide-options">
                          <button
                            className={
                              guideSide === "local" ? "is-selected" : ""
                            }
                            type="button"
                            aria-pressed={guideSide === "local"}
                            onClick={() => {
                              setGuideSide("local");
                              setGuideApiKey("");
                            }}
                          >
                            <span
                              className="agent-backend__guide-option-icon"
                              aria-hidden="true"
                            >
                              <Icon name="devices" size={20} />
                            </span>
                            <strong>{t("On this device")}</strong>
                            <small>{t("Ollama or your own local API")}</small>
                          </button>
                          <button
                            className={
                              guideSide === "external" ? "is-selected" : ""
                            }
                            type="button"
                            aria-pressed={guideSide === "external"}
                            onClick={() => setGuideSide("external")}
                          >
                            <span
                              className="agent-backend__guide-option-icon"
                              aria-hidden="true"
                            >
                              <Icon name="arrow" size={22} />
                            </span>
                            <strong>{t("Outside StreamerAI")}</strong>
                            <small>
                              {t("Hosted API or your own MCP host")}
                            </small>
                          </button>
                        </div>
                      </>
                    )}
                  </>
                )}
                {guideStep === 1 && guideSide === "local" && (
                  <>
                    <h4>{t("Let’s find your local agent")}</h4>
                    <p>
                      {t(
                        "We’ll look for Ollama, your custom connection and available models.",
                      )}
                    </p>
                    <div
                      className={`agent-backend__guide-discovery is-${guideLocalState}`}
                    >
                      <GuideTarget
                        active={
                          guideLocalState === "scanning" ||
                          guideLocalState === "downloading"
                        }
                      />
                      <div>
                        <strong>
                          {guideLocalState === "scanning"
                            ? t("Looking for an agent…")
                            : guideLocalState === "downloading"
                              ? t("Getting your model…")
                              : guideLocalState === "ready"
                                ? t("Agent confirmed")
                                : guideLocalState === "missing-model"
                                  ? t("Model needed")
                                  : guideLocalState === "missing-runtime"
                                    ? t("Ollama needed")
                                    : t("One more step")}
                        </strong>
                        <p role="status" aria-live="polite">
                          {guideLocalMessage}
                        </p>
                        {guideLocalState === "ready" && (
                          <small>
                            {guideReadyProvider === "custom"
                              ? t("Custom")
                              : "Ollama"}
                            {guideModelName ? ` · ${guideModelName}` : ""}
                            {guideReadyProvider === "ollama"
                              ? " " +
                                t(
                                  "· {0} {1} found",
                                  guideLocalModels.length,
                                  t.unit(guideLocalModels.length, "model"),
                                )
                              : ""}
                          </small>
                        )}
                      </div>
                    </div>
                    {guideLocalState === "missing-runtime" && (
                      <div className="agent-backend__guide-help">
                        <p>
                          {t(
                            "Install and start Ollama, then come back and check again.",
                          )}
                        </p>
                        <a
                          className="button button--secondary"
                          href="https://ollama.com/download"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <Icon name="arrow" size={16} /> {t("Download Ollama")}
                        </a>
                      </div>
                    )}
                    {(guideLocalState === "missing-model" ||
                      (guideLocalState === "needs-attention" &&
                        guideCanDownload)) && (
                      <div className="agent-backend__guide-help">
                        <p>
                          {t(
                            "StreamerAI can ask Ollama to download the configured model (",
                          )}
                          {ollamaModel || "qwen3.5:4b"}
                          {t(
                            "). Downloads can take several minutes and use disk space.",
                          )}
                        </p>
                        <button
                          className="button button--secondary"
                          type="button"
                          onClick={() => setConfirmGuideDownload(true)}
                        >
                          {t("↓ Download model with Ollama")}
                        </button>
                      </div>
                    )}
                    {guideLocalState === "needs-attention" &&
                      guideRuntimeAvailable &&
                      guideLocalModels.length > 1 && (
                        <div className="agent-backend__guide-help">
                          <label className="field">
                            <span>{t("Try another installed model")}</span>
                            <select
                              value={guideModelCandidate}
                              onChange={(event) =>
                                setGuideModelCandidate(event.target.value)
                              }
                            >
                              {guideLocalModels.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            className="button button--secondary"
                            type="button"
                            onClick={() =>
                              void scanGuideLocal(guideModelCandidate)
                            }
                          >
                            {t("Verify model")}
                          </button>
                        </div>
                      )}
                    {guideLocalState !== "downloading" && (
                      <div className="agent-backend__guide-local-actions">
                        <button
                          className="button button--ghost agent-backend__guide-retry"
                          type="button"
                          disabled={
                            guideLocalState === "scanning" ||
                            guideConfigurationDirty
                          }
                          onClick={() => void scanGuideLocal()}
                        >
                          <GuideTarget active={false} /> {t("Check again")}
                        </button>
                        <button
                          className="button button--ghost agent-backend__guide-configuration-button"
                          type="button"
                          aria-expanded={guideConfigurationOpen}
                          aria-controls="agent-guide-local-configuration"
                          onClick={() => {
                            setGuideConfigurationOpen((open) => !open);
                            setGuideCustomOpen(false);
                            setLocalSettingsOpen(false);
                          }}
                        >
                          <svg
                            aria-hidden="true"
                            viewBox="0 0 20 20"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.7"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <circle cx="10" cy="10" r="3" />
                            <path d="M10 2.5v2M10 15.5v2M2.5 10h2m11 0h2M4.7 4.7l1.4 1.4m7.8 7.8 1.4 1.4m0-10.6-1.4 1.4m-7.8 7.8-1.4 1.4" />
                          </svg>
                          {t("Configuration")}
                        </button>
                      </div>
                    )}
                    {guideConfigurationOpen && (
                      <div
                        id="agent-guide-local-configuration"
                        className="agent-backend__settings agent-backend__guide-configuration"
                      >
                        <p className="integration-block__hint">
                          {t(
                            "Save the connection below to verify your changes.",
                          )}
                        </p>
                        {localSettingsContent(true)}
                      </div>
                    )}
                    {guideLocalState !== "ready" && !guideConfigurationOpen && (
                      <div className="agent-backend__guide-custom">
                        <button
                          className="button button--ghost"
                          type="button"
                          aria-expanded={guideCustomOpen}
                          onClick={() => setGuideCustomOpen((open) => !open)}
                        >
                          <Icon
                            name={
                              guideCustomOpen ? "chevronDown" : "chevronRight"
                            }
                            size={16}
                          />{" "}
                          {t("Use a Custom local API")}
                        </button>
                        {guideCustomOpen && (
                          <div className="agent-backend__guide-custom-fields">
                            <label className="field">
                              <span>{t("Local API URL")}</span>
                              <input
                                type="url"
                                disabled={guideCustomBusy}
                                value={customUrl}
                                onChange={(event) =>
                                  setCustomUrl(event.target.value)
                                }
                                placeholder="http://127.0.0.1:1234/v1"
                              />
                            </label>
                            <label className="field">
                              <span>{t("Model name")}</span>
                              <input
                                disabled={guideCustomBusy}
                                value={customModel}
                                onChange={(event) =>
                                  setCustomModel(event.target.value)
                                }
                                placeholder={t("Your installed model")}
                              />
                            </label>
                            <button
                              className="button button--secondary"
                              type="button"
                              disabled={
                                guideCustomBusy ||
                                !customUrl.trim() ||
                                !customModel.trim()
                              }
                              onClick={() => void verifyGuideCustom()}
                            >
                              {guideCustomBusy
                                ? t("Checking…")
                                : t("Verify Custom agent")}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
                {guideStep === 1 && guideSide === "external" && (
                  <>
                    <h4>{t("How will it connect?")}</h4>
                    <p>
                      {t(
                        "Choose API to search in StreamerAI. Choose MCP to use StreamerAI tools from your own agent.",
                      )}
                    </p>
                    <div className="agent-backend__guide-options">
                      <button
                        className={
                          guideTransport === "api" ? "is-selected" : ""
                        }
                        type="button"
                        aria-pressed={guideTransport === "api"}
                        onClick={() => setGuideTransport("api")}
                      >
                        <span
                          className="agent-backend__guide-option-icon"
                          aria-hidden="true"
                        >
                          <Icon name="bolt" />
                        </span>
                        <strong>API</strong>
                        <small>{t("Connect a hosted model provider")}</small>
                      </button>
                      <button
                        className={
                          guideTransport === "mcp" ? "is-selected" : ""
                        }
                        type="button"
                        aria-pressed={guideTransport === "mcp"}
                        onClick={() => {
                          setGuideTransport("mcp");
                          setGuideApiKey("");
                        }}
                      >
                        <span
                          className="agent-backend__guide-option-icon"
                          aria-hidden="true"
                        >
                          <Icon name="services" />
                        </span>
                        <strong>MCP</strong>
                        <small>
                          {t("Your external host calls StreamerAI tools")}
                        </small>
                      </button>
                    </div>
                    {guideTransport === "api" ? (
                      <div className="agent-backend__guide-api-fields">
                        <label className="field">
                          <span>{t("API provider")}</span>
                          <select
                            value={guideApiProvider}
                            onChange={(event) => {
                              setGuideApiProvider(
                                event.target.value as RemoteProvider,
                              );
                              setGuideApiKey("");
                              setGuideKeyInvalid(false);
                            }}
                          >
                            {remoteProviders.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label
                          className={`field agent-backend__api-key-field ${guideKeyInvalid ? "is-invalid" : ""}`}
                          ref={guideApiKeyFieldRef}
                        >
                          <span>{t("API key")}</span>
                          <input
                            ref={guideApiKeyRef}
                            type="password"
                            autoComplete="off"
                            value={guideApiKey}
                            aria-invalid={guideKeyInvalid}
                            onChange={(event) => {
                              setGuideApiKey(event.target.value);
                              setGuideKeyInvalid(false);
                              setGuideKeyError("");
                            }}
                            placeholder={
                              guideSavedKey
                                ? t("Leave blank to use saved key")
                                : t("Paste your API key")
                            }
                          />
                        </label>
                        <p
                          className={`agent-backend__guide-key-status ${guideKeyInvalid ? "is-error" : ""}`}
                          role={guideKeyInvalid ? "alert" : "status"}
                        >
                          {guideKeyError ||
                            (guideSavedKey === null
                              ? t("Checking saved key…")
                              : guideSavedKey
                                ? t(
                                    "A key is already saved for this provider. You can keep it or replace it.",
                                  )
                                : t(
                                    "Your key is saved for this profile when you apply the recommendation.",
                                  ))}
                        </p>
                      </div>
                    ) : (
                      <div className="agent-backend__guide-help">
                        <p>
                          {t(
                            "Your agent runs the model. When you apply, StreamerAI looks for Claude Code, Codex, Claude Desktop and Cursor on this server and adds its MCP server to each one it finds. You don’t need an API key here.",
                          )}
                        </p>
                      </div>
                    )}
                  </>
                )}
                {guideStep === 2 && (
                  <>
                    {(guideSide === "local" || guideTransport === "api") && (
                      <ContextSettings
                        value={contextTokens}
                        onChange={setContextTokens}
                        maximum={
                          guideSide === "local" &&
                          guideReadyProvider === "ollama"
                            ? discoveredModels?.ollama.find(
                                (item) => item.id === guideModelName,
                              )?.maxContextTokens
                            : undefined
                        }
                        effective={current?.effectiveContextTokens}
                      />
                    )}
                    <h4>
                      {guideSide === "external" && guideTransport === "api"
                        ? t("What matters most?")
                        : t("Your setup is ready")}
                    </h4>
                    {guideSide === "external" && guideTransport === "api" ? (
                      <>
                        <p>
                          {t(
                            "We’ll pick a model for you. Choose how much time it can spend thinking.",
                          )}
                        </p>
                        <div className="agent-backend__guide-options agent-backend__guide-priorities">
                          {(["speed", "balanced", "quality"] as const).map(
                            (value) => (
                              <button
                                key={value}
                                className={
                                  guidePriority === value ? "is-selected" : ""
                                }
                                type="button"
                                aria-pressed={guidePriority === value}
                                onClick={() => setGuidePriority(value)}
                              >
                                <span
                                  className="agent-backend__guide-option-icon"
                                  aria-hidden="true"
                                >
                                  <Icon
                                    name={
                                      value === "speed"
                                        ? "bolt"
                                        : value === "balanced"
                                          ? "sliders"
                                          : "sparkle"
                                    }
                                  />
                                </span>
                                <strong>
                                  {value === "speed"
                                    ? t("Speed")
                                    : value === "balanced"
                                      ? t("Balance")
                                      : t("Quality")}
                                </strong>
                                <small>
                                  {value === "speed"
                                    ? t("No reasoning, when supported")
                                    : value === "balanced"
                                      ? t("Moderate thinking")
                                      : t("More time to reason")}
                                </small>
                              </button>
                            ),
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="agent-backend__guide-summary">
                        <GuideTarget active={false} />
                        <div>
                          <strong>
                            {guideSide === "local"
                              ? `${guideReadyProvider === "custom" ? t("Custom") : "Ollama"}${guideModelName ? ` · ${guideModelName}` : ""}`
                              : t("External MCP host")}
                          </strong>
                          <p>
                            {guideSide === "local"
                              ? guideAllowedLevels.length > 1
                                ? t(
                                    "Choose from the thinking levels supported by this local model.",
                                  )
                                : t(
                                    "This local model does not offer a thinking setting.",
                                  )
                              : t(
                                  "StreamerAI adds its MCP server to the agents it finds on the server. Your agent chooses its own model and thinking level.",
                                )}
                          </p>
                          {guideSide === "local" &&
                            guideAllowedLevels.length > 1 && (
                              <label className="field">
                                <span>
                                  {t("Thinking level:")}{" "}
                                  {t(effortLabels[guideSelectedEffort])}
                                </span>
                                <input
                                  aria-label={t("Local model thinking level")}
                                  type="range"
                                  min="0"
                                  max={guideAllowedLevels.length - 1}
                                  step="1"
                                  value={guideAllowedLevels.indexOf(
                                    guideSelectedEffort,
                                  )}
                                  onChange={(event) =>
                                    setEffort(
                                      guideAllowedLevels[
                                        Number(event.target.value)
                                      ] ?? guideSelectedEffort,
                                    )
                                  }
                                />
                              </label>
                            )}
                        </div>
                      </div>
                    )}
                    {guideSide === "external" && guideTransport === "api" && (
                      <p className="agent-backend__guide-confirmation">
                        {
                          remoteProviders.find(
                            (item) => item.id === guideApiProvider,
                          )?.name
                        }{" "}
                        ·{" "}
                        {guideApiKey.trim()
                          ? t("New API key")
                          : t("Saved API key")}{" "}
                        {t("· Automatic model")}
                      </p>
                    )}
                  </>
                )}
                {error && (
                  <p className="agent-backend__error" role="alert">
                    {agentStatus(t, error)}
                  </p>
                )}
              </div>
              {!setup.pending && (
                <footer className="agent-backend__guide-actions">
                  <button
                    className="button button--ghost"
                    type="button"
                    onClick={() => setGuideOpen(false)}
                  >
                    {t("Cancel")}
                  </button>
                  <span />
                  {guideStep > 0 && (
                    <button
                      className="button button--ghost"
                      type="button"
                      onClick={() => setGuideStep((step) => step - 1)}
                    >
                      <Icon name="back" size={16} /> {t("Back")}
                    </button>
                  )}
                  {guideStep < 2 ? (
                    <button
                      className="button button--secondary"
                      type="button"
                      disabled={
                        guideStep === 1 &&
                        ((guideSide === "local" &&
                          guideLocalState !== "ready") ||
                          (guideSide === "external" &&
                            guideTransport === "api" &&
                            guideSavedKey === null &&
                            !guideApiKey.trim()))
                      }
                      onClick={nextGuide}
                    >
                      {t("Next")} <Icon name="forward" size={16} />
                    </button>
                  ) : (
                    <button
                      className="button button--secondary"
                      type="button"
                      disabled={busy || guideLocalState === "downloading"}
                      onClick={() => void applyGuide()}
                    >
                      {busy ? t("Applying…") : t("Apply recommendation")}
                    </button>
                  )}
                </footer>
              )}
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
}
