import { useTranslation } from "../i18n";
import { useEffect, useRef, useState } from "react";
import type {
  LocalFolderConfig,
  ServerFolders,
  StreamerApi,
} from "../api/client";
import { safeErrorMessage } from "../api/client";
import { useUpdateDraft } from "./updateDraft";

const icons = {
  folder: "M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3V7Z",
  add: "M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3V7Z M9 13h6m-3-3v6",
  path: "m5 6 6 6-6 6m8 0h6",
  scan: "M20 5v5h-5M4 19v-5h5M4 10a8 8 0 0 1 15-2l1 2M20 14a8 8 0 0 1-15 2l-1-2",
  video: "M3 5h18v14H3z M10 9l5 3-5 3Z",
  remove: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  up: "M12 20V4m-7 7 7-7 7 7",
  next: "m9 6 6 6-6 6",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}

function folderName(path: string) {
  return path.split(/[\\/]/).at(-1) || path;
}

export function FolderBrowser({
  browser,
  busy,
  browse,
  add,
  cancel,
}: {
  browser: ServerFolders;
  busy: boolean;
  browse: (folder?: string) => Promise<void>;
  add: (folder: string) => void;
  cancel: () => void;
}) {
  const t = useTranslation();
  const location = useRef<HTMLElement>(null);
  useEffect(() => {
    location.current?.focus();
  }, [browser]);
  return (
    <fieldset className="folder-browser" disabled={busy}>
      <legend>{t("Choose a server folder")}</legend>
      <div>
        {browser.path && (
          <button
            type="button"
            title={t("Up one level")}
            aria-label={t("Up one level")}
            onClick={() => void browse(browser.parent ?? undefined)}
          >
            <Icon name="up" />
          </button>
        )}
        <strong tabIndex={-1} ref={location}>
          {browser.path ?? t("Drives and mounts")}
        </strong>
      </div>
      {browser.folders.length ? (
        <ul key={browser.path}>
          {browser.folders.map((folder) => (
            <li key={folder}>
              <button type="button" onClick={() => void browse(folder)}>
                <Icon name="folder" />
                {folderName(folder)}
                <Icon name="next" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {browser.path
            ? t("No visible subfolders.")
            : t("No drives or mounts found.")}
        </p>
      )}
      <div>
        <button type="button" onClick={cancel}>
          {t("Cancel")}
        </button>
        <button
          type="button"
          className="local-primary"
          disabled={!browser.path}
          onClick={() => {
            if (browser.path) add(browser.path);
          }}
        >
          {t("Use this folder")}
        </button>
      </div>
    </fieldset>
  );
}

export function LocalFolderRow({
  path,
  busy,
  expanded,
  onRemove,
}: {
  path: string;
  busy: boolean;
  expanded?: boolean;
  onRemove: () => void;
}) {
  const t = useTranslation();
  return (
    <div className="local-root">
      <Icon name="folder" />
      <div>
        {folderName(path) !== path && <strong>{folderName(path)}</strong>}
        <code dir="auto">{path}</code>
      </div>
      <button
        type="button"
        disabled={busy}
        title={t("Remove folder")}
        aria-label={t("Remove {0}", path)}
        aria-expanded={expanded}
        onClick={onRemove}
      >
        <Icon name="remove" />
      </button>
    </div>
  );
}

export function FolderActions({
  busy,
  selectButton,
  browsing,
  onBrowse,
  manual,
  onManual,
  path,
  setPath,
  add,
}: {
  busy: boolean;
  selectButton: React.RefObject<HTMLButtonElement>;
  browsing?: boolean;
  onBrowse?: () => void;
  manual: boolean;
  onManual: () => void;
  path: string;
  setPath: (path: string) => void;
  add: (folder: string) => void;
}) {
  const t = useTranslation();
  return (
    <>
      <div className="local-actions">
        {onBrowse && (
          <button
            type="button"
            className="local-primary"
            ref={selectButton}
            disabled={busy}
            onClick={onBrowse}
            aria-expanded={browsing}
          >
            <Icon name="add" />
            {t("Select folder")}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          aria-expanded={manual}
          onClick={onManual}
        >
          <Icon name="path" />
          {t("Enter path")}
        </button>
      </div>
      {manual && (
        <form
          className="local-path"
          onSubmit={(event) => {
            event.preventDefault();
            add(path.trim());
          }}
        >
          <label className="field">
            <span>{t("Folder or mounted drive path")}</span>
            <input
              autoFocus
              value={path}
              disabled={busy}
              maxLength={2048}
              spellCheck={false}
              onChange={(event) => setPath(event.target.value)}
              placeholder={"/media/movies or D:\\Movies"}
            />
          </label>
          <button
            type="submit"
            className="local-primary"
            disabled={busy || !path.trim()}
          >
            {t("Add folder")}
          </button>
          <p>{t("In Docker, use the mounted path inside the container.")}</p>
        </form>
      )}
    </>
  );
}

export function LocalFolderSettings({
  api,
  onConfigured,
}: {
  api: StreamerApi;
  onConfigured: (configured: boolean) => void;
}) {
  const t = useTranslation();
  const [config, setConfig] = useState<LocalFolderConfig | null>(null);
  const [path, setPath] = useState("");
  const [manual, setManual] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [browser, setBrowser] = useState<ServerFolders | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const selectButton = useRef<HTMLButtonElement>(null);
  const busy = Boolean(pending);

  useUpdateDraft("local-folder-path", path, Boolean(path), (value) => {
    if (typeof value === "string" && value) {
      setPath(value);
      setManual(true);
    }
  });

  // Discard any outstanding status request when a new operation takes over.
  const loadFailed = !config && !!error;
  useEffect(() => {
    if (loadFailed || busy || (config && config.scan.state !== "scanning"))
      return;
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const next = await api.getLocalFolders();
        if (active) setConfig(next);
      } catch (reason) {
        if (!active) return;
        if (config) timer = window.setTimeout(refresh, 4000);
        else setError(safeErrorMessage(reason));
      }
    }
    if (config) timer = window.setTimeout(refresh, 1200);
    else void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [api, config, busy, loadFailed]);

  async function run(
    label: string,
    operation: () => Promise<LocalFolderConfig | null>,
  ) {
    setPending(label);
    setError("");
    try {
      const next = await operation();
      if (!next) return;
      setConfig(next);
      onConfigured(next.roots.length > 0);
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setPending("");
    }
  }

  async function browse(folder?: string) {
    setManual(false);
    setRemoving(null);
    if (!api.browseServerFolders)
      return run(t("Selecting folder…"), () => api.selectLocalFolder());
    setPending(t("Reading server folders…"));
    setError("");
    try {
      setBrowser(await api.browseServerFolders(folder));
    } catch (reason) {
      setError(safeErrorMessage(reason));
    } finally {
      setPending("");
    }
  }

  function add(folder: string) {
    if (busy || !folder.trim()) return;
    void run(t("Connecting folder…"), async () => {
      const next = await api.addLocalFolder(folder);
      if (manual) setPath("");
      setBrowser(null);
      setManual(false);
      return next;
    });
  }

  if (!config)
    return error ? (
      <div className="local-folder-settings">
        <p role="alert">{error}</p>
        <button type="button" disabled={busy} onClick={() => setError("")}>
          {t("Retry")}
        </button>
      </div>
    ) : (
      <p className="integration-block__hint" role="status">
        {t("Loading folders…")}
      </p>
    );

  const { roots, extensions, availableExtensions, scan } = config;
  const scanning = scan.state === "scanning";
  const failed = scan.state === "failed";
  const downloads = scan.downloadCount ?? 0;
  const total = scan.fileCount + downloads;
  const summary = t(
    downloads ? "{0} {1} found" : "{0} {1} indexed",
    total.toLocaleString(t.locale),
    t.unit(total, "file"),
  );
  return (
    <div className="local-folder-settings">
      {roots.length > 0 && (
        <div className="local-library-status" data-state={scan.state}>
          <div role="status">
            <Icon name="video" />
            <div>
              <strong>
                {scanning
                  ? t("Scanning folders…")
                  : failed
                    ? t("Scan failed")
                    : summary}
              </strong>
              {scan.state === "complete" && downloads > 0 && (
                <small>
                  {t(
                    "{0} saved {1}",
                    downloads.toLocaleString(t.locale),
                    t.unit(downloads, "download"),
                  )}
                  {scan.fileCount > 0 &&
                    " " +
                      t(
                        "· {0} other {1}",
                        scan.fileCount.toLocaleString(t.locale),
                        t.unit(scan.fileCount, "file"),
                      )}
                </small>
              )}
              {scan.completedAt && (
                <small>
                  {t("Last scan")}{" "}
                  <time dateTime={scan.completedAt}>
                    {new Date(scan.completedAt).toLocaleString(t.locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                </small>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={busy || scanning}
            onClick={() =>
              void run(t("Starting scan…"), () => api.scanLocalFolders())
            }
          >
            <Icon name="scan" />
            {failed ? t("Retry scan") : t("Scan now")}
          </button>
        </div>
      )}
      {scan.error && <p role="alert">{t(scan.error)}</p>}

      <div className="local-folders">
        {roots.length ? (
          <>
            <h4>
              {t("Folders to scan")} <span>{roots.length}</span>
            </h4>
            <ul className="local-roots">
              {roots.map((root) => (
                <li key={root.id}>
                  <LocalFolderRow
                    path={root.path}
                    busy={busy}
                    expanded={removing === root.id}
                    onRemove={() => {
                      setBrowser(null);
                      setManual(false);
                      setRemoving(removing === root.id ? null : root.id);
                      setError("");
                    }}
                  />
                  {removing === root.id && (
                    <div className="local-confirm">
                      <p>
                        {t(
                          "Stop scanning this folder? Existing files and downloads will stay in place.",
                        )}
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setRemoving(null)}
                      >
                        {t("Cancel")}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(t("Removing folder…"), async () => {
                            const next = await api.removeLocalFolder(root.id);
                            setRemoving(null);
                            return next;
                          })
                        }
                      >
                        {t("Remove folder")}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <h4>{t("Connect your first folder")}</h4>
            <p>
              {t(
                "Choose a folder or drive on your home server to search for videos. Read-only folders work too.",
              )}
            </p>
          </>
        )}
        <FolderActions
          busy={busy}
          selectButton={selectButton}
          browsing={api.browseServerFolders ? !!browser : undefined}
          onBrowse={() => {
            if (browser) {
              setBrowser(null);
              setError("");
            } else void browse();
          }}
          manual={manual}
          onManual={() => {
            setManual(!manual);
            setBrowser(null);
            setRemoving(null);
            setError("");
          }}
          path={path}
          setPath={setPath}
          add={add}
        />
        {browser && (
          <FolderBrowser
            browser={browser}
            busy={busy}
            browse={browse}
            add={add}
            cancel={() => {
              setBrowser(null);
              setError("");
              selectButton.current?.focus();
            }}
          />
        )}
        {pending && <p role="status">{pending}</p>}
        {error && <p role="alert">{error}</p>}
        <p>{t("We’ll check subfolders too, but skip symbolic links.")}</p>
        <label className="local-auto">
          {t("Automatic scan")}
          <select
            disabled={busy}
            value={config.scanIntervalHours ?? 0}
            onChange={(event) => {
              const hours = Number(event.target.value);
              void run(t("Saving schedule…"), () =>
                api.setLocalScanInterval(hours),
              );
            }}
          >
            <option value="0">{t("Off")}</option>
            <option value="1">{t("Hourly")}</option>
            <option value="6">{t("Every 6 hours")}</option>
            <option value="24">{t("Daily")}</option>
          </select>
        </label>
        <p>
          {t(
            "Your downloads appear automatically. Scan folders to add other videos to your library. To manage downloads, go to Administration → Storage & Downloads.",
          )}
        </p>
      </div>
      <fieldset className="local-formats" disabled={busy}>
        <legend>
          {t("Video formats")}{" "}
          <span>
            {extensions.length} {t("of")} {availableExtensions.length}
          </span>
        </legend>
        <div>
          {availableExtensions.map((extension) => (
            <label key={extension}>
              <input
                type="checkbox"
                checked={extensions.includes(extension)}
                onChange={() =>
                  void run(t("Saving formats…"), () =>
                    api.setLocalFormats(
                      extensions.includes(extension)
                        ? extensions.filter((value) => value !== extension)
                        : [...extensions, extension],
                    ),
                  )
                }
              />
              .{extension}
            </label>
          ))}
        </div>
        {!extensions.length && (
          <p role="status">{t("Select at least one format to find videos.")}</p>
        )}
      </fieldset>
    </div>
  );
}
