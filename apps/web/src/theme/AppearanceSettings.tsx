import { translator } from "../i18n";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  EnvironmentLocationsResponseSchema,
  type WeatherLocation,
} from "@streamer-ai/contracts";
import { safeErrorMessage, type StreamerApi } from "../api/client";
import { InfoTip } from "../components/InfoTip";
import { useToasts } from "../components/ToastProvider";
import {
  createClockAnchor,
  isValidTimeZone,
  resolveWallTime,
  toDateTimeLocal,
} from "./clock";
import { ThemeSelect } from "./ThemeSelect";
import { ThemePerformanceToggle } from "./ThemePerformanceToggle";
import { AppearanceInfluenceFields } from "./AppearanceInfluenceFields";
import { useTheme } from "./ThemeProvider";
import { useLocalClock } from "./useLocalClock";
import { WeatherLocationCard } from "./WeatherLocationCard";
import { UpdateSaveError, useUpdateSave } from "../components/updateSave";
import "./settings.css";

export function AppearanceSettings({
  api,
  locale,
}: {
  api: StreamerApi;
  locale: "en" | "cs" | "de";
}) {
  const t = translator(locale);
  const theme = useTheme();
  const { environment, updateEnvironment, instant, timeZone } = theme;
  const liveInstant = useLocalClock(environment);
  const headingId = useId();
  const [zoneDraft, setZoneDraft] = useState(timeZone);
  const [wallDraft, setWallDraft] = useState(() =>
    toDateTimeLocal(instant, timeZone),
  );
  const [wallDirty, setWallDirty] = useState(false);
  const [offsetChoice, setOffsetChoice] = useState("");
  const [timeError, setTimeError] = useState("");
  const { showToast } = useToasts();
  const [query, setQuery] = useState("");
  const [locations, setLocations] = useState<WeatherLocation[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [locating, setLocating] = useState(false);
  const [searchComplete, setSearchComplete] = useState(false);
  const locationRequest = useRef(0);
  const environmentRef = useRef(environment);
  environmentRef.current = environment;
  const zoneListId = useId();
  useEffect(() => {
    if (!environment.weatherEnabled) {
      locationRequest.current += 1;
      setLocating(false);
    }
    return () => {
      locationRequest.current += 1;
    };
  }, [environment.weatherEnabled]);
  const resolution = useMemo(
    () => resolveWallTime(wallDraft, zoneDraft),
    [wallDraft, zoneDraft],
  );
  const zoneSuggestions = useMemo(() => {
    const intl = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    return [
      ...new Set([
        timeZone,
        "UTC",
        "Europe/Prague",
        ...(intl.supportedValuesOf?.("timeZone") ?? []),
      ]),
    ];
  }, [timeZone]);

  useEffect(() => {
    setZoneDraft(timeZone);
    setWallDraft(toDateTimeLocal(instant, timeZone));
    setWallDirty(false);
    setOffsetChoice("");
    // Refresh the form after saved or cross-tab changes, not on each clock tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    environment.autoDetectTime,
    environment.timeZone,
    environment.manualClock,
  ]);

  useEffect(() => {
    setLocations([]);
    setSearchError("");
    setSearchComplete(false);
    if (!environment.weatherEnabled || query.trim().length < 3) {
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    let active = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      if (!api.searchEnvironmentLocations) {
        setSearching(false);
        setSearchError(t("City search is unavailable."));
        return;
      }
      void api
        .searchEnvironmentLocations(query.trim(), locale, controller.signal)
        .then((response) => {
          if (!active) return;
          setLocations(
            EnvironmentLocationsResponseSchema.parse(response).items,
          );
          setSearchComplete(true);
        })
        .catch((error: unknown) => {
          if (active) setSearchError(safeErrorMessage(error));
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [t, api, query, locale, environment.weatherEnabled]);

  const applyTime = () => {
    setTimeError("");
    if (!isValidTimeZone(zoneDraft)) {
      setTimeError(t("Enter a time zone like Europe/Prague."));
      return false;
    }
    if (!wallDirty) {
      const saved = updateEnvironment({ ...environment, timeZone: zoneDraft });
      if (saved) showToast(t("Time settings saved on this device."), "success");
      return saved;
    }
    if (
      resolution.status === "invalid" ||
      resolution.status === "nonexistent"
    ) {
      setTimeError(
        resolution.status === "nonexistent"
          ? t(
              "The clocks jump forward past this time. Pick a time before or after the change.",
            )
          : t("Enter a valid local date and time."),
      );
      return false;
    }
    const candidate =
      resolution.status === "ambiguous"
        ? resolution.candidates.find((item) => item.instant === offsetChoice)
        : resolution.candidates[0];
    if (!candidate) {
      setTimeError(
        t(
          "The clocks go back on this date. Choose which of the two times you mean below.",
        ),
      );
      return false;
    }
    const saved = updateEnvironment({
      ...environment,
      timeZone: zoneDraft,
      manualClock: createClockAnchor(new Date(candidate.instant)),
    });
    if (saved) showToast(t("Time settings saved on this device."), "success");
    return saved;
  };
  useUpdateSave(zoneDraft !== timeZone || wallDirty, async () => {
    if (!applyTime())
      throw new UpdateSaveError(
        t(
          "We couldn’t save the time. Check the time zone, date and time, then try again.",
        ),
      );
  });

  const chooseLocation = (location: WeatherLocation) => {
    locationRequest.current += 1;
    setLocating(false);
    updateEnvironment({
      ...environmentRef.current,
      weatherEnabled: true,
      location: {
        ...location,
        latitude: Math.round(location.latitude * 100) / 100,
        longitude: Math.round(location.longitude * 100) / 100,
      },
    });
    setQuery("");
    setLocations([]);
    setSearchError("");
  };

  const locate = () => {
    setSearchError("");
    const nativeLocation = (
      window as Window & {
        streamerDeviceLocation?: {
          locate: () => Promise<
            { latitude: number; longitude: number } | { error: string }
          >;
        };
      }
    ).streamerDeviceLocation;
    if (nativeLocation) {
      setLocating(true);
      const request = ++locationRequest.current;
      void nativeLocation
        .locate()
        .then((result) => {
          if (request !== locationRequest.current) return;
          setLocating(false);
          if ("error" in result) {
            setSearchError(result.error);
            return;
          }
          chooseLocation({
            id: "device-location",
            label: t("Current approximate location"),
            ...result,
            timezone: timeZone,
          });
        })
        .catch(() => {
          if (request !== locationRequest.current) return;
          setLocating(false);
          setSearchError(
            t("Location is unavailable. Search for your city instead."),
          );
        });
      return;
    }
    if (!navigator.geolocation) {
      setSearchError(
        t("Location is unavailable here. Search for your city instead."),
      );
      return;
    }
    setLocating(true);
    const request = ++locationRequest.current;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (request !== locationRequest.current) return;
        setLocating(false);
        chooseLocation({
          id: "device-location",
          label: t("Current approximate location"),
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          timezone: timeZone,
        });
      },
      () => {
        if (request !== locationRequest.current) return;
        setLocating(false);
        setSearchError(
          t(
            "Location was unavailable or permission was denied. Search for your city instead.",
          ),
        );
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 15 * 60_000 },
    );
  };

  const autoLabel = t("Auto-detect");
  const cinematic = theme.appearance.mode === "cinematic";
  const fixed =
    !cinematic &&
    theme.appearance.mode !== "auto" &&
    theme.appearance.weatherOverride !== "auto" &&
    theme.appearance.daylightOverride !== "auto";
  return (
    <>
      <section
        className="profile-page__section theme-settings"
        id="settings-theme"
        aria-labelledby={headingId}
      >
        <h2 id={headingId}>{t("Appearance")}</h2>
        <section
          className="theme-settings__subsection"
          aria-label={t("Theme controls")}
        >
          <h3 id={`${headingId}-theme`}>{t("Theme")}</h3>
          <div className="theme-family-controls">
            <ThemeSelect
              selection="primary"
              value={theme.appearance.mode}
              locale={locale}
              onChange={(mode) =>
                theme.setThemeFamily(
                  mode === "cinematic" ? "cinematic" : "auto",
                )
              }
            />
            <label className="theme-checkbox theme-fix-toggle">
              <input
                type="checkbox"
                checked={fixed}
                disabled={cinematic}
                title={
                  fixed
                    ? t("Uncheck to return to automatic theme settings")
                    : t("Check to fix the current season, weather and lighting")
                }
                onChange={(event) => {
                  if (theme.resolvedTheme.id === "cinematic") return;
                  if (!event.target.checked) {
                    theme.setAppearance({
                      mode: "auto",
                      weatherOverride: "auto",
                      daylightOverride: "auto",
                    });
                    return;
                  }
                  theme.setAppearance({
                    mode: theme.resolvedTheme.id,
                    weatherOverride:
                      theme.resolvedTheme.weatherEffect === "none"
                        ? "clear"
                        : theme.resolvedTheme.weatherEffect,
                    daylightOverride: theme.resolvedTheme.period,
                  });
                }}
              />
              <svg
                className="theme-lock-icon"
                data-lock-state={fixed ? "locked" : "unlocked"}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <rect x="5" y="10" width="14" height="11" rx="2" />
                <path
                  d={
                    fixed
                      ? "M8 10V6a4 4 0 0 1 8 0v4"
                      : "M8 10V6a4 4 0 0 1 7.5-2"
                  }
                />
                <path d="M12 14v3" />
              </svg>
              <span>
                {t("Use current theme as fixed")}{" "}
                <InfoTip label={t("About fixing the current theme")}>
                  {t(
                    "Keep the season, weather and lighting you see now. Turn this off to let the theme change automatically again.",
                  )}
                </InfoTip>
              </span>
            </label>
          </div>
          <ThemePerformanceToggle
            locale={locale}
            onChange={(patch, allowMotion) => {
              if (allowMotion !== undefined) {
                updateEnvironment({
                  ...environment,
                  animateDespiteReducedMotion: allowMotion,
                });
              }
              if (
                patch.optimizePerformance !==
                  theme.appearance.optimizePerformance ||
                patch.ambientMotion !== undefined
              )
                theme.setAppearance(patch);
            }}
          />
          <p className="settings-note">
            {t(
              "Seasonal follows the seasons and the time of day. It can also match your weather. Cinematic uses the classic black, white and red colours.",
            )}
          </p>
          <div className="theme-detail-grid">
            <ThemeSelect
              selection="season"
              label={
                locale === "cs"
                  ? "Sezona"
                  : locale === "de"
                    ? "Jahreszeit"
                    : t("Season")
              }
              value={
                cinematic
                  ? theme.appearance.seasonalMode
                  : theme.appearance.mode
              }
              locale={locale}
              disabled={cinematic}
              onChange={(mode) => theme.setAppearance({ mode })}
            />
            <AppearanceInfluenceFields
              weather={theme.appearance.weatherOverride}
              daylight={theme.appearance.daylightOverride}
              locale={locale}
              disabled={cinematic}
              onWeatherChange={(weatherOverride) =>
                theme.setAppearance({ weatherOverride })
              }
              onDaylightChange={(daylightOverride) =>
                theme.setAppearance({ daylightOverride })
              }
            />
          </div>
          <p className="settings-note">
            {t(
              "Pick a season to keep it year-round. Try different weather and lighting without sharing your location or changing the local forecast.",
            )}
          </p>
          <div className="theme-fix-actions">
            <button
              type="button"
              className="text-button"
              disabled={cinematic}
              onClick={() =>
                theme.setAppearance({
                  mode: "auto",
                  weatherOverride: "auto",
                  daylightOverride: "auto",
                })
              }
            >
              {t("Use automatic settings")}
            </button>
          </div>
          {fixed && (
            <p className="settings-note" role="status">
              {t(
                "Your season, weather and lighting will stay as you chose them.",
              )}
            </p>
          )}
          {!cinematic && (
            <p className="theme-current-look">
              {theme.resolvedTheme.id.replace("-", " ")} ·{" "}
              {theme.resolvedTheme.period} ·{" "}
              {theme.appearance.weatherOverride !== "auto"
                ? t("{0} preview", theme.appearance.weatherOverride)
                : t("automatic weather")}
            </p>
          )}
          {!cinematic &&
            ["christmas", "new-year"].includes(theme.resolvedTheme.id) && (
              <p className="settings-note">
                {t(
                  "Both holiday themes add snow. Christmas adds colourful lights and New Year adds fireworks.",
                )}
              </p>
            )}
          <p className="settings-note theme-muted-note theme-saved-note">
            {t(
              "We save your theme with this profile. Animations pause while you watch.",
            )}
          </p>
          {theme.saving && <p role="status">{t("Saving appearance…")}</p>}
          {theme.appearanceError && (
            <p role="alert">
              {theme.appearanceError}{" "}
              <button
                className="text-button"
                type="button"
                onClick={theme.retryAppearance}
              >
                {t("Try again")}
              </button>
            </p>
          )}
        </section>
      </section>
      <section
        className="profile-page__section theme-settings"
        aria-label={t("Time and weather settings")}
      >
        <section
          className="theme-settings__subsection"
          id="settings-time"
          aria-labelledby={`${headingId}-time`}
        >
          <p className="eyebrow">{t("Time / This device")}</p>
          <h2 id={`${headingId}-time`}>{t("Local time")}</h2>
          <p className="theme-clock">
            <time dateTime={liveInstant.toISOString()}>
              {liveInstant.toLocaleString(locale, {
                timeZone,
                dateStyle: "medium",
                timeStyle: "medium",
              })}
            </time>{" "}
            <span>{timeZone}</span>
          </p>
          <label className="theme-checkbox">
            <input
              type="checkbox"
              checked={environment.autoDetectTime}
              onChange={(event) => {
                const autoDetectTime = event.target.checked;
                setTimeError("");
                updateEnvironment({
                  ...environment,
                  autoDetectTime,
                  timeZone,
                  manualClock: autoDetectTime
                    ? null
                    : createClockAnchor(liveInstant),
                });
              }}
            />
            <span>{autoLabel}</span>
          </label>
          <p className="settings-note">
            {t("Use this device’s clock and time zone.")}
          </p>
          {!environment.autoDetectTime && (
            <div className="form-stack theme-time-fields">
              <label className="field">
                <span>{t("Timezone")}</span>
                <input
                  list={zoneListId}
                  value={zoneDraft}
                  maxLength={100}
                  onChange={(event) => {
                    const next = event.target.value;
                    setZoneDraft(next);
                    setOffsetChoice("");
                    if (!wallDirty && isValidTimeZone(next))
                      setWallDraft(toDateTimeLocal(instant, next));
                  }}
                />
                <datalist id={zoneListId}>
                  {zoneSuggestions.map((zone) => (
                    <option key={zone} value={zone} />
                  ))}
                </datalist>
              </label>
              <label className="field">
                <span>{t("Local date and time")}</span>
                <input
                  type="datetime-local"
                  value={wallDraft}
                  onChange={(event) => {
                    setWallDraft(event.target.value);
                    setWallDirty(true);
                    setOffsetChoice("");
                  }}
                />
              </label>
              {resolution.status === "ambiguous" && wallDirty && (
                <fieldset className="preference-fieldset">
                  <legend>
                    {t("This time occurs twice. Choose its UTC offset.")}
                  </legend>
                  {resolution.candidates.map((candidate) => (
                    <label className="theme-checkbox" key={candidate.instant}>
                      <input
                        type="radio"
                        name="clock-offset"
                        value={candidate.instant}
                        checked={offsetChoice === candidate.instant}
                        onChange={() => setOffsetChoice(candidate.instant)}
                      />
                      <span>{candidate.offsetLabel}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              <button
                className="button button--secondary"
                type="button"
                onClick={applyTime}
              >
                {t("Save time settings")}
              </button>
            </div>
          )}
          {timeError && <p role="alert">{timeError}</p>}
          {theme.resolvedTheme.approximateDaylight && (
            <p className="settings-note theme-muted-note">
              {t(
                "The theme uses daylight from 07:00 to 19:00. Choose a city to follow its sunrise and sunset instead.",
              )}
            </p>
          )}
        </section>
        <section
          className="theme-settings__subsection"
          id="settings-weather"
          aria-labelledby={`${headingId}-weather`}
        >
          <p className="eyebrow">{t("Weather / This device")}</p>
          <h2 id={`${headingId}-weather`}>{t("Weather in your theme")}</h2>
          <label className="theme-checkbox">
            <input
              type="checkbox"
              checked={environment.weatherEnabled}
              onChange={(event) =>
                updateEnvironment({
                  ...environment,
                  weatherEnabled: event.target.checked,
                  location: event.target.checked ? environment.location : null,
                })
              }
            />
            <span>
              {t("Use local weather")}{" "}
              <InfoTip label={t("About using local weather")}>
                {t(
                  "Let the Seasonal theme follow the weather in your city. Turning this off also clears your saved weather location.",
                )}
              </InfoTip>
            </span>
          </label>
          <WeatherLocationCard
            location={environment.location}
            weather={theme.weather}
            status={theme.weatherStatus}
            enabled={environment.weatherEnabled}
            cinematic={cinematic}
            preview={theme.appearance.weatherOverride}
            locale={locale}
            timeZone={timeZone}
            onRefresh={theme.refreshWeather}
            error={theme.weatherError}
          />
          <p className="settings-note theme-saved-note">
            {t(
              "If you use your location, your home server sends your approximate location to Open-Meteo. To keep your device’s location private, search for a city instead.",
            )}
          </p>
          {environment.weatherEnabled && (
            <div className="form-stack">
              <div className="theme-location-search">
                <label className="field">
                  <span>{t("City")}</span>
                  <input
                    type="search"
                    autoComplete="off"
                    value={query}
                    maxLength={100}
                    placeholder={t("Search for a city…")}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <button
                  className="theme-location-action"
                  type="button"
                  aria-label={t("Use my location")}
                  title={
                    locating
                      ? t("Finding your location…")
                      : t("Use my location")
                  }
                  aria-busy={locating}
                  disabled={locating}
                  onClick={locate}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="6" />
                    <circle cx="12" cy="12" r="2" />
                    <path d="M12 2v4m0 12v4M2 12h4m12 0h4" />
                  </svg>
                </button>
              </div>
              {locating && (
                <p className="settings-note" role="status">
                  {t("Finding your location…")}
                </p>
              )}
              {searching && <p role="status">{t("Finding cities…")}</p>}
              {locations.length > 0 && (
                <ul
                  className="theme-location-results"
                  aria-label={t("Matching cities")}
                >
                  {locations.map((location) => (
                    <li key={location.id}>
                      <button
                        className="button button--ghost"
                        type="button"
                        onClick={() => chooseLocation(location)}
                      >
                        {location.label} <small>{location.timezone}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {searchComplete && !searching && locations.length === 0 && (
                <p role="status">
                  {t(
                    "No matching city. Try a nearby city or add a country name.",
                  )}
                </p>
              )}
              {searchError && <p role="alert">{searchError}</p>}
            </div>
          )}
          <p className="settings-note theme-muted-note theme-saved-note">
            {t("Weather data by")}{" "}
            <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
              Open-Meteo
            </a>{" "}
            ·{" "}
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noreferrer"
            >
              CC BY 4.0
            </a>
            {t(". Conditions are adapted into background effects.")}{" "}
          </p>
        </section>
      </section>
      {theme.storageError && <p role="alert">{theme.storageError}</p>}
    </>
  );
}
