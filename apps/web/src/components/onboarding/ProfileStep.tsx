import { useTranslation } from "../../i18n";
import type { ProfileDraft } from "../../api/client";
import { PlaybackLanguageFields } from "../PlaybackLanguageFields";
import { ThemeSelect } from "../../theme/ThemeSelect";
import { ThemePerformanceToggle } from "../../theme/ThemePerformanceToggle";
import { mergeAppearancePreferences } from "@streamer-ai/contracts";
import { AppearanceInfluenceFields } from "../../theme/AppearanceInfluenceFields";

const preferences = [
  "Drama",
  "Comedy",
  "Sci-fi",
  "Documentary",
  "Thriller",
  "Family",
  "Fantasy",
  "Anime",
];

interface ProfileStepProps {
  profile: ProfileDraft;
  onChange: (profile: ProfileDraft) => void;
  onMotionOverride: (allow: boolean) => void;
}

export function ProfileStep({
  profile,
  onChange,
  onMotionOverride,
}: ProfileStepProps) {
  const t = useTranslation();
  const togglePreference = (preference: string) => {
    const next = profile.preferences.includes(preference)
      ? profile.preferences.filter((item) => item !== preference)
      : [...profile.preferences, preference];
    onChange({ ...profile, preferences: next });
  };

  return (
    <div className="step-copy">
      <p className="eyebrow">{t("Profile 1 of 5")}</p>
      <h1 tabIndex={-1}>{t("Make it yours.")}</h1>
      <p className="step-lead">
        {t(
          "A name is all we need. Preferences are optional and improve your first recommendations.",
        )}
      </p>

      <div className="form-stack">
        <label className="field">
          <span>{t("Display name")}</span>
          <input
            autoComplete="nickname"
            maxLength={40}
            placeholder={t("How should we call you?")}
            value={profile.name}
            onChange={(event) =>
              onChange({ ...profile, name: event.target.value })
            }
          />
        </label>

        <label className="field field--compact">
          <span>{t("Interface language")}</span>
          <select
            value={profile.locale}
            onChange={(event) =>
              onChange({
                ...profile,
                locale: event.target.value as ProfileDraft["locale"],
              })
            }
          >
            <option value="en">English</option>
            <option value="cs">Čeština</option>
            <option value="de">Deutsch</option>
          </select>
        </label>

        <fieldset className="preference-fieldset">
          <legend>{t("Theme")}</legend>
          <p>
            {t(
              "Choose your atmosphere. Seasonal follows the calendar and local time. Preview weather and lighting here, or fine-tune and fix the look in Settings.",
            )}
          </p>
          <ThemeSelect
            value={profile.appearance.mode}
            locale={profile.locale}
            onChange={(mode) =>
              onChange({
                ...profile,
                appearance: mergeAppearancePreferences(profile.appearance, {
                  mode,
                }),
              })
            }
          />
          <div className="theme-detail-grid theme-detail-grid--onboarding">
            <AppearanceInfluenceFields
              locale={profile.locale}
              weather={profile.appearance.weatherOverride}
              daylight={profile.appearance.daylightOverride}
              disabled={profile.appearance.mode === "cinematic"}
              onWeatherChange={(weatherOverride) =>
                onChange({
                  ...profile,
                  appearance: mergeAppearancePreferences(profile.appearance, {
                    weatherOverride,
                  }),
                })
              }
              onDaylightChange={(daylightOverride) =>
                onChange({
                  ...profile,
                  appearance: mergeAppearancePreferences(profile.appearance, {
                    daylightOverride,
                  }),
                })
              }
            />
          </div>
          <ThemePerformanceToggle
            locale={profile.locale}
            onChange={(patch, allowMotion) => {
              if (allowMotion !== undefined) onMotionOverride(allowMotion);
              onChange({
                ...profile,
                appearance: { ...profile.appearance, ...patch },
              });
            }}
          />
        </fieldset>
        <fieldset className="preference-fieldset">
          <legend>{t("What do you enjoy?")}</legend>
          <p>{t("Select any, or let StreamerAI learn naturally.")}</p>
          <div className="choice-grid">
            {preferences.map((preference) => (
              <label className="choice" key={preference}>
                <input
                  type="checkbox"
                  checked={profile.preferences.includes(preference)}
                  onChange={() => togglePreference(preference)}
                />
                <span>{t(preference)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="preference-fieldset">
          <legend>{t("Playback languages & subtitles")}</legend>
          <PlaybackLanguageFields
            value={profile.playback}
            onChange={(playback) => onChange({ ...profile, playback })}
          />
        </fieldset>
      </div>
    </div>
  );
}
