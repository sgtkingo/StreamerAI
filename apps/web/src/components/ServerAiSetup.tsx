import { translate, useTranslation } from "../i18n";
import { useCallback, useEffect, useState } from "react";
import { useToasts } from "./ToastProvider";
import { DownloadConfirmation } from "./DownloadConfirmation";

interface AiSetupStatus {
  runtime: "ready" | "installed-not-running" | "missing" | "unavailable";
  runtimeVersion: string | null;
  model: { name: string; present: boolean };
  installedModels: string[];
  download: {
    state: "idle" | "downloading" | "ready" | "error";
    error: string | null;
  };
  resources: {
    memoryBytes: number;
    freeDiskBytes: number | null;
    recommendedMemoryBytes: number;
    estimatedModelBytes: number;
    recommendedFreeDiskBytes: number;
    diskSpaceScope?: "model-store" | "unknown";
  };
}
async function request<T>(path: string, input?: unknown): Promise<T> {
  const response = await fetch(`/api/v1/server/ai-setup${path}`, {
    method: input === undefined ? "GET" : "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers:
      input === undefined ? undefined : { "content-type": "application/json" },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  if (!response.ok)
    throw new Error(
      response.status === 403 || response.status === 404
        ? "SETUP_NOT_AVAILABLE"
        : translate(
            "We couldn’t finish setting up local AI. Check that the server has enough disk space and Ollama is running, then try again.",
          ),
    );
  return response.json() as Promise<T>;
}
const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);

/** Installation always happens on the server; ordinary clients only need a browser. */
export function ServerAiSetup({
  configuredModel,
  onUseLocalModel,
}: {
  configuredModel?: string;
  onUseLocalModel?: (model: string) => Promise<void>;
}) {
  const t = useTranslation();
  const [status, setStatus] = useState<AiSetupStatus | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [showInstall, setShowInstall] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { showToast } = useToasts();
  const [selectedModel, setSelectedModel] = useState("");
  const [offerRecommended, setOfferRecommended] = useState(false);
  const refresh = useCallback(async () => {
    const value = await request<AiSetupStatus>("");
    setStatus(value);
    return value;
  }, []);
  useEffect(() => {
    let active = true;
    void request<AiSetupStatus>("")
      .then((value) => {
        if (active) setStatus(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (status?.download.state !== "downloading") return;
    const timer = setInterval(() => {
      void refresh().catch(() =>
        setError(
          t(
            "We can’t check the model right now. The download may still be running on the server.",
          ),
        ),
      );
    }, 2500);
    return () => clearInterval(timer);
  }, [t, status?.download.state, refresh]);
  useEffect(() => {
    if (!status) return;
    const available = status.installedModels ?? [];
    setSelectedModel((current) =>
      available.includes(current)
        ? current
        : configuredModel && available.includes(configuredModel)
          ? configuredModel
          : available.includes(status.model.name)
            ? status.model.name
            : (available[0] ?? ""),
    );
  }, [status, configuredModel]);
  if (!status) return null;
  const act = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : t("Local AI setup is unavailable."),
      );
    } finally {
      setBusy(false);
    }
  };
  const missingRuntime = status.runtime !== "ready";
  const existingModel = (status.installedModels ?? []).includes(selectedModel);
  return (
    <section
      className="deployment-card"
      aria-labelledby="server-ai-setup-title"
    >
      <p className="eyebrow">{t("Local AI on your server")}</p>
      <h2 id="server-ai-setup-title">
        {t("Prepare Ollama and a local model")}
      </h2>
      <p>
        {t(
          "Ollama and the model run on your StreamerAI server. All you need on other devices is a browser.",
        )}
      </p>
      <p role="status">
        {status.runtime === "ready"
          ? t("Ollama {0} is running.", status.runtimeVersion ?? "")
          : status.runtime === "installed-not-running"
            ? t(
                "We found Ollama but couldn’t reach it. Check that it’s running.",
              )
            : status.runtime === "unavailable"
              ? t("The local Ollama service needs attention.")
              : t("Ollama was not found on the server.")}{" "}
        {existingModel
          ? t("{0} is already installed and can be reused.", selectedModel)
          : t("Recommended model: {0}.", status.model.name)}
      </p>
      {!missingRuntime && (status.installedModels ?? []).length > 0 && (
        <label className="field">
          <span>{t("Installed local model")}</span>
          <select
            value={selectedModel}
            onChange={(event) => setSelectedModel(event.target.value)}
          >
            {status.installedModels.map((model) => (
              <option value={model} key={model}>
                {model}
              </option>
            ))}
          </select>
        </label>
      )}
      {missingRuntime && (
        <>
          <button
            className="button button--secondary"
            type="button"
            onClick={() => setShowInstall(!showInstall)}
          >
            {status.runtime === "installed-not-running"
              ? t("How to start existing Ollama")
              : status.runtime === "unavailable"
                ? t("Open local AI setup instructions")
                : t("How to install Ollama on the server")}
          </button>
          {showInstall && (
            <div className="deployment-card">
              <p>
                {t("On the server computer, open")}{" "}
                <strong>{t("Configure local AI")}</strong>{" "}
                {t("from Start menu → StreamerAI on Windows, or")}{" "}
                <strong>{t("StreamerAI Local AI Setup")}</strong>{" "}
                {t(
                  "from the applications menu on Linux. The setup application can start an existing Ollama installation or offer to install it if missing. Review and confirm the model download there.",
                )}
              </p>
              <p>
                {t(
                  "Come back here and choose Check again. You won’t need a terminal or have to install anything on the device you’re browsing from.",
                )}
              </p>
            </div>
          )}
        </>
      )}
      {!missingRuntime &&
        existingModel &&
        !status.model.present &&
        !offerRecommended && (
          <button
            className="button button--secondary"
            type="button"
            onClick={() => setOfferRecommended(true)}
          >
            {t("Offer the recommended model instead")}
          </button>
        )}
      {!missingRuntime &&
        !status.model.present &&
        (!existingModel || offerRecommended) &&
        status.download.state !== "downloading" && (
          <>
            <p>
              {t("The recommended model download is approximately")}{" "}
              {(status.resources.estimatedModelBytes / 1_000_000_000).toFixed(
                1,
              )}{" "}
              {t("GB. Keep at least")}{" "}
              {gib(status.resources.recommendedFreeDiskBytes)}{" "}
              {t(
                "GiB free for local AI setup. Downloads use the server's internet connection.",
              )}
            </p>
            {status.resources.freeDiskBytes === null && (
              <p className="settings-note">
                {t(
                  "Free space in Ollama's model folder could not be verified. The local server installer can check the actual folder before installing.",
                )}
              </p>
            )}
            {confirming && (
              <DownloadConfirmation
                downloads={[
                  {
                    action:
                      t("Download") +
                      " " +
                      status.model.name +
                      (" " + t("with Ollama")),
                    bytes: status.resources.estimatedModelBytes,
                    estimated: true,
                  },
                ]}
                note={
                  t("Keep at least") +
                  " " +
                  gib(status.resources.recommendedFreeDiskBytes) +
                  (" " + t("GiB free on the server for local AI setup."))
                }
                onDecision={(accepted) => {
                  setConfirming(false);
                  if (accepted)
                    void act(async () => {
                      await request("/model", {
                        confirm: "download-recommended-local-model",
                      });
                      await refresh();
                    });
                }}
              />
            )}
            <div className="deployment-actions">
              <button
                className="button button--secondary"
                disabled={busy}
                type="button"
                onClick={() => setConfirming(true)}
              >
                {busy ? t("Preparing…") : t("Download local model")}
              </button>
            </div>
          </>
        )}
      {status.download.state === "downloading" && (
        <p role="status">
          {t(
            "Downloading the model on your server… This can take a few minutes. You can continue without AI and come back later.",
          )}
        </p>
      )}
      {status.download.state === "error" && (
        <p role="alert">
          {t(
            "The model download did not finish. Check the server's connection and disk space, then retry.",
          )}
        </p>
      )}
      {status.resources.memoryBytes <
        status.resources.recommendedMemoryBytes && (
        <p className="settings-note">
          {t("This server has less than")}{" "}
          {gib(status.resources.recommendedMemoryBytes)}{" "}
          {t("GiB RAM. Local AI may be slow; you can continue without it.")}
        </p>
      )}
      <div className="deployment-actions">
        <button
          className="button button--secondary"
          type="button"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              await refresh();
            })
          }
        >
          {t("Check again")}
        </button>
        {existingModel && onUseLocalModel && (
          <button
            className="button button--secondary"
            type="button"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await onUseLocalModel(selectedModel);
                showToast(t("Local AI is ready for this profile."), "success");
              })
            }
          >
            {busy ? t("Verifying…") : t("Use this local model")}
          </button>
        )}
      </div>
      <p className="settings-note">
        {t(
          "You can finish setup without AI. We’ll use any compatible software and models already installed and ask before downloading anything.",
        )}
      </p>
      {error && <p role="alert">{t(error)}</p>}
    </section>
  );
}
