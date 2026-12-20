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
      <summary>Manage repositories ({repositories.length})</summary>
      {repositories.map((entry) => (
        <div key={entry.id} className="plugin-repository">
          <div className="integration-block__top">
            <strong>{entry.id === "official" ? "StreamerAI" : entry.id}</strong>
            <AdminStatus
              tone={entry.status === "ready" ? "success" : "warning"}
            >
              {labels[entry.status]}
            </AdminStatus>
          </div>
          <code>{entry.url}</code>
          {entry.publicKey && (
            <details>
              <summary>
                Signing key
                {entry.revision !== null && " · Revision " + entry.revision}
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
                Refresh {entry.id}
              </button>
            )}
            {entry.id !== "official" &&
              (installed.some((item) => item.repo === entry.id) ? (
                <small>
                  Uninstall services from this repository before removing it.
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
                    Confirm removal
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setRemoving("")}
                  >
                    <AdminIcon name="close" />
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRemoving(entry.id)}
                >
                  <AdminIcon name="trash" />
                  Remove {entry.id}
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
        <strong>Add a custom repository</strong>
        <AdminNote tone="warning">
          Only add repositories you trust. Before you continue, contact the
          publisher another way to confirm the public signing key.
        </AdminNote>
        <label>
          Repository ID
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
          HTTPS catalog address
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
          Public signing key
          <input
            required
            disabled={busy}
            type="text"
            placeholder="Base64 Ed25519 public key (SPKI)"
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
          I verified this key and trust this repository.
        </label>
        <div className="integration-block__actions">
          <button
            type="submit"
            disabled={
              !trust || busy || !repo.trim() || !url.trim() || !publicKey.trim()
            }
          >
            <AdminIcon name="install" />
            Add repository
          </button>
        </div>
      </form>
    </details>
  );
}
