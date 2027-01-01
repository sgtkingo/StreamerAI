import type { PlaybackPreferences } from "@streamer-ai/contracts";
import { useTranslation } from "../i18n";

export function EpisodeSettings({
  value,
  onChange,
}: {
  value: PlaybackPreferences;
  onChange: (value: PlaybackPreferences) => void;
}) {
  const t = useTranslation();
  return (
    <>
      <label className="settings-checkbox">
        <input
          type="checkbox"
          checked={value.autoPlayNextEpisode}
          onChange={(event) =>
            onChange({ ...value, autoPlayNextEpisode: event.target.checked })
          }
        />
        <span>{t("Automatically play the next episode")}</span>
      </label>
      <label className="field field--compact">
        <span>{t("Ask if I’m still watching after this many episodes")}</span>
        <select
          disabled={!value.autoPlayNextEpisode}
          value={value.presenceCheckEpisodes}
          onChange={(event) =>
            onChange({
              ...value,
              presenceCheckEpisodes: Number(event.target.value),
            })
          }
        >
          <option value={0}>{t("Off")}</option>
          {Array.from({ length: 20 }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              {i + 1}
            </option>
          ))}
        </select>
      </label>
      <p className="settings-note">
        {t(
          "If you don’t respond within 60 seconds, the desktop app closes. In a browser, you return to profile selection.",
        )}
      </p>
    </>
  );
}
