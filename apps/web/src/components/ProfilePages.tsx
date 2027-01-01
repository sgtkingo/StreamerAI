import { useTranslation } from "../i18n";
import { useEffect, useRef, useState } from "react";
import type {
  PlaybackPreferences,
  UpdateViewerProfile,
  ViewerProfile,
} from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { safeErrorMessage } from "../api/client";
import { PlaybackLanguageFields } from "./PlaybackLanguageFields";
import { EpisodeSettings } from "./EpisodeSettings";
import { AudioOutputPicker } from "./AudioOutputPicker";
import { useToasts } from "./ToastProvider";
import { Icon } from "./Icon";
import { AppearanceSettings } from "../theme/AppearanceSettings";
import { ProfilePinSettings } from "./ProfilePin";
import { SupportPanel } from "./SupportPanel";
import { UpdateSaveError, useUpdateSave, useUpdatePending } from "./updateSave";
import {
  avatarOptions,
  prepareProfilePhoto,
  ProfileAvatar,
} from "./ProfileAvatar";

export type ProfilePage =
  "settings" | "preferences" | "account" | "profile" | "support" | "statistics";

interface ProfilePagesProps {
  page: ProfilePage;
  api: StreamerApi;
  profile: ViewerProfile;
  onProfileUpdated: (profile: ViewerProfile) => void;
  onRerunOnboarding: () => void;
  onSignOut?: () => Promise<void>;
  onDeleteProfile: () => Promise<void>;
  onBackHome: () => void;
  onIntegrationsChanged: () => void;
}

const genres = [
  "Drama",
  "Comedy",
  "Sci-fi",
  "Documentary",
  "Thriller",
  "Family",
  "Fantasy",
  "Anime",
];

