import { type Translate, useTranslation } from "../i18n";
import { useId } from "react";
import type { PlaybackPreferences } from "@streamer-ai/contracts";
import { InfoTip } from "./InfoTip";

export const MEDIA_LANGUAGES = [
  ["cs", "Čeština (CZ)"],
  ["en", "English (ENG)"],
  ["sk", "Slovenčina (SK)"],
  ["de", "Deutsch (DE)"],
  ["fr", "Français (FR)"],
  ["es", "Español (ES)"],
  ["it", "Italiano (IT)"],
  ["pl", "Polski (PL)"],
  ["ja", "日本語 (JA)"],
] as const;

interface PlaybackLanguageFieldsProps {
  value: PlaybackPreferences;
  onChange: (next: PlaybackPreferences) => void;
  section?: "all" | "audio" | "subtitles";
}

function languageOptions(t: Translate, includeOff = false) {
  return (
    <>
      {includeOff && <option value="off">{t("Off")}</option>}
      {MEDIA_LANGUAGES.map(([code, label]) => (
        <option key={code} value={code}>
          {label}
        </option>
      ))}
    </>
  );
}

export function AutomaticSubtitles({
  value,
  onChange,
  disabled,
}: Omit<PlaybackLanguageFieldsProps, "section"> & { disabled?: boolean }) {
  const t = useTranslation();
  const description = useId();
  return (
    <div>
      <label className="settings-checkbox">
        <input
          type="checkbox"
          checked={value.autoFindSubtitles}
          disabled={disabled}
          aria-describedby={description}
          onChange={(event) =>
            onChange({ ...value, autoFindSubtitles: event.target.checked })
          }
        />
        {t("Automatically find subtitles")}
      </label>
      <p className="settings-note" id={description}>
        {t(
          "If the video lacks full subtitles in your preferred language, your server searches connected subtitle services. These services may receive the title, year, episode and requested language, even for local files.",
        )}
      </p>
    </div>
  );
}

export function PlaybackLanguageFields({
  value,
  onChange,
  section = "all",
}: PlaybackLanguageFieldsProps) {
  const t = useTranslation();
  return (
    <div className="playback-language-fields">
      {(section === "all" || section === "audio") && (
        <div className="settings-field-grid">
          <label className="field field--compact">
            <span>
              {t("Primary audio language")}{" "}
              <InfoTip label={t("About primary audio language")}>
                {t(
                  "If there’s an audio track in this language, the player will use it first.",
                )}
              </InfoTip>
            </span>
            <select
              value={value.primaryAudioLanguage}
              onChange={(event) => {
                const primaryAudioLanguage = event.target
                  .value as PlaybackPreferences["primaryAudioLanguage"];
                onChange({
                  ...value,
                  primaryAudioLanguage,
                  secondaryAudioSubtitleLanguage:
                    value.secondaryAudioSubtitleLanguage ===
                    value.primaryAudioLanguage
                      ? primaryAudioLanguage
                      : value.secondaryAudioSubtitleLanguage,
                });
              }}
            >
              {languageOptions(t)}
            </select>
          </label>
          <label className="field field--compact">
            <span>
              {t("Secondary audio language")}{" "}
              <InfoTip label={t("About secondary audio language")}>
                {t(
                  "The player tries this language if your first choice is missing. If neither is available, it plays the first audio track.",
                )}
              </InfoTip>
            </span>
            <select
              value={value.secondaryAudioLanguage}
              onChange={(event) =>
                onChange({
                  ...value,
                  secondaryAudioLanguage: event.target
                    .value as PlaybackPreferences["secondaryAudioLanguage"],
                })
              }
            >
              {languageOptions(t)}
            </select>
          </label>
        </div>
      )}
      {(section === "all" || section === "subtitles") && (
        <>
          <AutomaticSubtitles value={value} onChange={onChange} />
          <p className="settings-note">
            {t(
              "Choose which subtitles to show for each audio language. For example, you can leave subtitles off for your first language and turn them on for your second.",
            )}
          </p>
          <div className="settings-field-grid">
            <label className="field field--compact">
              <span>{t("Subtitles with primary audio")}</span>
              <select
                disabled={!value.autoFindSubtitles}
                value={value.primaryAudioSubtitleLanguage}
                onChange={(event) =>
                  onChange({
                    ...value,
                    primaryAudioSubtitleLanguage: event.target
                      .value as PlaybackPreferences["primaryAudioSubtitleLanguage"],
                  })
                }
              >
                {languageOptions(t, true)}
              </select>
            </label>
            <label className="field field--compact">
              <span>{t("Subtitles with secondary audio")}</span>
              <select
                disabled={!value.autoFindSubtitles}
                value={value.secondaryAudioSubtitleLanguage}
                onChange={(event) =>
                  onChange({
                    ...value,
                    secondaryAudioSubtitleLanguage: event.target
                      .value as PlaybackPreferences["secondaryAudioSubtitleLanguage"],
                  })
                }
              >
                {languageOptions(t, true)}
              </select>
            </label>
          </div>
          <div className="settings-field-grid">
            <label className="field field--compact">
              <span>{t("Subtitle size")}</span>
              <select
                value={value.subtitleSizePercent}
                onChange={(event) =>
                  onChange({
                    ...value,
                    subtitleSizePercent: Number(event.target.value),
                  })
                }
              >
                {[75, 100, 125, 150, 175, 200].map((size) => (
                  <option key={size} value={size}>
                    {size}%
                  </option>
                ))}
              </select>
            </label>
            <label className="field field--compact">
              <span>{t("Subtitle font")}</span>
              <select
                value={value.subtitleFont}
                onChange={(event) =>
                  onChange({
                    ...value,
                    subtitleFont: event.target
                      .value as PlaybackPreferences["subtitleFont"],
                  })
                }
              >
                <option value="sans">{t("Sans-serif")}</option>
                <option value="serif">{t("Serif")}</option>
                <option value="mono">{t("Monospace")}</option>
              </select>
            </label>
            <label className="field field--compact">
              <span>{t("Subtitle color")}</span>
              <input
                type="color"
                value={value.subtitleColor}
                onChange={(event) =>
                  onChange({ ...value, subtitleColor: event.target.value })
                }
              />
            </label>
          </div>
        </>
      )}
    </div>
  );
}
