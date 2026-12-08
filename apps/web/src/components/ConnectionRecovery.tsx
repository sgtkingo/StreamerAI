import { useEffect, useRef, useState } from "react";
import { checkConnection, connectionInterrupted } from "../connection-recovery";

export function ConnectionRecovery({
  onRecovered,
}: {
  onRecovered: () => void;
}) {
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
          timer = setTimeout(() => setStatus(null), 4_000);
          recovered.current();
        }
        failures = 0;
        return;
      }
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
      window.removeEventListener(connectionInterrupted, interrupted);
      window.removeEventListener("offline", interrupted);
      window.removeEventListener("online", online);
    };
  }, []);

  if (!status) return null;
  return (
    <aside className="connection-recovery" aria-label="Server connection">
      <div role="status">
        <strong>
          {status === "restored"
            ? "Connection restored"
            : status === "access"
              ? "Remote access needs attention"
              : "Reconnecting to your home server"}
        </strong>
        {status !== "restored" && (
          <p>
            {status === "access"
              ? "Check that Cloudflare One Client is connected to your organization. Sign in again if required. StreamerAI will keep checking."
              : "StreamerAI will try again automatically. Check your network or VPN connection if the interruption continues."}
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
          {status === "checking" ? "Checking…" : "Retry now"}
        </button>
      )}
    </aside>
  );
}
