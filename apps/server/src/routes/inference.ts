import type { FastifyInstance, FastifyRequest } from "fastify";
import { AutoAgentSetup } from "../services/auto-agent.js";
import type { ManagedOllama } from "../services/managed-ollama.js";
import { SERVER_OLLAMA_ORIGIN } from "../services/ollama-setup.js";
import {
  agentFamily,
  InferenceBackendSchema,
  HarnessSettingsSchema,
  ModelKeepAliveSchema,
  type ModelKeepAlive,
  PrepareInferenceSchema,
  type HarnessSettings,
} from "@streamer-ai/contracts";
import {
  preflightOllama,
  type InferenceFetch,
} from "../integrations/ollama-preflight.js";
import type { RuntimeConfig } from "../runtime-config.js";
import {
  parseManualAgentConfig,
  type ManualAgentConfig,
} from "../integrations/manual-agent-config.js";
import type { IntegrationStateStore } from "../stores/integration-state-store.js";
import {
  parseAgentSelection,
  type AgentRouter,
} from "../integrations/agent-router.js";
import {
  REMOTE_API_NAMES,
  remoteApiSecretKey,
  type RemoteApiName,
} from "../integrations/remote-api-agent.js";
import type { SecretStore } from "../stores/secret-store.js";
import {
  fallbackCatalog,
  recommendedModel,
  REASONING_EFFORTS,
  type AgentName,
  type ReasoningEffort,
} from "../integrations/agent-model-catalog.js";

export interface InferenceRouteDependencies {
  managedOllama: ManagedOllama;
  rememberRuntime: (enabled: boolean) => void;
  builtin: import("../services/builtin-inference.js").BuiltinInference;
  readKeepAlive: (request: FastifyRequest) => ModelKeepAlive;
  saveKeepAlive: (request: FastifyRequest, value: ModelKeepAlive) => void;
  readHarness: (request: FastifyRequest) => HarnessSettings;
  saveHarness: (request: FastifyRequest, settings: HarnessSettings) => void;
  agentRouter?: AgentRouter;
  secretStore?: SecretStore;
  fetch: InferenceFetch;
  config: RuntimeConfig["inference"];
  configForProfile?: (profileId: string) => RuntimeConfig["inference"];
  profileExists?: (profileId: string) => boolean;
  integrationStateStore: IntegrationStateStore;
  now: () => Date;
  isManualAgent: (profileId: string) => boolean;
  saveManualAgent: (selection: ManualAgentConfig, profileId: string) => void;
}

function requestProfileId(value: unknown): string {
  return typeof value === "string" && value.length > 0 && value.length <= 120
    ? value
    : "default";
}

