import { useTranslation } from "../../i18n";
import { useEffect } from "react";
import type { StreamerApi } from "../../api/client";
import { AgentBackendSettings } from "../AgentBackendSettings";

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
              "Auto downloads, verifies and activates a model after your approval. Open Local Agent settings to choose a device or your own Ollama model. You can skip this step. External providers receive the requests you send.",
            )
          : t(
              "Pick one AI connection, or continue without one. You can change this later in Administration → Agent. Local tools keep their own sign-in. API providers receive the discovery requests you send to StreamerAI.",
            )}
      </p>

      <AgentBackendSettings
        api={api}
        profileId={profileId}
        onChanged={onEnabledChange}
        admin={household}
        guideAtTop
      />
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
