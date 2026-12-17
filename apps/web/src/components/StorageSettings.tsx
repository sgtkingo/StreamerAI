import { useEffect, useRef, useState } from "react";
import {
  safeErrorMessage,
  type DownloadStorageConfig,
  type StreamerApi,
  type ServerFolders,
} from "../api/client";
import { FolderBrowser } from "./LocalFolderSettings";
import { formatDownloadSize } from "./download-size";
import { AdminIcon } from "./AdminUI";

const GB = 1024 ** 3;

export function StorageSettings({ api }: { api: StreamerApi }) {
  const [config, setConfig] = useState<DownloadStorageConfig>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [path, setPath] = useState("");
  const [browser, setBrowser] = useState<ServerFolders | null>(null);
  const [limit, setLimit] = useState("");
  const [parallel, setParallel] = useState(2);
  const [refresh, setRefresh] = useState(0);
  const browseButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    setError("");
    setBusy(true);
    void api
      .getDownloadStorage()
      .then((value) => {
        if (!active) return;
        setConfig(value);
        setLimit(
          value.limitBytes === null ? "" : String(value.limitBytes / GB),
        );
        setParallel(value.maxConcurrent);
      })
      .catch((reason) => {
        if (active) setError(safeErrorMessage(reason));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [api, refresh]);

  async function run(
    action: () => Promise<DownloadStorageConfig | void>,
    message = "",
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await action();
      if (updated) setConfig(updated);
      setNotice(message);
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  function browse(folder?: string) {
    return run(async () => {
      if (api.browseServerFolders)
        setBrowser(await api.browseServerFolders(folder));
    });
  }
  function add(folder: string) {
    void run(async () => {
      const next = await api.addDownloadDestination(folder);
      setPath("");
      setBrowser(null);
      return next;
    }, "Destination added.");
  }

  if (!config)
    return error ? (
      <div>
        <p role="alert">{error}</p>
        <button
          className="button button--secondary"
          type="button"
          onClick={() => setRefresh(refresh + 1)}
        >
          Retry
        </button>
      </div>
    ) : (
      <p role="status">Loading storage…</p>
    );
  const dirty =
    parallel !== config.maxConcurrent ||
    (limit ? Math.round(Number(limit) * GB) : null) !== config.limitBytes;
  return (
    <div className="storage-settings">
      <section className="profile-page__section">
        <div className="storage-heading">
          <h2>Download destinations</h2>
          <button
            type="button"
            className="button button--secondary"
            disabled={busy || dirty}
            onClick={() => {
              setNotice("");
              setRefresh(refresh + 1);
            }}
          >
            Refresh
          </button>
        </div>
        <p>
          New downloads use the default folder. With multiple folders you can
          choose a different one when saving. Saved downloads are available
          without a folder scan.
        </p>
        <div className="local-folder-settings">
          {!config.roots.length && (
            <p>No destination yet. Add a writable folder on this server.</p>
          )}
          {config.roots.map((root, index) => (
            <div className="storage-root" key={root.id}>
              <div className="storage-heading">
                <strong>
                  <AdminIcon name="storage" /> {root.path}
                </strong>
                {index === 0 && <span>Default</span>}
              </div>
              {root.totalBytes !== null &&
                root.freeBytes !== null &&
                root.totalBytes > 0 && (
                  <>
                    <meter
                      min={0}
                      max={root.totalBytes}
                      value={root.totalBytes - root.freeBytes}
                      aria-label={`Used disk space for ${root.path}`}
                    />
                    <small>
                      {formatDownloadSize(root.totalBytes - root.freeBytes)}{" "}
                      used · {formatDownloadSize(root.freeBytes)} free of{" "}
                      {formatDownloadSize(root.totalBytes)}
                    </small>
                  </>
                )}
              {!root.writable && (
                <p role="alert">
                  {root.freeBytes === null
                    ? "Folder unavailable. Check the drive or mount."
                    : "Read-only folder. Choose a writable destination."}
                </p>
              )}
              <div className="storage-heading">
                <small>
                  {root.savedCount} saved · {root.activeCount} active or queued
                </small>
                <div className="local-actions">
                  {index !== 0 && (
                    <button
                      type="button"
                      disabled={busy || !root.writable}
                      onClick={() =>
                        void run(
                          () =>
                            api.configureDownloadStorage({
                              defaultId: root.id,
                              maxConcurrent: config.maxConcurrent,
                              limitBytes: config.limitBytes,
                            }),
                          "Default destination updated.",
                        )
                      }
                    >
                      Make default
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || !!(root.savedCount || root.activeCount)}
                    aria-label={`Remove ${root.path}`}
                    onClick={() =>
                      void run(
                        () => api.removeDownloadDestination(root.id),
                        "Destination removed.",
                      )
                    }
                  >
                    Remove
                  </button>
                </div>
              </div>
            </div>
          ))}
          <form
            className="storage-add"
            onSubmit={(event) => {
              event.preventDefault();
              if (path.trim()) add(path.trim());
            }}
          >
            <label className="field">
              Server folder or mounted drive
              <input
                maxLength={2048}
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="/media/downloads"
                disabled={busy}
              />
            </label>
            {api.browseServerFolders && (
              <button
                type="button"
                disabled={busy}
                ref={browseButton}
                aria-expanded={!!browser}
                onClick={() => (browser ? setBrowser(null) : void browse())}
              >
                Browse
              </button>
            )}
            <button
              type="submit"
              className="local-primary"
              disabled={busy || !path.trim()}
            >
              Add folder
            </button>
          </form>
          {browser && (
            <FolderBrowser
              browser={browser}
              busy={busy}
              browse={browse}
              add={add}
              cancel={() => {
                setBrowser(null);
                browseButton.current?.focus();
              }}
            />
          )}
          <p>
            Movies, TV Shows and Fast Search each have a subfolder. In Docker,
            enter the path inside the container.
          </p>
          <p>
            Manage saved files and stop transfers in Downloads. A destination
            can be removed once it has no saved or active downloads.
          </p>
        </div>
      </section>
      <section className="profile-page__section">
        <h2>Download limits</h2>
        <p>
          {formatDownloadSize(config.usedBytes)} saved across all destinations
          {config.limitBytes === null
            ? " · No storage limit"
            : ` · ${formatDownloadSize(config.limitBytes)} limit`}
        </p>
        <form
          className="storage-limits"
          onSubmit={(event) => {
            event.preventDefault();
            void run(
              () =>
                api.configureDownloadStorage({
                  maxConcurrent: parallel,
                  limitBytes: limit ? Math.round(Number(limit) * GB) : null,
                }),
              "Download limits saved.",
            );
          }}
        >
          <label className="field">
            Storage limit (GB)
            <input
              type="number"
              step="0.01"
              min="0.01"
              max="8388607"
              value={limit}
              placeholder="Unlimited"
              onChange={(event) => setLimit(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            Simultaneous downloads
            <select
              value={parallel}
              onChange={(event) => setParallel(Number(event.target.value))}
              disabled={busy}
            >
              {Array.from({ length: 10 }, (_, i) => (
                <option key={i + 1}>{i + 1}</option>
              ))}
            </select>
          </label>
          <button className="button button--primary" disabled={busy || !dirty}>
            Save limits
          </button>
        </form>
        <p>
          Leave the limit blank for unlimited storage. Lowering it keeps
          existing files. Extra transfers wait in the queue.
        </p>
      </section>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
