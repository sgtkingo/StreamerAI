import { subtitleLookupSettings } from "../services/local-subtitles.js";
import { uiLocale } from "./ui-locale.js";
import {
  AppearancePreferencesSchema,
  DEFAULT_APPEARANCE_PREFERENCES,
  INTEGRATION_DESCRIPTORS,
  type ProviderDescriptor,
  type IntegrationDescriptor,
} from "@streamer-ai/contracts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { StreamerDatabase } from "@streamer-ai/database";
import {
  integrationCatalogItem,
  providerIntegrationDescriptor,
} from "../integrations/catalog.js";
import { TMDB_READ_TOKEN_SECRET_KEY } from "../integrations/tmdb-client.js";
import { WEBSHARE_WST_SECRET_KEY } from "../stores/account-integrations.js";
import type { IntegrationStateStore } from "../stores/integration-state-store.js";
import type { SecretStore } from "../stores/secret-store.js";
import { profileSecretKey } from "../stores/secret-store.js";

export interface SystemRouteDependencies {
  accountSyncState?: (request: FastifyRequest) => {
    linked: boolean;
    configured: boolean;
    status: "idle" | "pending" | "syncing" | "error";
  };
  agentStatus?: (profileId: string) => Promise<{
    configured: boolean;
    status: string;
    checkedAt: string | null;
    provider: string;
  }>;
  providerDescriptors?: readonly ProviderDescriptor[];
  isManaged?: (id: string) => boolean;
  isInstalled?: (id: string) => boolean;
  managedMedia?: (
    id: string,
    profileId: string,
  ) => "active" | "disabled" | undefined;
  secretStore: SecretStore;
  integrationStateStore: IntegrationStateStore;
  database: StreamerDatabase;
  now: () => Date;
}

async function getTmdbStatus(
  dependencies: SystemRouteDependencies,
  profileId: string,
) {
  const [hasSecret, state] = await Promise.all([
    dependencies.secretStore.has(
      profileSecretKey(profileId, TMDB_READ_TOKEN_SECRET_KEY),
    ),
    dependencies.integrationStateStore.get("tmdb", profileId),
  ]);
  const configured = hasSecret && state?.configured === true;

  return {
    configured,
    status: configured
      ? ("connected" as const)
      : state?.configured === true
        ? ("action_required" as const)
        : (state?.status ?? "not_configured"),
  } as const;
}

async function getOllamaStatus(
  dependencies: SystemRouteDependencies,
  profileId: string,
) {
  const state = await dependencies.integrationStateStore.get(
    "ollama",
    profileId,
  );
  return {
    configured: state?.configured === true,
    status: state?.status ?? "not_configured",
    checkedAt: state?.checkedAt ?? null,
  } as const;
}

async function getWebshareStatus(
  dependencies: SystemRouteDependencies,
  profileId: string,
) {
  const [hasSecret, state] = await Promise.all([
    dependencies.secretStore.has(
      profileSecretKey(profileId, WEBSHARE_WST_SECRET_KEY),
    ),
    dependencies.integrationStateStore.get("webshare", profileId),
  ]);
  const configured = hasSecret && state?.configured === true;
  return {
    configured,
    status: configured
      ? ("connected" as const)
      : state?.configured === true
        ? ("action_required" as const)
        : (state?.status ?? "not_configured"),
    checkedAt: state?.checkedAt ?? null,
  } as const;
}

