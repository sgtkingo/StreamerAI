import { useTranslation } from "../i18n";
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
  const t = useTranslation();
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
    }, t("Destination added."));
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
          {t("Retry")}
        </button>
      </div>
    ) : (
      <p role="status">{t("Loading storage…")}</p>
    );
  const dirty =
    parallel !== config.maxConcurrent ||
    (limit ? Math.round(Number(limit) * GB) : null) !== config.limitBytes;
  return (
    <div className="storage-settings">
      <section className="profile-page__section">
        <div className="storage-heading">
          <h2>{t("Download destinations")}</h2>
          <button
            type="button"
            className="button button--secondary"
            disabled={busy || dirty}
            onClick={() => {
              setNotice("");
              setRefresh(refresh + 1);
            }}
          >
            {t("Refresh")}
          </button>
        </div>
        <p>
          {t(
            "Downloads go to the default folder unless you choose another one when saving. You can play them as soon as they finish, without scanning the folder.",
          )}
        </p>
        <div className="local-folder-settings">
          {!config.roots.length && (
            <p>{t("Add a folder where this server can save downloads.")}</p>
          )}
          {config.roots.map((root, index) => (
            <div className="storage-root" key={root.id}>
              <div className="storage-heading">
                <strong>
                  <AdminIcon name="storage" /> {root.path}
                </strong>
                {index === 0 && <span>{t("Default")}</span>}
              </div>
              {root.totalBytes !== null &&
                root.freeBytes !== null &&
                root.totalBytes > 0 && (
                  <>
                    <meter
                      min={0}
                      max={root.totalBytes}
                      value={root.totalBytes - root.freeBytes}
                      aria-label={t("Used disk space for {0}", root.path)}
                    />
                    <small>
                      {formatDownloadSize(root.totalBytes - root.freeBytes)}{" "}
                      {t("used ·")} {formatDownloadSize(root.freeBytes)}{" "}
                      {t("free of")} {formatDownloadSize(root.totalBytes)}
                    </small>
                  </>
                )}
              {!root.writable && (
                <p role="alert">
                  {root.freeBytes === null
                    ? t(
                        "We can’t reach this folder. Check that the drive is connected or mounted.",
                      )
                    : t(
                        "This folder is read-only. Choose one the server can write to.",
                      )}
                </p>
              )}
              <div className="storage-heading">
                <small>
                  {root.savedCount} {t("saved ·")} {root.activeCount}{" "}
                  {t("active or queued")}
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
                          t("Default destination updated."),
                        )
                      }
                    >
                      {t("Make default")}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || !!(root.savedCount || root.activeCount)}
                    aria-label={t("Remove {0}", root.path)}
                    onClick={() =>
                      void run(
                        () => api.removeDownloadDestination(root.id),
                        t("Destination removed."),
                      )
                    }
                  >
                    {t("Remove")}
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
              {t("Server folder or mounted drive")}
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
                {t("Browse")}
              </button>
            )}
            <button
              type="submit"
              className="local-primary"
              disabled={busy || !path.trim()}
            >
              {t("Add folder")}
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
            {t(
              "Movies, TV Shows and Fast Search each get their own subfolder. If you use Docker, enter the path inside the container.",
            )}
          </p>
          <p>
            {t(
              "Use Downloads to manage files and stop transfers. Before removing a folder here, clear its saved and active downloads.",
            )}
          </p>
        </div>
      </section>
      <section className="profile-page__section">
        <h2>{t("Download limits")}</h2>
        <p>
          {formatDownloadSize(config.usedBytes)}{" "}
          {t("saved across all destinations")}
          {config.limitBytes === null
            ? " " + t("· No storage limit")
            : " " + t("· {0} limit", formatDownloadSize(config.limitBytes))}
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
              t("Download limits saved."),
            );
          }}
        >
          <label className="field">
            {t("Storage limit (GB)")}
            <input
              type="number"
              step="0.01"
              min="0.01"
              max="8388607"
              value={limit}
              placeholder={t("Unlimited")}
              onChange={(event) => setLimit(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            {t("Simultaneous downloads")}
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
            {t("Save limits")}
          </button>
        </form>
        <p>
          {t(
            "Leave the limit blank for unlimited storage. Lowering the limit keeps your files. If all download slots are busy, extra downloads wait their turn.",
          )}
        </p>
      </section>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