export function ProfilePages({
  page,
  api,
  profile,
  onProfileUpdated,
  onRerunOnboarding,
  onBackHome,
}: ProfilePagesProps) {
  const t = useTranslation();
  const [name, setName] = useState(profile.name);
  const [avatar, setAvatar] = useState<ViewerProfile["avatar"]>(
    profile.avatar ?? null,
  );
  const [photoBusy, setPhotoBusy] = useState(false);
  const [{ locale, playback }, setSettings] = useState({
    locale: profile.locale,
    playback: profile.playback,
  });
  const queued = useRef<(() => Promise<void>) | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const running = useRef(false);

  async function flushSettings() {
    window.clearTimeout(timer.current);
    if (running.current || !queued.current) return;
    running.current = true;
    try {
      while (queued.current) {
        const send = queued.current;
        queued.current = null;
        await send();
      }
    } finally {
      running.current = false;
      setSaving(false);
    }
  }

  useEffect(() => {
    const flush = () => {
      void flushSettings();
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  function changeSettings(next: Pick<ViewerProfile, "locale" | "playback">) {
    setSettings(next);
    setSaving(true);
    setError("");
    queued.current = async () => {
      try {
        const updated = await api.updateProfile(profile.id, next);
        onProfileUpdated(updated);
      } catch (reason) {
        if (!queued.current) setError(safeErrorMessage(reason));
      }
    };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flushSettings, 300);
  }

  function setPlayback(
    value:
      | PlaybackPreferences
      | ((current: PlaybackPreferences) => PlaybackPreferences),
  ) {
    changeSettings({
      locale,
      playback: typeof value === "function" ? value(playback) : value,
    });
  }
  const [selectedGenres, setSelectedGenres] = useState(profile.genres);
  const [prompt, setPrompt] = useState(profile.prompt);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { showToast } = useToasts();
  useUpdatePending(photoBusy || saving);

  useEffect(() => {
    if (notice) showToast(notice, "success");
  }, [notice, showToast]);

  useEffect(() => {
    if (error) showToast(error, "error");
  }, [error, showToast]);
  const save = async (patch: UpdateViewerProfile, forUpdate = false) => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const updated = await api.updateProfile(profile.id, patch);
      onProfileUpdated(updated);
      setNotice(t("Saved for this profile."));
    } catch (reason) {
      setError(safeErrorMessage(reason));
      if (forUpdate) throw reason;
    } finally {
      setSaving(false);
    }
  };

  const updatePatch: UpdateViewerProfile = {
    ...(name !== profile.name ? { name: name.trim() } : {}),
    ...(avatar !== (profile.avatar ?? null) ? { avatar } : {}),
    ...(locale !== profile.locale ? { locale } : {}),
    ...(JSON.stringify(playback) !== JSON.stringify(profile.playback)
      ? { playback }
      : {}),
    ...(JSON.stringify(selectedGenres) !== JSON.stringify(profile.genres)
      ? { genres: selectedGenres }
      : {}),
    ...(prompt !== profile.prompt ? { prompt } : {}),
  };
  useUpdateSave(
    Object.keys(updatePatch).length > 0 || photoBusy || saving,
    async () => {
      if (photoBusy || saving)
        throw new UpdateSaveError(
          t(
            "We’re still saving your profile. Give it a moment, then try again.",
          ),
        );
      if (!name.trim())
        throw new UpdateSaveError(
          t("Name your profile before starting the update."),
        );
      await save(updatePatch, true);
    },
  );

  return (
    <main className="profile-page">
      <button className="profile-page__back" type="button" onClick={onBackHome}>
        <Icon name="back" /> {t("Back to Home")}
      </button>
      <p className="eyebrow">{t("{0}’s space", profile.name)}</p>
      <h1>
        {page === "settings"
          ? t("Settings")
          : page === "preferences"
            ? t("Preferences")
            : page === "account"
              ? t("My account")
              : page === "profile"
                ? t("Profile")
                : page === "support"
                  ? t("Support")
                  : t("Statistics")}
      </h1>
      {page === "settings" && (
        <div className="profile-page__sections">
          <section className="profile-page__section" id="settings-interface">
            <p className="eyebrow">{t("01 / Interface")}</p>
            <h2>{t("Language")}</h2>
            <label className="field field--compact">
              <span>{t("Preferred interface language")}</span>
              <select
                value={locale}
                onChange={(event) =>
                  changeSettings({
                    playback,
                    locale: event.target.value as ViewerProfile["locale"],
                  })
                }
              >
                <option value="en">English</option>
                <option value="cs">Čeština</option>
                <option value="de">Deutsch</option>
              </select>
            </label>
            <p className="settings-note">
              {t("Your language choice is saved with this profile.")}
            </p>
          </section>
          <AppearanceSettings api={api} locale={profile.locale} />
          <section className="profile-page__section" id="settings-audio">
            <p className="eyebrow">{t("02 / Audio")}</p>
            <h2>{t("Playback languages")}</h2>
            <PlaybackLanguageFields
              value={playback}
              onChange={setPlayback}
              section="audio"
            />
            <h3>{t("Audio output")}</h3>
            <AudioOutputPicker
              value={playback.audioOutputDeviceId}
              onChange={(audioOutputDeviceId) =>
                setPlayback((current) => ({ ...current, audioOutputDeviceId }))
              }
            />
          </section>
          <section className="profile-page__section" id="settings-subtitles">
            <p className="eyebrow">{t("03 / Subtitles")}</p>
            <h2>{t("Subtitle languages and appearance")}</h2>
            <PlaybackLanguageFields
              value={playback}
              onChange={setPlayback}
              section="subtitles"
            />
            <p>
              {t(
                "You can switch subtitles or open a subtitle file in the player while you watch.",
              )}
            </p>
          </section>
          <section className="profile-page__section" id="settings-player">
            <p className="eyebrow">{t("04 / Player")}</p>
            <h2>{t("Player behaviour")}</h2>
            <div className="settings-field-grid">
              <label className="field field--compact">
                <span>
                  {t("Starting volume:")} {playback.defaultVolume}%
                </span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={playback.defaultVolume}
                  onChange={(event) =>
                    setPlayback((current) => ({
                      ...current,
                      defaultVolume: Number(event.target.value),
                    }))
                  }
                />
              </label>
              <label className="field field--compact">
                <span>{t("Skip interval")}</span>
                <select
                  value={playback.skipSeconds}
                  onChange={(event) =>
                    setPlayback((current) => ({
                      ...current,
                      skipSeconds: Number(
                        event.target.value,
                      ) as PlaybackPreferences["skipSeconds"],
                    }))
                  }
                >
                  {[5, 10, 15, 30, 60].map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {seconds} {t("seconds")}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="settings-note">
              {t(
                "Each video starts at this volume. You can change it while you watch.",
              )}
            </p>
            <EpisodeSettings value={playback} onChange={setPlayback} />
          </section>
          <div className="profile-page__actions">
            <button
              className="button button--secondary profile-page__onboarding-action"
              type="button"
              onClick={onRerunOnboarding}
            >
              {t("Run the setup guide again")}
            </button>
            <span role="status">
              {saving
                ? t("Saving…")
                : error
                  ? error
                  : t("Changes are saved automatically.")}
            </span>
            {error && (
              <button
                className="button button--secondary"
                type="button"
                onClick={() => changeSettings({ locale, playback })}
              >
                {t("Try again")}
              </button>
            )}
          </div>
        </div>
      )}

      {page === "preferences" && (
        <div className="profile-page__sections">
          <section className="profile-page__section">
            <p className="eyebrow">{t("Genres")}</p>
            <h2>{t("What do you enjoy?")}</h2>
            <div className="choice-grid">
              {genres.map((genre) => (
                <label className="choice" key={genre}>
                  <input
                    type="checkbox"
                    checked={selectedGenres.includes(genre)}
                    onChange={() =>
                      setSelectedGenres((current) =>
                        current.includes(genre)
                          ? current.filter((item) => item !== genre)
                          : [...current, genre],
                      )
                    }
                  />
                  <span>{t(genre)}</span>
                </label>
              ))}
            </div>
          </section>
          <section className="profile-page__section">
            <p className="eyebrow">{t("Personal preferences")}</p>
            <h2>{t("Describe your taste")}</h2>
            <label className="field">
              <span>{t("What do you like to watch?")}</span>
              <textarea
                maxLength={3000}
                rows={7}
                placeholder={t("I love clever mysteries and gentle comedies…")}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
              />
            </label>
            <p className="settings-note">
              {t(
                "We’ll save this with your profile. The agent doesn’t use it for recommendations yet.",
              )}
            </p>
          </section>
          <div className="profile-page__actions">
            <button
              className="button button--primary"
              disabled={saving}
              type="button"
              onClick={() => void save({ genres: selectedGenres, prompt })}
            >
              {saving ? t("Saving…") : t("Save preferences")}
            </button>
          </div>
        </div>
      )}

      {page === "account" && (
        <section className="profile-page__section">
          <a className="button button--primary" href="/admin">
            {t("Open household administration")}
          </a>
        </section>
      )}

      {page === "profile" && (
        <div className="profile-page__sections">
          <section className="profile-page__section profile-editor">
            <p className="eyebrow">{t("Current profile")}</p>
            <h2>{t("Edit profile")}</h2>
            <label className="field field--compact">
              <span>{t("Profile name")}</span>
              <input
                value={name}
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <h3>{t("Profile photo")}</h3>
            <div className="profile-editor__preview">
              <ProfileAvatar name={name} avatar={avatar} />
            </div>
            <p>
              {t(
                "Choose an avatar or upload a photo. Photos are cropped to a square.",
              )}
            </p>
            <div
              className="profile-editor__choices"
              role="group"
              aria-label={t("Choose an avatar")}
            >
              <button
                type="button"
                className="profile-editor__choice"
                aria-label={t("Use initial")}
                aria-pressed={!avatar}
                onClick={() => setAvatar(null)}
              >
                <ProfileAvatar name={name} />
              </button>
              {avatarOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="profile-editor__choice"
                  aria-label={t(option.label)}
                  aria-pressed={avatar === option.id}
                  onClick={() => setAvatar(option.id)}
                >
                  <ProfileAvatar name={name} avatar={option.id} />
                </button>
              ))}
            </div>
            <label className="field field--compact profile-editor__upload">
              <span>{t("Upload a photo")}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                disabled={photoBusy}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (!file) return;
                  setPhotoBusy(true);
                  setError("");
                  void prepareProfilePhoto(file)
                    .then(setAvatar)
                    .catch(() =>
                      setError(
                        t(
                          "Could not open this image. Choose an image smaller than 10 MB.",
                        ),
                      ),
                    )
                    .finally(() => setPhotoBusy(false));
                }}
              />
            </label>
            <p className="settings-note">
              {t("The photo is stored on this server.")}
            </p>
            <div className="profile-editor__actions">
              <button
                className="button button--primary"
                type="button"
                disabled={saving || photoBusy || !name.trim()}
                onClick={() =>
                  void save({ name: name.trim(), avatar: avatar ?? null })
                }
              >
                {saving ? t("Saving…") : t("Save profile")}
              </button>
            </div>
          </section>
          <ProfilePinSettings
            api={api}
            profile={profile}
            onProfileUpdated={onProfileUpdated}
          />
        </div>
      )}

      {page === "support" && <SupportPanel scope={profile.id} />}

      {page === "statistics" && (
        <div className="profile-page__sections">
          <section className="profile-page__section">
            <p className="eyebrow">{t("Coming soon")}</p>
            <h2>{t("Your statistics")}</h2>
            <p>
              {t(
                "Once your viewing stats are available, you’ll see what you’ve watched, how long you’ve spent watching and which genres you enjoy most.",
              )}
            </p>
            <div className="statistics-placeholders">
              <span>
                {t("Films watched")} <strong>—</strong>
              </span>
              <span>
                {t("Hours watched")} <strong>—</strong>
              </span>
              <span>
                {t("Favourite genre")} <strong>—</strong>
              </span>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
