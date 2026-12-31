import { useEffect, useState } from "react";
import type { SubtitleLookupSettings } from "@streamer-ai/contracts";
import {
  safeErrorMessage,
  type ServerFolders,
  type StreamerApi,
} from "../api/client";
import { useTranslation } from "../i18n";
import { FolderBrowser } from "./LocalFolderSettings";
import { useUpdatePending } from "./updateSave";

export function useSubtitleLookupPanels({
  enabled,
  api,
  onLocalChange,
}: {
  enabled: boolean;
  api: StreamerApi;
  onLocalChange: (enabled: boolean) => void;
}) {
  const t = useTranslation();
  const [settings, setSettings] = useState<SubtitleLookupSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [browser, setBrowser] = useState<ServerFolders>();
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
      if (settings.local !== result.local) onLocalChange(result.local);
      setBrowser(undefined);
    } catch (cause) {
      setError(safeErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function browse(path?: string) {
    if (!api.browseServerFolders || busy) return;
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
  return {
    local: settings && (
      <div className="subtitle-lookup subtitle-lookup--local">
        <fieldset
          aria-label={t("Local files")}
          disabled={busy || !api.saveSubtitleLookup}
        >
          <label className="settings-checkbox">
            <input
              type="checkbox"
              checked={settings.local}
              onChange={(e) => void save({ local: e.target.checked })}
            />
            {t("Use local subtitle files")}
          </label>
          {settings.local && (
            <>
              <p className="settings-note">
                {t(
                  "Match files beside the video or in the folders below, including for streams. For Film.mkv use Film.cs.srt.",
                )}
              </p>
              {settings.folders.map((folder) => (
                <div key={folder}>
                  <bdi>{folder}</bdi>{" "}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      void save({
                        folders: settings.folders.filter((f) => f !== folder),
                      })
                    }
                  >
                    {t("Remove")}
                  </button>
                </div>
              ))}
              {browser ? (
                <FolderBrowser
                  browser={browser}
                  busy={busy}
                  browse={browse}
                  cancel={() => setBrowser(undefined)}
                  add={(folder) =>
                    void save({
                      folders: [...new Set([...settings.folders, folder])],
                    })
                  }
                />
              ) : (
                api.browseServerFolders && (
                  <button
                    className="button button--ghost"
                    type="button"
                    disabled={settings.folders.length >= 12}
                    onClick={() => void browse()}
                  >
                    {t("Add subtitle folder")}
                  </button>
                )
              )}
            </>
          )}
        </fieldset>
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
        {error && <p role="alert">{error}</p>}
      </div>
    ),
  };
}
