import { useTranslation } from "../i18n";
import { useState } from "react";
import type { InstalledPlugin, PluginRepository } from "../api/plugins";
import type { PluginControls } from "./PluginCards";
import { AdminIcon, AdminNote, AdminStatus } from "./AdminUI";

const labels = {
  unconfigured: "Signing key missing",
  empty: "Refresh to fetch catalog",
  unavailable: "Unavailable",
  expired: "Expired",
  ready: "Verified",
};

export function PluginRepositories({
  repositories,
  installed,
  busy,
  perform,
}: PluginControls & {
  repositories: PluginRepository[];
  installed: InstalledPlugin[];
}) {
  const t = useTranslation();
  const [removing, setRemoving] = useState("");
  const [repo, setRepo] = useState("");
  const [url, setUrl] = useState("");
  const [publicKey, setPublicKey] = useState("");
  const [trust, setTrust] = useState(false);
  const add = async () => {
    if (!trust || busy) return;
    if (
      await perform({
        action: "add-repository",
        repo: repo.trim(),
        url: url.trim(),
        publicKey: publicKey.trim(),
      })
    ) {
      setRepo("");
      setUrl("");
      setPublicKey("");
      setTrust(false);
    }
  };
  return (
    <details className="plugin-repositories">
      <summary>
        {t("Manage repositories (")}
        {repositories.length})
      </summary>
      {repositories.map((entry) => (
        <div key={entry.id} className="plugin-repository">
          <div className="integration-block__top">
            <strong>{entry.id === "official" ? "StreamerAI" : entry.id}</strong>
            <AdminStatus
              tone={entry.status === "ready" ? "success" : "warning"}
            >
              {t(labels[entry.status])}
            </AdminStatus>
          </div>
          <code>{entry.url}</code>
          {entry.publicKey && (
            <details>
              <summary>
                {t("Signing key")}
                {entry.revision !== null &&
                  " · " + t("Revision {0}", entry.revision)}
              </summary>
              <code>{entry.publicKey}</code>
            </details>
          )}
          <div className="integration-block__actions">
            {entry.status !== "unconfigured" && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void perform({ action: "refresh", repo: entry.id })
                }
              >
                <AdminIcon name="updates" />
                {t("Refresh")} {entry.id}
              </button>
            )}
            {entry.id !== "official" &&
              (installed.some((item) => item.repo === entry.id) ? (
                <small>
                  {t(
                    "Uninstall services from this repository before removing it.",
                  )}
                </small>
              ) : removing === entry.id ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        await perform({
                          action: "remove-repository",
                          repo: entry.id,
                        })
                      )
                        setRemoving("");
                    }}
                  >
                    <AdminIcon name="trash" />
                    {t("Confirm removal")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setRemoving("")}
                  >
                    <AdminIcon name="close" />
                    {t("Cancel")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRemoving(entry.id)}
                >
                  <AdminIcon name="trash" />
                  {t("Remove")} {entry.id}
                </button>
              ))}
          </div>
        </div>
      ))}
      <form
        className="plugin-repository"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <strong>{t("Add a custom repository")}</strong>
        <AdminNote tone="warning">
          {t(
            "Only add repositories you trust. Before you continue, contact the publisher another way to confirm the public signing key.",
          )}
        </AdminNote>
        <label>
          {t("Repository ID")}
          <input
            required
            disabled={busy}
            type="text"
            placeholder="my-community"
            maxLength={80}
            pattern="[a-z][a-z0-9\-]{0,79}"
            value={repo}
            onChange={(event) => {
              setTrust(false);
              setRepo(event.target.value);
            }}
          />
        </label>
        <label>
          {t("HTTPS catalog address")}
          <input
            required
            disabled={busy}
            type="url"
            pattern="https://.+"
            placeholder="https://example.org/v1/catalog.json"
            value={url}
            onChange={(event) => {
              setTrust(false);
              setUrl(event.target.value);
            }}
          />
        </label>
        <label>
          {t("Public signing key")}
          <input
            required
            disabled={busy}
            type="text"
            placeholder={t("Base64 Ed25519 public key (SPKI)")}
            spellCheck={false}
            autoComplete="off"
            value={publicKey}
            onChange={(event) => {
              setTrust(false);
              setPublicKey(event.target.value);
            }}
          />
        </label>
        <label className="plugin-trust">
          <input
            type="checkbox"
            required
            disabled={busy}
            checked={trust}
            onChange={(event) => setTrust(event.target.checked)}
          />
          {t("I verified this key and trust this repository.")}
        </label>
        <div className="integration-block__actions">
          <button
            type="submit"
            disabled={
              !trust || busy || !repo.trim() || !url.trim() || !publicKey.trim()
            }
          >
            <AdminIcon name="install" />
            {t("Add repository")}
          </button>
        </div>
      </form>
    </details>
  );
}