export function registerInferenceRoutes(
  app: FastifyInstance,
  dependencies: InferenceRouteDependencies,
): void {
  const router = dependencies.agentRouter;
  const automatic = new AutoAgentSetup({
    builtin: dependencies.builtin,
    ollama: dependencies.managedOllama,
    checkOllama: async (profile, model, signal) => {
      const result = await preflightOllama({
        fetch: (url, opts) =>
          dependencies.fetch(url, {
            ...opts,
            redirect: "manual",
            signal: AbortSignal.any([signal, opts.signal]),
          }),
        config: {
          ...(dependencies.configForProfile?.(profile) ?? dependencies.config),
          baseUrl: SERVER_OLLAMA_ORIGIN,
          model,
          contextTokens: 4096,
        },
        now: dependencies.now,
      });
      return result.ok;
    },
    checkCustom: async (profile) =>
      router && (await router.verifyCustom(profile))
        ? (router.customConfig(profile)?.model ?? null)
        : null,
    activate: async (profile, provider, model, automatic) => {
      if (!router || dependencies.profileExists?.(profile) === false)
        throw Error("Profile unavailable");
      if (provider === "ollama") {
        const checkedAt = dependencies.now().toISOString();
        await dependencies.integrationStateStore.set(
          {
            integrationId: "ollama",
            status: "connected",
            configured: true,
            checkedAt,
            updatedAt: checkedAt,
          },
          profile,
        );
        dependencies.saveManualAgent(
          { baseUrl: SERVER_OLLAMA_ORIGIN, model },
          profile,
        );
        router.clearLocalModelCache();
      }
      await router.select(profile, {
        mode: "api",
        automatic,
        provider,
        model,
        reasoningEffort: "none",
        contextTokens: 4096,
      });
      dependencies.rememberRuntime(
        provider === "ollama" && dependencies.managedOllama.owned,
      );
    },
  });
  app.addHook("onClose", () => automatic.close());
  app.post("/api/v1/admin/inference/auto", async (request, reply) => {
    const body = request.body as
      | {
          profileId?: unknown;
          model?: unknown;
          provider?: unknown;
          backend?: unknown;
        }
      | undefined;
    if (
      !body ||
      typeof body.profileId !== "string" ||
      !body.profileId ||
      dependencies.profileExists?.(body.profileId) === false
    )
      return reply.code(404).send({
        error: { code: "PROFILE_NOT_FOUND", message: "Select a profile." },
      });
    const family =
      typeof body.model === "string" ? agentFamily(body.model) : undefined;
    const provider = body.provider;
    const choice =
      family && (provider === "builtin" || provider === "ollama")
        ? ({ family, provider } as const)
        : undefined;
    const backend = InferenceBackendSchema.optional().safeParse(body.backend);
    if (
      !backend.success ||
      (backend.data && provider === "ollama") ||
      ((body.model !== undefined || provider !== undefined) && !choice)
    )
      return reply.code(400).send({
        error: {
          code: "INVALID_INFERENCE",
          message: "Choose a supported local model.",
        },
      });
    try {
      return reply
        .code(202)
        .send(automatic.start(body.profileId, choice, backend.data));
    } catch {
      return reply.code(409).send({
        error: {
          code: "INFERENCE_BUSY",
          message: "Wait for the other model setup to finish.",
        },
      });
    }
  });
  app.post("/api/v1/admin/inference/auto/confirm", async (request, reply) => {
    const body = request.body as
      { id?: unknown; accepted?: unknown } | undefined;
    if (typeof body?.id !== "string" || typeof body.accepted !== "boolean")
      return reply.code(400).send({
        error: {
          code: "INVALID_CONFIRMATION",
          message: "Choose whether to allow this download.",
        },
      });
    if (!automatic.respond(body.id, body.accepted))
      return reply.code(409).send({
        error: {
          code: "CONFIRMATION_EXPIRED",
          message: "This confirmation is no longer active. Check setup status.",
        },
      });
    return { ok: true };
  });
  let recommending = false;
  app.post("/api/v1/admin/inference/recommend", async (request, reply) => {
    const provider = (request.body as { provider?: unknown } | undefined)
      ?.provider;
    if (!router || (provider !== "codex" && provider !== "claude"))
      return reply.code(400).send({
        error: {
          code: "INVALID_AGENT_SELECTION",
          message: "Choose Codex or Claude Code.",
        },
      });
    if (recommending)
      return reply.code(409).send({
        error: {
          code: "INFERENCE_BUSY",
          message: "A recommendation is already in progress.",
        },
      });
    recommending = true;
    try {
      return await router.recommendCli(provider);
    } catch {
      return reply.code(409).send({
        error: {
          code: "AGENT_RECOMMENDATION_FAILED",
          message:
            "Could not verify a recommendation. Check CLI sign-in and model access on the server.",
        },
      });
    } finally {
      recommending = false;
    }
  });
  app.get("/api/v1/admin/inference", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const refresh = (request.query as { refresh?: string }).refresh === "1";
    return {
      ...(await dependencies.builtin.status(refresh)),
      auto: automatic.status,
    };
  });
  app.get("/api/v1/admin/inference/keep-alive", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return dependencies.readKeepAlive(request);
  });
  app.put("/api/v1/admin/inference/keep-alive", async (request, reply) => {
    const parsed = ModelKeepAliveSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({
        error: {
          code: "INVALID_MODEL_KEEP_ALIVE",
          message: "Choose a supported idle time in minutes.",
        },
      });
    dependencies.saveKeepAlive(request, parsed.data);
    return parsed.data;
  });
  app.post("/api/v1/admin/inference/prepare", async (request, reply) => {
    const parsed = PrepareInferenceSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({
        error: {
          code: "INVALID_INFERENCE",
          message: "Select a local model and backend.",
        },
      });
    try {
      if (automatic.busy) throw Error("Busy");
      return reply
        .code(202)
        .send(await dependencies.builtin.prepare(parsed.data));
    } catch (error) {
      const busy = error instanceof Error && error.message === "Busy";
      if (error instanceof Error && error.message === "Download changed")
        return reply.code(409).send({
          error: {
            code: "DOWNLOAD_CHANGED",
            message:
              "Required downloads changed. Refresh the model list and try again.",
          },
        });
      return reply.code(busy ? 409 : 400).send({
        error: {
          code: busy ? "INFERENCE_BUSY" : "INVALID_INFERENCE",
          message: busy
            ? "Wait for active requests or installation to finish."
            : "Unknown model or unsupported backend.",
        },
      });
    }
  });
  app.delete("/api/v1/admin/inference/prepare", async () => {
    automatic.cancel();
    dependencies.builtin.cancel();
    return dependencies.builtin.status();
  });
  app.get("/api/v1/admin/harness", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return dependencies.readHarness(request);
  });
  app.put("/api/v1/admin/harness", async (request, reply) => {
    const parsed = HarnessSettingsSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({
        error: {
          code: "INVALID_HARNESS_SETTINGS",
          message: "Provide all harness options as booleans.",
        },
      });
    dependencies.saveHarness(request, parsed.data);
    return parsed.data;
  });

  app.get("/api/v1/inference/models", async (request, reply) => {
    const query = request.query as {
      refresh?: string;
      profileId?: unknown;
      provider?: unknown;
      reasoningEffort?: unknown;
    };
    const profileId = requestProfileId(query.profileId);
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    const provider = query.provider;
    if (
      typeof provider !== "string" ||
      ![
        "builtin",
        "ollama",
        "custom",
        "codex",
        "claude",
        ...REMOTE_API_NAMES,
      ].includes(provider)
    )
      return reply.code(400).send({
        error: {
          code: "INVALID_AGENT_PROVIDER",
          message: "Choose a supported agent provider.",
        },
      });
    const effort = query.reasoningEffort ?? "low";
    if (!REASONING_EFFORTS.includes(effort as ReasoningEffort))
      return reply.code(400).send({
        error: {
          code: "INVALID_REASONING_EFFORT",
          message: "Choose a supported thinking level.",
        },
      });
    const catalog =
      (await dependencies.agentRouter?.models(
        provider as AgentName,
        profileId,
        query.refresh === "1",
      )) ??
      fallbackCatalog(provider as AgentName, "Agent router is unavailable.");
    return {
      ...catalog,
      ...(provider === "ollama"
        ? {
            ollamaConnected:
              (
                await dependencies.integrationStateStore.get(
                  "ollama",
                  profileId,
                )
              )?.configured === true,
          }
        : {}),
      recommendedModel:
        provider === "builtin"
          ? catalog.recommendedModel
          : (recommendedModel(
              provider as AgentName,
              catalog.models,
              effort as ReasoningEffort,
            ) ?? catalog.recommendedModel),
    };
  });

  app.get("/api/v1/inference/local-providers", async (request, reply) => {
    const profileId = requestProfileId(
      (request.query as { profileId?: unknown }).profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    if (!dependencies.agentRouter)
      return reply.code(503).send({
        error: {
          code: "AGENT_ROUTER_UNAVAILABLE",
          message: "Local agent discovery is unavailable.",
        },
      });
    dependencies.agentRouter.clearLocalModelCache(profileId);
    return {
      providers: await dependencies.agentRouter.localProviderStatus(profileId),
    };
  });

  app.get("/api/v1/inference/custom", async (request, reply) => {
    const profileId = requestProfileId(
      (request.query as { profileId?: unknown }).profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    const config = dependencies.agentRouter?.customConfig(profileId) ?? null;
    return {
      configured: config !== null,
      baseUrl: config?.baseUrl ?? "",
      model: config?.model ?? "",
    };
  });

  app.put("/api/v1/inference/custom", async (request, reply) => {
    const input = request.body as Record<string, unknown> | undefined;
    const profileId = requestProfileId(input?.profileId);
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    if (!dependencies.agentRouter)
      return reply.code(503).send({
        error: {
          code: "AGENT_ROUTER_UNAVAILABLE",
          message: "Custom local agent is unavailable.",
        },
      });
    try {
      const config = dependencies.agentRouter.saveCustomConfig(
        profileId,
        input,
      );
      return { configured: true, ...config };
    } catch (error) {
      return reply.code(400).send({
        error: {
          code: "CUSTOM_AGENT_ADDRESS_INVALID",
          message:
            error instanceof Error
              ? error.message
              : "Enter a valid local API address and model.",
        },
      });
    }
  });

  app.post("/api/v1/inference/custom/verify", async (request, reply) => {
    const input = request.body as Record<string, unknown> | undefined;
    const profileId = requestProfileId(input?.profileId);
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    try {
      const candidate =
        input && ("baseUrl" in input || "model" in input) ? input : undefined;
      return {
        ok:
          (await dependencies.agentRouter?.verifyCustom(
            profileId,
            candidate,
          )) ?? false,
      };
    } catch (error) {
      return reply.code(400).send({
        error: {
          code: "CUSTOM_AGENT_ADDRESS_INVALID",
          message:
            error instanceof Error
              ? error.message
              : "Enter a valid local API address and model.",
        },
      });
    }
  });

  app.get("/api/v1/inference/agent", async (request, reply) => {
    const profileId = requestProfileId(
      (request.query as { profileId?: unknown }).profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    const config =
      dependencies.configForProfile?.(profileId) ?? dependencies.config;
    const selection = dependencies.agentRouter?.selection(profileId);
    const ollamaSelected =
      !selection ||
      (selection.mode === "api" && selection.provider === "ollama");
    return {
      runtime: ollamaSelected
        ? "Ollama"
        : selection.provider === "builtin"
          ? "StreamerAI Inference"
          : selection.provider,
      model: ollamaSelected
        ? config.model
        : (selection.model ?? selection.provider),
      baseUrl: ollamaSelected ? config.baseUrl : null,
      manual: ollamaSelected && dependencies.isManualAgent(profileId),
      selection,
    };
  });

  app.get("/api/v1/inference/agent/ollama-config", async (request, reply) => {
    const profileId = requestProfileId(
      (request.query as { profileId?: unknown }).profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    const config =
      dependencies.configForProfile?.(profileId) ?? dependencies.config;
    return { model: config.model, baseUrl: config.baseUrl };
  });

  app.get("/api/v1/inference/selection", async (request, reply) => {
    const profileId = requestProfileId(
      (request.query as { profileId?: unknown }).profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    const status = await (dependencies.agentRouter?.status(profileId) ?? {
      mode: "api",
      provider: "ollama",
      available: true,
      code: "CONFIGURED",
    });
    return {
      ...status,
      effectiveContextTokens: dependencies.agentRouter?.contextTokens(
        profileId,
        status.provider === "ollama"
          ? (dependencies.configForProfile?.(profileId) ?? dependencies.config)
              .contextTokens
          : 8192,
      ),
    };
  });

  app.put("/api/v1/inference/selection", async (request, reply) => {
    if (automatic.busy)
      return reply.code(409).send({
        error: {
          code: "INFERENCE_BUSY",
          message: "Cancel Auto before switching agents.",
        },
      });
    const input = request.body as
      | {
          profileId?: unknown;
          mode?: unknown;
          provider?: unknown;
          model?: unknown;
          reasoningEffort?: unknown;
          contextTokens?: unknown;
          automatic?: unknown;
        }
      | undefined;
    const profileId = requestProfileId(input?.profileId);
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    if (!dependencies.agentRouter)
      return reply.code(503).send({
        error: {
          code: "AGENT_ROUTER_UNAVAILABLE",
          message: "Agent selection is unavailable.",
        },
      });
    let selection;
    try {
      selection = parseAgentSelection(input);
      await dependencies.agentRouter.select(profileId, selection);
      dependencies.rememberRuntime(
        selection.provider === "ollama" &&
          selection.mode === "api" &&
          dependencies.managedOllama.owned,
      );
    } catch (error) {
      return reply.code(400).send({
        error: {
          code: "INVALID_AGENT_SELECTION",
          message:
            error instanceof Error
              ? error.message
              : "Choose a valid agent and model.",
        },
      });
    }
    request.log.info(
      {
        code: "AGENT_SELECTION_CHANGED",
        profileId,
        mode: selection.mode,
        provider: selection.provider,
        contextTokens: selection.contextTokens ?? null,
      },
      "Selected agent backend changed",
    );
    const status = await dependencies.agentRouter.status(profileId);
    return {
      ...status,
      effectiveContextTokens: dependencies.agentRouter.contextTokens(
        profileId,
        status.provider === "ollama"
          ? (dependencies.configForProfile?.(profileId) ?? dependencies.config)
              .contextTokens
          : 8192,
      ),
    };
  });

  app.put("/api/v1/inference/api-credential", async (request, reply) => {
    const input = request.body as
      { profileId?: unknown; provider?: unknown; apiKey?: unknown } | undefined;
    const profileId = requestProfileId(input?.profileId);
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    if (!dependencies.secretStore)
      return reply.code(503).send({
        error: {
          code: "SECRET_STORE_UNAVAILABLE",
          message: "Credential storage is unavailable.",
        },
      });
    if (
      !REMOTE_API_NAMES.includes(input?.provider as RemoteApiName) ||
      typeof input?.apiKey !== "string" ||
      input.apiKey.trim().length < 8 ||
      input.apiKey.length > 2048
    )
      return reply.code(400).send({
        error: {
          code: "INVALID_API_CREDENTIAL",
          message: "Choose a supported API provider and enter a valid API key.",
        },
      });
    await dependencies.secretStore.set(
      remoteApiSecretKey(profileId, input.provider as RemoteApiName),
      input.apiKey.trim(),
    );
    dependencies.agentRouter?.clearModelCache(
      input.provider as RemoteApiName,
      profileId,
    );
    request.log.info(
      {
        code: "AGENT_API_CREDENTIAL_SAVED",
        profileId,
        provider: input.provider,
      },
      "Agent API credential saved",
    );
    return { provider: input.provider, configured: true };
  });

  app.get("/api/v1/inference/api-credential", async (request, reply) => {
    const query = request.query as { profileId?: unknown; provider?: unknown };
    const profileId = requestProfileId(query.profileId);
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    if (
      !dependencies.secretStore ||
      !REMOTE_API_NAMES.includes(query.provider as RemoteApiName)
    )
      return reply.code(400).send({
        error: {
          code: "INVALID_API_PROVIDER",
          message: "Choose a supported API provider.",
        },
      });
    return {
      provider: query.provider,
      configured: await dependencies.secretStore.has(
        remoteApiSecretKey(profileId, query.provider as RemoteApiName),
      ),
    };
  });

  app.delete("/api/v1/inference/api-credential", async (request, reply) => {
    const input = request.body as
      { profileId?: unknown; provider?: unknown } | undefined;
    const profileId = requestProfileId(input?.profileId);
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    if (
      !dependencies.secretStore ||
      !REMOTE_API_NAMES.includes(input?.provider as RemoteApiName)
    )
      return reply.code(400).send({
        error: {
          code: "INVALID_API_PROVIDER",
          message: "Choose a supported API provider.",
        },
      });
    await dependencies.secretStore.delete(
      remoteApiSecretKey(profileId, input!.provider as RemoteApiName),
    );
    dependencies.agentRouter?.clearModelCache(
      input!.provider as RemoteApiName,
      profileId,
    );
    return { provider: input!.provider, configured: false };
  });

  app.post("/api/v1/inference/agent/verify", async (request, reply) => {
    const input = request.body as
      { profileId?: unknown; model?: unknown } | undefined;
    const profileId = requestProfileId(input?.profileId);
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    if (
      typeof input?.model !== "string" ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(input.model)
    )
      return reply.code(400).send({
        error: {
          code: "INVALID_AGENT_MODEL",
          message: "Choose a valid installed Ollama model.",
        },
      });
    const config =
      dependencies.configForProfile?.(profileId) ?? dependencies.config;
    const result = await preflightOllama({
      fetch: dependencies.fetch,
      config: { ...config, model: input.model },
      now: dependencies.now,
    });
    return { ok: result.ok, model: input.model, message: result.message };
  });

  app.post("/api/v1/inference/agent/connect", async (request, reply) => {
    const profileId = requestProfileId(
      (request.body as { profileId?: unknown } | undefined)?.profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    let selection: ManualAgentConfig;
    try {
      selection = parseManualAgentConfig(request.body);
    } catch {
      return reply.code(400).send({
        error: {
          code: "LOCAL_AGENT_ADDRESS_INVALID",
          message:
            "Enter a valid local or private Ollama API address and model.",
        },
      });
    }
    const result = await preflightOllama({
      fetch: dependencies.fetch,
      config: {
        ...(dependencies.configForProfile?.(profileId) ?? dependencies.config),
        ...selection,
      },
      now: dependencies.now,
    });
    if (!result.ok) return result;
    dependencies.saveManualAgent(selection, profileId);
    dependencies.agentRouter?.clearLocalModelCache();
    await dependencies.integrationStateStore.set(
      {
        integrationId: "ollama",
        status: "connected",
        configured: true,
        checkedAt: result.checkedAt,
        updatedAt: result.checkedAt,
      },
      profileId,
    );
    return {
      ...result,
      baseUrl: selection.baseUrl,
      manual: true,
    };
  });

  app.post("/api/v1/inference/agent/pull", async (request, reply) => {
    const profileId = requestProfileId(
      (request.body as { profileId?: unknown } | undefined)?.profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });

    // The model and endpoint come only from the profile's validated Ollama
    // configuration. The browser cannot use this route to pull arbitrary IDs
    // or make the server send a request to an arbitrary address.
    const config =
      dependencies.configForProfile?.(profileId) ?? dependencies.config;
    const expectedModel = (
      request.body as { expectedModel?: unknown } | undefined
    )?.expectedModel;
    if (expectedModel !== undefined && expectedModel !== config.model)
      return reply.code(409).send({
        error: {
          code: "DOWNLOAD_CHANGED",
          message:
            "The configured Ollama model changed. Scan again before downloading.",
        },
      });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10 * 60_000);
    try {
      const response = await dependencies.fetch(`${config.baseUrl}/api/pull`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ model: config.model, stream: false }),
        signal: controller.signal,
        redirect: "manual",
      });
      if (!response.ok)
        return reply.code(502).send({
          error: {
            code: "OLLAMA_PULL_FAILED",
            message: "Ollama could not download the model.",
          },
        });
      const body: unknown = await response.json();
      if (
        typeof body !== "object" ||
        body === null ||
        !("status" in body) ||
        body.status !== "success"
      )
        return reply.code(502).send({
          error: {
            code: "OLLAMA_PULL_FAILED",
            message: "Ollama did not confirm the model download.",
          },
        });
      dependencies.agentRouter?.clearLocalModelCache(profileId);
      request.log.info(
        { code: "OLLAMA_MODEL_PULLED", profileId, model: config.model },
        "Ollama model downloaded",
      );
      return { ok: true, model: config.model };
    } catch (cause) {
      request.log.warn(
        { code: "OLLAMA_PULL_FAILED", profileId, err: cause },
        "Ollama model download failed",
      );
      return reply.code(controller.signal.aborted ? 504 : 502).send({
        error: {
          code: "OLLAMA_PULL_FAILED",
          message: controller.signal.aborted
            ? "Ollama model download timed out."
            : "Ollama model download failed.",
        },
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  app.post("/api/v1/inference/discover", async (request, reply) => {
    const profileId = requestProfileId(
      (request.body as { profileId?: unknown } | undefined)?.profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    const config =
      dependencies.configForProfile?.(profileId) ?? dependencies.config;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3_000);
    try {
      const response = await dependencies.fetch(`${config.baseUrl}/api/tags`, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: controller.signal,
        redirect: "manual",
      });
      if (!response.ok) return { availableIds: [], runtimeAvailable: false };
      const body: unknown = await response.json();
      if (
        typeof body !== "object" ||
        body === null ||
        !("models" in body) ||
        !Array.isArray(body.models)
      ) {
        return { availableIds: [], runtimeAvailable: false };
      }
      const available = body.models.some(
        (model: unknown) =>
          typeof model === "object" &&
          model !== null &&
          (("name" in model && model.name === config.model) ||
            ("model" in model && model.model === config.model)),
      );
      return {
        availableIds: available ? ["ollama"] : [],
        runtimeAvailable: true,
      };
    } catch {
      return { availableIds: [], runtimeAvailable: false };
    } finally {
      clearTimeout(timeout);
    }
  });

  app.get("/api/v1/inference/residency", async (request) => {
    const profileId = requestProfileId(
      (request.query as { profileId?: unknown }).profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return { state: "unknown", checkedAt: dependencies.now().toISOString() };
    const selection = dependencies.agentRouter?.selection(profileId);
    if (selection?.provider === "builtin") {
      const model =
        selection.model ?? dependencies.builtin.catalog().recommendedModel;
      return {
        state:
          model && model === dependencies.builtin.running
            ? "loaded"
            : "unloaded",
        checkedAt: dependencies.now().toISOString(),
      };
    }
    const config =
      dependencies.configForProfile?.(profileId) ?? dependencies.config;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1_500);
    let state: "loaded" | "unloaded" | "unknown" = "unknown";
    try {
      const response = await dependencies.fetch(`${config.baseUrl}/api/ps`, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: controller.signal,
        redirect: "manual",
      });
      if (response.ok) {
        const body: unknown = await response.json();
        if (
          typeof body === "object" &&
          body !== null &&
          "models" in body &&
          Array.isArray(body.models)
        ) {
          state = body.models.some(
            (model: unknown) =>
              typeof model === "object" &&
              model !== null &&
              (("name" in model && model.name === config.model) ||
                ("model" in model && model.model === config.model)),
          )
            ? "loaded"
            : "unloaded";
        }
      }
    } catch {
      // An unavailable runtime is not proof that the model is cold.
    } finally {
      clearTimeout(timeout);
    }
    if (
      state === "unloaded" &&
      (request.query as { record?: string }).record === "true"
    ) {
      request.log.info(
        { model: config.model },
        "Local agent is not resident; waiting for Ollama to load it",
      );
    }
    return { state, checkedAt: dependencies.now().toISOString() };
  });

  app.post("/api/v1/inference/detect", async (request, reply) => {
    const profileId = requestProfileId(
      (request.body as { profileId?: unknown } | undefined)?.profileId,
    );
    if (dependencies.profileExists && !dependencies.profileExists(profileId))
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    const result = await preflightOllama({
      fetch: dependencies.fetch,
      config: dependencies.configForProfile?.(profileId) ?? dependencies.config,
      now: dependencies.now,
    });
    await dependencies.integrationStateStore.set(
      {
        integrationId: "ollama",
        status:
          result.state === "READY" || result.state === "DEGRADED"
            ? "connected"
            : result.state === "OFFLINE" || result.state === "OOM"
              ? "unavailable"
              : "action_required",
        configured: result.ok,
        checkedAt: result.checkedAt,
        updatedAt: result.checkedAt,
      },
      profileId,
    );
    return result;
  });
}
