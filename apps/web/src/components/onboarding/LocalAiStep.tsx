import { useTranslation } from "../../i18n";
import { useEffect, useState } from "react";
import type { StreamerApi } from "../../api/client";
import { AgentBackendSettings } from "../AgentBackendSettings";
import { ServerAiSetup } from "../ServerAiSetup";

interface LocalAiStepProps {
  api: StreamerApi;
  profileId?: string;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  /** Household administration: the agent applies to every profile. */
  household?: boolean;
}

/** The same agent preference editor serves first setup and later Settings. */
export function LocalAiStep({
  api,
  profileId = "default",
  enabled,
  onEnabledChange,
  household = false,
}: LocalAiStepProps) {
  const t = useTranslation();
  const [configuredModel, setConfiguredModel] = useState<string>();
  const [agentRevision, setAgentRevision] = useState(0);
  const [showOllama, setShowOllama] = useState(false);
  useEffect(() => {
    let mounted = true;
    if (!showOllama || !api.getOllamaConfig) return;
    void Promise.resolve()
      .then(() => api.getOllamaConfig(profileId))
      .then((config) => {
        if (mounted && config?.model) setConfiguredModel(config.model);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [api, profileId, showOllama]);
  useEffect(() => {
    let mounted = true;
    void api
      .getAgentSelection(profileId)
      .then((selection) => {
        if (mounted)
          onEnabledChange(
            selection.mode === "mcp" ||
              (selection.mode !== "disabled" && selection.available),
          );
      })
      .catch(() => {
        if (mounted) onEnabledChange(false);
      });
    return () => {
      mounted = false;
    };
  }, [api, onEnabledChange, profileId]);

  return (
    <div className="step-copy">
      <p className="eyebrow">{t("Choose your agent")}</p>
      <h1 tabIndex={-1}>
        {household ? t("One assistant for") : t("An assistant for")}
        <br />
        {household ? t("the whole household.") : t("your cinema.")}
      </h1>
      <p className="step-lead">
        {household
          ? t(
              "Choose CPU or GPU for the household’s local agent, or leave Compute backend on Auto. Select Auto to pick and verify a model. You can skip this step or change it later in Administration → Agent. External providers receive the requests you send.",
            )
          : t(
              "Pick one AI connection, or continue without one. You can change this later in Administration → Agent. Local tools keep their own sign-in. API providers receive the discovery requests you send to StreamerAI.",
            )}
      </p>

      <AgentBackendSettings
        key={agentRevision}
        api={api}
        profileId={profileId}
        onChanged={onEnabledChange}
        admin={household}
        guideAtTop
      />
      <details
        onToggle={(event) => {
          if (event.currentTarget.open) setShowOllama(true);
        }}
      >
        <summary>{t("Optional Ollama setup")}</summary>
        {showOllama && (
          <ServerAiSetup
            configuredModel={configuredModel}
            onUseLocalModel={async (model) => {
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
                onEnabledChange(false);
                throw new Error(selection.message);
              }
              setConfiguredModel(model);
              setAgentRevision((value) => value + 1);
              onEnabledChange(true);
            }}
          />
        )}
      </details>
      <p className="privacy-line" role="status">
        {enabled
          ? household
            ? t("An agent is selected for the household.")
            : t("An agent is selected for this profile.")
          : t("Search still works without an AI agent.")}
      </p>
    </div>
  );
}
