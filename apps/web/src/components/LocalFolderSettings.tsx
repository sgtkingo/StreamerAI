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
  const location = useRef<HTMLElement>(null);
  useEffect(() => {
    location.current?.focus();
  }, [browser]);
  return (
    <fieldset className="folder-browser" disabled={busy}>
      <legend>Choose a server folder</legend>
      <div>
        {browser.path && (
          <button
            type="button"
            title="Up one level"
            aria-label="Up one level"
            onClick={() => void browse(browser.parent ?? undefined)}
          >
            <Icon name="up" />
          </button>
        )}
        <strong tabIndex={-1} ref={location}>
          {browser.path ?? "Drives and mounts"}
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
            ? "No visible subfolders."
            : "No drives or mounts found."}
        </p>
      )}
      <div>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          className="local-primary"
          disabled={!browser.path}
          onClick={() => {
            if (browser.path) add(browser.path);
          }}
        >
          Use this folder
        </button>
      </div>
    </fieldset>
  );
}

export function LocalFolderSettings({
  api,
  onConfigured,
}: {
  api: StreamerApi;
  onConfigured: (configured: boolean) => void;
}) {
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
      return run("Selecting folder…", () => api.selectLocalFolder());
    setPending("Reading server folders…");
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
    void run("Connecting folder…", async () => {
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
          Retry
        </button>
      </div>
    ) : (
      <p className="integration-block__hint" role="status">
        Loading folders…
      </p>
    );

  const { roots, extensions, availableExtensions, scan } = config;
  const scanning = scan.state === "scanning";
  const failed = scan.state === "failed";
  const downloads = scan.downloadCount ?? 0;
  const total = scan.fileCount + downloads;
  const summary = `${total.toLocaleString()} ${total === 1 ? "file" : "files"} ${downloads ? "found" : "indexed"}`;
  return (
    <div className="local-folder-settings">
      {roots.length > 0 && (
        <div className="local-library-status" data-state={scan.state}>
          <div role="status">
            <Icon name="video" />
            <div>
              <strong>
                {scanning
                  ? "Scanning folders…"
                  : failed
                    ? "Scan failed"
                    : summary}
              </strong>
              {scan.state === "complete" && downloads > 0 && (
                <small>
                  {downloads.toLocaleString()} saved{" "}
                  {downloads === 1 ? "download" : "downloads"}
                  {scan.fileCount > 0 &&
                    ` · ${scan.fileCount.toLocaleString()} other ${scan.fileCount === 1 ? "file" : "files"}`}
                </small>
              )}
              {scan.completedAt && (
                <small>
                  Last scan{" "}
                  <time dateTime={scan.completedAt}>
                    {new Date(scan.completedAt).toLocaleString(undefined, {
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
              void run("Starting scan…", () => api.scanLocalFolders())
            }
          >
            <Icon name="scan" />
            {failed ? "Retry scan" : "Scan now"}
          </button>
        </div>
      )}
      {scan.error && <p role="alert">{scan.error}</p>}

      <div className="local-folders">
        {roots.length ? (
          <>
            <h4>
              Folders to scan <span>{roots.length}</span>
            </h4>
            <ul className="local-roots">
              {roots.map((root) => (
                <li key={root.id}>
                  <div className="local-root">
                    <Icon name="folder" />
                    <div>
                      {folderName(root.path) !== root.path && (
                        <strong>{folderName(root.path)}</strong>
                      )}
                      <code dir="auto">{root.path}</code>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      title="Remove folder"
                      aria-label={`Remove ${root.path}`}
                      aria-expanded={removing === root.id}
                      onClick={() => {
                        setBrowser(null);
                        setManual(false);
                        setRemoving(removing === root.id ? null : root.id);
                        setError("");
                      }}
                    >
                      <Icon name="remove" />
                    </button>
                  </div>
                  {removing === root.id && (
                    <div className="local-confirm">
                      <p>
                        Stop scanning this folder? Existing files and downloads
                        will stay in place.
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setRemoving(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run("Removing folder…", async () => {
                            const next = await api.removeLocalFolder(root.id);
                            setRemoving(null);
                            return next;
                          })
                        }
                      >
                        Remove folder
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <h4>Connect your first folder</h4>
            <p>
              Choose a folder or drive on your home server to find videos.
              Read-only folders are supported.
            </p>
          </>
        )}
        <div className="local-actions">
          <button
            type="button"
            className="local-primary"
            ref={selectButton}
            disabled={busy}
            onClick={() => {
              if (browser) {
                setBrowser(null);
                setError("");
              } else void browse();
            }}
            aria-expanded={api.browseServerFolders ? !!browser : undefined}
          >
            <Icon name="add" />
            Select folder
          </button>
          <button
            type="button"
            disabled={busy}
            aria-expanded={manual}
            onClick={() => {
              setManual(!manual);
              setBrowser(null);
              setRemoving(null);
              setError("");
            }}
          >
            <Icon name="path" />
            Enter path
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
              <span>Folder or mounted drive path</span>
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
              Add folder
            </button>
            <p>In Docker, use the mounted path inside the container.</p>
          </form>
        )}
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
        <p>Scans include subfolders and skip symbolic links.</p>
        <label className="local-auto">
          Automatic scan
          <select
            disabled={busy}
            value={config.scanIntervalHours ?? 0}
            onChange={(event) => {
              const hours = Number(event.target.value);
              void run("Saving schedule…", () =>
                api.setLocalScanInterval(hours),
              );
            }}
          >
            <option value="0">Off</option>
            <option value="1">Hourly</option>
            <option value="6">Every 6 hours</option>
            <option value="24">Daily</option>
          </select>
        </label>
        <p>
          StreamerAI tracks saved downloads automatically. Scanning only adds
          other videos to your library. Manage downloads in Administration →
          Storage &amp; Downloads.
        </p>
      </div>
      <fieldset className="local-formats" disabled={busy}>
        <legend>
          Video formats{" "}
          <span>
            {extensions.length} of {availableExtensions.length}
          </span>
        </legend>
        <div>
          {availableExtensions.map((extension) => (
            <label key={extension}>
              <input
                type="checkbox"
                checked={extensions.includes(extension)}
                onChange={() =>
                  void run("Saving formats…", () =>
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
          <p role="status">Select at least one format to find videos.</p>
        )}
      </fieldset>
    </div>
  );
}
