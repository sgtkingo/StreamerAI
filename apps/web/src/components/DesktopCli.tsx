import { useEffect, useState } from "react";
import { useTranslation } from "../i18n";

type Provider = "codex" | "claude";
type Action = "inspect" | "pick" | "connect" | "disconnect";
type Bridge = (provider: Provider, action: Action) => Promise<string>;

export function DesktopCli({
  provider,
  disabled,
  onChange,
}: {
  provider: Provider;
  disabled: boolean;
  onChange: () => void;
}) {
  const t = useTranslation();
  const cli = (window as Window & { streamerDesktop?: { cli?: Bridge } })
    .streamerDesktop?.cli;
  const [state, setState] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!cli) return;
    let live = true;
    const inspect = async () => {
      const next = await cli(provider, "inspect").catch(() => "failed");
      if (live) {
        if (next === "busy") timer = setTimeout(inspect, 1000);
        else {
          setState(next);
          setSaved(next === "saved" || next === "connected");
        }
      }
    };
    let timer: ReturnType<typeof setTimeout>;
    void inspect();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [provider, cli]);
  if (!cli)
    return (
      <p>
        {t(
          "To use a CLI installed under your account, open this server in StreamerAI Client on the server computer.",
        )}
      </p>
    );
  const connected = state === "connected";
  const name = provider === "codex" ? "Codex" : "Claude Code";
  const run = async (action: Action) => {
    setBusy(true);
    try {
      const result = await cli(provider, action);
      if (result === "cancelled") return;
      setState(result);
      if (
        result === "connected" ||
        (action === "disconnect" && result !== "failed")
      ) {
        setSaved(result === "connected");
        onChange();
      }
    } catch {
      setState("failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="agent-backend__desktop">
      <strong>StreamerAI Client</strong>
      <p role="status">
        {busy || !state
          ? t("Checking…")
          : connected
            ? t("{0} is connected while Client is open.", name)
            : state === "detected"
              ? t("Client found {0} on this computer.", name)
              : state === "missing"
                ? t(
                    "Client could not find {0}. Choose the executable manually.",
                    name,
                  )
                : state === "invalid"
                  ? t("Select the executable named {0}.", provider)
                  : state === "owner"
                    ? t("Sign in as the server owner to connect a CLI.")
                    : state === "login"
                      ? t(
                          "Could not read the model list. Sign in with {0} and try again.",
                          provider === "codex"
                            ? "codex login"
                            : "claude auth login",
                        )
                      : t(
                          "Client could not connect. Check the local server and try again.",
                        )}
      </p>
      <div>
        {saved && (
          <button
            className="button button--secondary"
            type="button"
            disabled={busy || disabled}
            onClick={() => void run("disconnect")}
          >
            {t("Disconnect CLI")}
          </button>
        )}
        {!connected && (
          <>
            <button
              className="button button--secondary"
              type="button"
              disabled={busy || disabled || !state || state === "missing"}
              onClick={() => void run("connect")}
            >
              {t("Connect {0}", name)}
            </button>
            <button
              className="button button--ghost"
              type="button"
              disabled={busy || disabled || !state}
              onClick={() => void run("pick")}
            >
              {t("Choose executable…")}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
