import { useEffect, useState } from "react";
import { useTranslation } from "../i18n";
import { AdminNote, AdminStatus } from "./AdminUI";

type State = {
  managed: boolean;
  platform: string;
  ports: number[];
  listening: boolean[];
};
export function ServerNetwork() {
  const t = useTranslation();
  const [state, setState] = useState<State>();
  const [ports, setPorts] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [revision, reload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    void fetch("/api/v1/admin/network", {
      signal: abort.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const data: State = await response.json();
        if (!abort.signal.aborted) {
          setState(data);
          setPorts(data.managed ? data.ports.map(String) : []);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [revision]);
  const values = ports.map(Number);
  const valid =
    values.length === 3 &&
    new Set(values).size === 3 &&
    values.every((p) => Number.isInteger(p) && p >= 1024 && p <= 65535);
  const bridge = (
    window as Window & {
      streamerDesktop?: { network?: (ports: number[]) => Promise<boolean> };
    }
  ).streamerDesktop?.network;
  const command =
    state?.platform === "win32"
      ? '& "$env:ProgramFiles\\StreamerAI\\setup\\StreamerAI-Setup.exe"'
      : "/usr/bin/streamerai-launch";
  return (
    <section className="profile-page__section server-updates">
      <div className="admin-card-heading">
        <h2>{t("Server network")}</h2>
        <button
          className="button button--secondary"
          onClick={() => reload((n) => n + 1)}
        >
          {t("Refresh")}
        </button>
      </div>
      {failed ? (
        <AdminNote tone="warning">
          {t("Could not check the local ports.")}
        </AdminNote>
      ) : !state ? (
        t("Loading…")
      ) : !state.managed ? (
        <AdminNote>
          {t("Manage ports in the deployment configuration for this server.")}
        </AdminNote>
      ) : (
        <>
          {["HTTPS", "Internal API", "Cloudflare Tunnel"].map((name, i) => (
            <div className="admin-card-heading" key={name}>
              <label className="field">
                {t(name)}
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={ports[i]}
                  onChange={(event) =>
                    setPorts(
                      ports.map((p, j) => (i === j ? event.target.value : p)),
                    )
                  }
                />
              </label>
              <AdminStatus tone={state.listening[i] ? "success" : "warning"}>
                {state.ports[i]} ·{" "}
                {state.listening[i] ? t("Listening") : t("Not listening")}
              </AdminStatus>
            </div>
          ))}
          <AdminNote>
            {t(
              "Changing ports restarts local services. Update saved addresses and the Cloudflare tunnel target, then restart the desktop app.",
            )}
          </AdminNote>
          {!valid ? (
            <p role="alert">
              {t("Choose three different ports between 1024 and 65535.")}
            </p>
          ) : (
            <>
              <p>
                https://localhost:{values[0]} · Cloudflare → http://127.0.0.1:
                {values[2]}
              </p>
              {bridge && (
                <button
                  className="button button--primary"
                  onClick={() =>
                    void bridge(values)
                      .then((ok) => {
                        if (!ok) setFailed(true);
                      })
                      .catch(() => setFailed(true))
                  }
                >
                  {t("Review ports on this PC")}
                </button>
              )}
              <p>
                {t("To confirm on the server, run this command in a terminal.")}{" "}
                {state.platform === "win32" ? "(PowerShell)" : ""}
              </p>
              <code style={{ overflowWrap: "anywhere", userSelect: "all" }}>
                {command} --network --ports {values.join(",")}
              </code>
            </>
          )}
        </>
      )}
    </section>
  );
}
