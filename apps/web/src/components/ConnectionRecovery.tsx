import { useDocumentTranslation } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { checkConnection, connectionInterrupted } from "../connection-recovery";
import { Icon } from "./Icon";

export function ConnectionRecovery({
  onRecovered,
}: {
  onRecovered: () => void;
}) {
  const t = useDocumentTranslation();
  const [status, setStatus] = useState<
    "checking" | "access" | "waiting" | "restored" | null
  >(null);
  const retry = useRef<() => void>(() => {});
  const recovered = useRef(onRecovered);
  useEffect(() => {
    recovered.current = onRecovered;
  }, [onRecovered]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hideRestored: ReturnType<typeof setTimeout> | undefined;
    let checking = false;
    let failures = 0;
    async function check() {
      if (checking) return;
      clearTimeout(timer);
      checking = true;
      if (failures > 0) setStatus("checking");
      const result = await checkConnection(controller.signal);
      checking = false;
      if (controller.signal.aborted) return;
      if (result === "connected") {
        if (failures > 0) {
          setStatus("restored");
          hideRestored = setTimeout(() => setStatus(null), 4_000);
          recovered.current();
        }
        failures = 0;
        return;
      }
      clearTimeout(hideRestored);
      setStatus(result === "access" ? "access" : "waiting");
      const delay = Math.min(2_000 * 2 ** failures, 30_000);
      failures++;
      timer = setTimeout(() => void check(), delay);
    }
    const interrupted = () => {
      if (!failures) void check();
    };
    const online = () => {
      if (failures) void check();
    };
    retry.current = () => void check();
    window.addEventListener(connectionInterrupted, interrupted);
    window.addEventListener("offline", interrupted);
    window.addEventListener("online", online);
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(hideRestored);
      window.removeEventListener(connectionInterrupted, interrupted);
      window.removeEventListener("offline", interrupted);
      window.removeEventListener("online", online);
    };
  }, []);

  if (!status) return null;
  const icon = {
    restored: "success",
    access: "lock",
    checking: "loading",
    waiting: "offline",
  } as const;
  return (
    <aside
      className={`connection-recovery notice--${status === "restored" ? "success" : "warning"}`}
      aria-label={t("Server connection")}
    >
      <Icon name={icon[status]} size={21} />
      <div role="status" aria-atomic="true">
        <strong>
          {status === "restored"
            ? t("Connection restored")
            : status === "access"
              ? t("Remote access needs attention")
              : t("Reconnecting to your home server")}
        </strong>
        {status !== "restored" && (
          <p>
            {status === "access"
              ? t(
                  "Check that Cloudflare One Client is connected to your organization. Sign in again if required. StreamerAI will keep checking.",
                )
              : t(
                  "Retrying automatically. If this continues, check your network or VPN.",
                )}
          </p>
        )}
      </div>
      {status !== "restored" && (
        <button
          className="button button--secondary"
          type="button"
          disabled={status === "checking"}
          onClick={() => retry.current()}
        >
          {status !== "checking" && <Icon name="updates" size={16} />}
          {status === "checking" ? t("Checking…") : t("Retry now")}
        </button>
      )}
    </aside>
  );
}