export function registerSystemRoutes(
  app: FastifyInstance,
  dependencies: SystemRouteDependencies,
): void {
  app.get("/api/v1/health/live", async () => ({
    status: "ok",
    service: "streamer-ai-server",
    timestamp: dependencies.now().toISOString(),
  }));

  app.get("/api/v1/health/ready", async (_request, reply) => {
    const checks = await Promise.allSettled([
      dependencies.secretStore.isReady(),
      dependencies.integrationStateStore.isReady(),
      Promise.resolve().then(() => {
        dependencies.database.profiles.count();
        return true;
      }),
    ]);
    const ready = checks.every(
      (check) => check.status === "fulfilled" && check.value,
    );

    return reply.code(ready ? 200 : 503).send({
      status: ready ? "ready" : "not_ready",
      checks: {
        secretStore:
          checks[0]?.status === "fulfilled" && checks[0].value
            ? "ready"
            : "unavailable",
        integrationStateStore:
          checks[1]?.status === "fulfilled" && checks[1].value
            ? "ready"
            : "unavailable",
        database:
          checks[2]?.status === "fulfilled" && checks[2].value
            ? "ready"
            : "unavailable",
      },
      timestamp: dependencies.now().toISOString(),
    });
  });

  app.get("/api/v1/setup/status", async (request, reply) => {
    const requestedProfileId = (request.query as { profileId?: unknown })
      .profileId;
    const profileId =
      typeof requestedProfileId === "string" && requestedProfileId.length <= 120
        ? requestedProfileId
        : "default";
    if (dependencies.database.profiles.get(profileId) === null)
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    const [tmdb, webshare, ollama, states] = await Promise.all([
      getTmdbStatus(dependencies, profileId),
      getWebshareStatus(dependencies, profileId),
      getOllamaStatus(dependencies, profileId),
      dependencies.integrationStateStore.list(profileId),
    ]);
    const selectedAgent = dependencies.agentStatus
      ? await dependencies.agentStatus(profileId)
      : ollama;
    const connectedIds = new Set(
      states
        .filter((state) => state.configured)
        .map((state) => state.integrationId),
    );
    const metadataAvailable =
      tmdb.configured ||
      (dependencies.providerDescriptors ?? []).some(
        (provider) =>
          provider.family === "metadata" &&
          provider.id !== "tmdb" &&
          (connectedIds.has(provider.id) ||
            dependencies.isManaged?.(provider.id)),
      );
    const playbackAvailable =
      webshare.configured ||
      (dependencies.providerDescriptors ?? []).some(
        (provider) =>
          provider.family === "media" &&
          provider.id !== "webshare" &&
          connectedIds.has(provider.id),
      );
    const profile = dependencies.database.profiles.get(profileId);
    const completionRecorded =
      profile?.preferences.onboardingComplete === true ||
      (profileId === "default" &&
        dependencies.database.settings.get<boolean>("setup.completed") ===
          true);
    const localAiEnabled =
      profile?.preferences.localAiEnabled === true ||
      (profileId === "default" &&
        dependencies.database.settings.get<boolean>("setup.localAiEnabled") ===
          true);
    const complete = completionRecorded;
    const requiredSteps = [
      ...(!complete ? ["complete_profile"] : []),
      ...(!metadataAvailable ? ["connect_metadata"] : []),
      ...(!playbackAvailable ? ["connect_media"] : []),
      ...(localAiEnabled && !selectedAgent.configured
        ? ["configure_local_ai"]
        : []),
    ];
    const durable =
      dependencies.secretStore.isPersistent &&
      dependencies.secretStore.capabilities.encryptedAtRest &&
      dependencies.integrationStateStore.isPersistent;
    const warnings = durable
      ? []
      : [
          {
            code: "VOLATILE_PLAINTEXT_SECRET_STORAGE",
            message:
              "Development credentials are kept in process memory, are not encrypted at rest, and are lost on restart.",
          },
        ];

    return {
      status: !complete
        ? "needs_setup"
        : requiredSteps.length === 0
          ? "ready"
          : "degraded",
      complete,
      requiredSteps,
      profile:
        profile === null
          ? null
          : {
              id: profile.id,
              name: profile.name,
              locale: profile.locale,
              preferences: Array.isArray(profile.preferences.genres)
                ? profile.preferences.genres.filter(
                    (value): value is string => typeof value === "string",
                  )
                : [],
              appearance: AppearancePreferencesSchema.catch(
                DEFAULT_APPEARANCE_PREFERENCES,
              ).parse(profile.preferences.appearance),
            },
      integrations: {
        tmdb,
        webshare,
        localAi: {
          enabled: localAiEnabled,
          ...selectedAgent,
        },
      },
      capabilities: {
        metadata: metadataAvailable,
        playback: playbackAvailable,
      },
      storage: {
        persistence: durable ? "persistent" : "mixed",
        durable,
        secrets: dependencies.secretStore.capabilities,
        integrationState: dependencies.integrationStateStore.persistence,
      },
      warnings,
    };
  });

  app.get("/api/v1/integrations", async (request, reply) => {
    const locale = uiLocale(request, reply);
    const requestedProfileId = (request.query as { profileId?: unknown })
      .profileId;
    const profileId =
      typeof requestedProfileId === "string" && requestedProfileId.length <= 120
        ? requestedProfileId
        : "default";
    if (dependencies.database.profiles.get(profileId) === null)
      return reply.code(404).send({
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "This profile is not available.",
        },
      });
    const tmdb = await getTmdbStatus(dependencies, profileId);
    const accountSync = dependencies.accountSyncState?.(request);
    const states = await dependencies.integrationStateStore.list(profileId);
    const byId = new Map(states.map((state) => [state.integrationId, state]));
    const descriptors = new Map<string, IntegrationDescriptor>(
      Object.values(INTEGRATION_DESCRIPTORS).map((descriptor) => [
        descriptor.id,
        descriptor,
      ]),
    );
    for (const provider of dependencies.providerDescriptors ?? []) {
      if (dependencies.isManaged?.(provider.id)) {
        descriptors.set(provider.id, providerIntegrationDescriptor(provider));
        continue;
      }
      const builtIn = descriptors.get(provider.id);
      descriptors.set(
        provider.id,
        builtIn?.planned
          ? {
              ...builtIn,
              planned: false,
              automatedChecks: provider.supportsRecheck,
            }
          : (builtIn ?? providerIntegrationDescriptor(provider)),
      );
    }

    return {
      persistence:
        dependencies.secretStore.persistence === "memory" ||
        dependencies.integrationStateStore.persistence === "memory"
          ? "memory"
          : "persistent",
      items: [...descriptors.values()]
        .filter(
          (descriptor) =>
            dependencies.isInstalled?.(descriptor.id) !== false ||
            dependencies.managedMedia?.(descriptor.id, profileId) ===
              "disabled",
        )
        .map((descriptor) => {
          if (dependencies.isManaged?.(descriptor.id)) {
            return {
              ...integrationCatalogItem(descriptor, "connected", true, locale),
              managed: true,
            };
          }
          if (descriptor.id === "local-subtitles") {
            const enabled = subtitleLookupSettings(dependencies.database).local;
            return {
              ...integrationCatalogItem(
                descriptor,
                enabled ? "connected" : "not_configured",
                enabled,
                locale,
              ),
              selected: true,
            };
          }
          if (descriptor.id === "cloudflare-sync") {
            const configured = accountSync?.configured === true;
            const status =
              accountSync?.status === "error"
                ? "unavailable"
                : configured
                  ? "connected"
                  : accountSync?.linked
                    ? "action_required"
                    : "not_configured";
            return {
              ...integrationCatalogItem(descriptor, status, configured, locale),
              selected: accountSync?.linked === true,
            };
          }
          const state = byId.get(descriptor.id);
          const media = dependencies.managedMedia?.(descriptor.id, profileId);
          if (media === "disabled")
            return {
              ...integrationCatalogItem(descriptor, "connected", true, locale),
              managed: true,
              disabled: true,
            };
          const status =
            descriptor.id === "tmdb"
              ? tmdb.status
              : (state?.status ?? "not_configured");
          const configured =
            descriptor.id === "tmdb"
              ? tmdb.configured
              : state?.configured === true;
          const item = integrationCatalogItem(
            descriptor,
            status,
            configured,
            locale,
          );
          return media ? { ...item, managed: true } : item;
        }),
    };
  });

  app.put(
    "/api/v1/integrations/:integrationId/selection",
    async (request, reply) => {
      const params = request.params as { integrationId?: unknown };
      const body = request.body as {
        selected?: unknown;
        profileId?: unknown;
      } | null;
      if (
        typeof params.integrationId !== "string" ||
        typeof body?.selected !== "boolean"
      ) {
        return reply.code(400).send({
          error: {
            code: "INVALID_REQUEST",
            message: "Choose a valid integration selection.",
          },
        });
      }
      const descriptor =
        INTEGRATION_DESCRIPTORS[
          params.integrationId as keyof typeof INTEGRATION_DESCRIPTORS
        ];
      if (
        !descriptor ||
        descriptor.planned !== true ||
        dependencies.providerDescriptors?.some(
          (provider) => provider.id === descriptor.id,
        )
      ) {
        return reply.code(404).send({
          error: {
            code: "INTEGRATION_NOT_FOUND",
            message: "This planned integration is unavailable.",
          },
        });
      }
      const profileId =
        typeof body.profileId === "string" ? body.profileId : "default";
      if (dependencies.database.profiles.get(profileId) === null)
        return reply.code(404).send({
          error: {
            code: "PROFILE_NOT_FOUND",
            message: "This profile is not available.",
          },
        });
      if (body.selected) {
        await dependencies.integrationStateStore.set(
          {
            integrationId: descriptor.id,
            status: "action_required",
            configured: false,
            updatedAt: dependencies.now().toISOString(),
          },
          profileId,
        );
      } else {
        await dependencies.integrationStateStore.delete(
          descriptor.id,
          profileId,
        );
      }
      return integrationCatalogItem(
        descriptor,
        body.selected ? "action_required" : "not_configured",
        false,
        uiLocale(request, reply),
      );
    },
  );
}
