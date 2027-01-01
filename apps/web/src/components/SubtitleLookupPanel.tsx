import { useEffect, useRef, useState } from "react";
import type { SubtitleLookupSettings } from "@streamer-ai/contracts";
import {
  safeErrorMessage,
  type ServerFolders,
  type StreamerApi,
} from "../api/client";
import { useTranslation } from "../i18n";
import {
  FolderActions,
  FolderBrowser,
  LocalFolderRow,
} from "./LocalFolderSettings";
import { useUpdatePending } from "./updateSave";

export function useSubtitleLookupPanels({
  enabled,
  localOpen,
  api,
}: {
  enabled: boolean;
  localOpen: boolean;
  api: StreamerApi;
}) {
  const t = useTranslation();
  const [settings, setSettings] = useState<SubtitleLookupSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [browser, setBrowser] = useState<ServerFolders>();
  const [manual, setManual] = useState(false);
  const [path, setPath] = useState("");
  const selectButton = useRef<HTMLButtonElement>(null);
  useUpdatePending(busy);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void api.getSubtitleLookup?.().then(
      (value) => {
        if (active) setSettings(value);
      },
      (cause) => {
        if (active) setError(safeErrorMessage(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [api, enabled]);
  async function save(change: Partial<SubtitleLookupSettings>) {
    if (!settings || busy || !api.saveSubtitleLookup) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.saveSubtitleLookup({ ...settings, ...change });
      setSettings(result);
      if (change.folders) {
        setBrowser(undefined);
        setManual(false);
        setPath("");
      }
      return result;
    } catch (cause) {
      setError(safeErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function browse(path?: string) {
    if (!api.browseServerFolders || busy) return;
    setManual(false);
    setBusy(true);
    setError("");
    try {
      setBrowser(await api.browseServerFolders(path));
    } catch (cause) {
      setError(safeErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  if (!enabled || !api.getSubtitleLookup) return {};
  function add(folder: string) {
    if (settings && folder)
      void save({ folders: [...new Set([...settings.folders, folder])] });
  }
  return {
    busy: busy || !settings || !api.saveSubtitleLookup,
    error,
    setConnected: (local: boolean) => save({ local }),
    local: (
      <div className="subtitle-lookup subtitle-lookup--local local-folder-settings">
        {error && <p role="alert">{error}</p>}
        {!settings && !error && <p role="status">{t("Loading folders…")}</p>}
        {settings && (
          <fieldset
            aria-label={t("Local files")}
            disabled={busy || !api.saveSubtitleLookup}
          >
            <p className="settings-note">
              {t(
                "Match files beside the video or in the folders below, including for streams. For Film.mkv use Film.cs.srt.",
              )}
            </p>
            <div className="local-folders">
              {!!settings.folders.length && (
                <ul className="local-roots">
                  {settings.folders.map((folder) => (
                    <li key={folder}>
                      <LocalFolderRow
                        path={folder}
                        busy={busy}
                        onRemove={() =>
                          void save({
                            folders: settings.folders.filter(
                              (f) => f !== folder,
                            ),
                          })
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
              {settings.folders.length < 12 && (
                <FolderActions
                  busy={busy}
                  selectButton={selectButton}
                  browsing={!!browser}
                  onBrowse={
                    api.browseServerFolders
                      ? () => {
                          if (browser) setBrowser(undefined);
                          else void browse();
                        }
                      : undefined
                  }
                  manual={manual}
                  onManual={() => {
                    setManual(!manual);
                    setBrowser(undefined);
                    setError("");
                  }}
                  path={path}
                  setPath={setPath}
                  add={add}
                />
              )}
              {browser && (
                <FolderBrowser
                  browser={browser}
                  busy={busy}
                  browse={browse}
                  cancel={() => {
                    setBrowser(undefined);
                    setError("");
                    selectButton.current?.focus();
                  }}
                  add={add}
                />
              )}
            </div>
          </fieldset>
        )}
      </div>
    ),
    shared: (
      <div className="subtitle-lookup" id="subtitle-lookup" tabIndex={-1}>
        {settings && (
          <fieldset disabled={busy || !api.saveSubtitleLookup}>
            <legend>{t("Shared by every profile")}</legend>
            <label className="settings-checkbox">
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(e) => void save({ enabled: e.target.checked })}
              />
              {t("Automatically find subtitles")}
            </label>
            <p className="settings-note">
              {t(
                "If the video lacks full subtitles in your preferred language, your server searches connected subtitle services. These services may receive the title, year, episode and requested language, even for local files.",
              )}
            </p>
          </fieldset>
        )}
        {error && !localOpen && <p role="alert">{error}</p>}
      </div>
    ),
  };
}
