import { type Translate, useTranslation } from "../i18n";
import type {
  EnvironmentWeatherResponse,
  WeatherCondition,
  WeatherLocation,
  WeatherOverride,
  WeatherSnapshot,
} from "@streamer-ai/contracts";
import { Icon } from "../components/Icon";

const conditions: Record<WeatherCondition, string> = {
  clear: "Clear",
  cloudy: "Cloudy",
  fog: "Fog",
  rain: "Rain",
  snow: "Snow",
  storm: "Storm",
  unknown: "Unknown conditions",
};

function ConditionIcon({ condition }: { condition: WeatherCondition }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      {condition === "clear" ? (
        <>
          <circle cx="20" cy="20" r="7" />
          <path d="M20 5v4m0 22v4M5 20h4m22 0h4M9.4 9.4l2.9 2.9m15.4 15.4 2.9 2.9M9.4 30.6l2.9-2.9m15.4-15.4 2.9-2.9" />
        </>
      ) : (
        <>
          <path d="M11 26a6 6 0 0 1-1-11.9A9 9 0 0 1 27.5 12 7 7 0 0 1 29 26H11Z" />
          {condition === "rain" && <path d="m13 30-2 5m10-5-2 5m10-5-2 5" />}
          {condition === "snow" && (
            <path d="M13 29v7m-3.1-5.3 6.2 3.6m0-3.6-6.2 3.6M27 29v7m-3.1-5.3 6.2 3.6m0-3.6-6.2 3.6" />
          )}
          {condition === "fog" && <path d="M8 30h24M12 35h16" />}
          {condition === "storm" && <path d="m22 26-5 7h6l-4 6" />}
        </>
      )}
    </svg>
  );
}

function ageLabel(t: Translate, instant: string, now: Date): string {
  const minutes = Math.max(
    0,
    Math.floor((now.getTime() - Date.parse(instant)) / 60_000),
  );
  if (minutes === 0) return t("just now");
  if (minutes < 60) return t("{0} min ago", minutes);
  const hours = Math.floor(minutes / 60);
  return hours === 1 ? t("1 hour ago") : t("{0} hours ago", hours);
}

function countryName(
  t: Translate,
  location: WeatherLocation,
  locale: string,
): string {
  if (location.country) return location.country;
  if (location.countryCode) {
    try {
      return (
        new Intl.DisplayNames([locale], { type: "region" }).of(
          location.countryCode,
        ) ?? location.countryCode
      );
    } catch {
      return location.countryCode;
    }
  }
  return t("Country unavailable");
}

export function WeatherLocationCard({
  location,
  weather,
  status,
  enabled,
  cinematic,
  preview,
  locale,
  timeZone,
  onRefresh,
  error = "",
  now = new Date(),
}: {
  location: WeatherLocation | null;
  weather: WeatherSnapshot | null;
  status: "disabled" | "loading" | EnvironmentWeatherResponse["status"];
  enabled: boolean;
  cinematic: boolean;
  preview: WeatherOverride;
  locale: "en" | "cs" | "de";
  timeZone: string;
  onRefresh: () => void;
  error?: string;
  now?: Date;
}) {
  const t = useTranslation();
  const active = enabled && location !== null && !cinematic;
  const observation = active ? weather : null;
  const age = observation
    ? now.getTime() - Date.parse(observation.observedAt)
    : Infinity;
  const usableObservation = observation && age >= -300_000 && age <= 7_200_000;
  const stale = status !== "fresh" || age > 15 * 60_000;
  const state = !enabled
    ? t("Local weather is off.")
    : !location
      ? t("Choose a city to see local weather.")
      : cinematic
        ? t("The Cinematic theme doesn’t check the weather.")
        : status === "loading"
          ? t("Checking local weather…")
          : !usableObservation || status === "unavailable"
            ? t("Current weather is unavailable.")
            : stale
              ? t("This weather report is out of date. Refresh to check again.")
              : t("Local weather is up to date.");
  return (
    <article
      className="weather-location-card"
      aria-label={t("Weather at selected location")}
    >
      <div className="weather-location-card__identity">
        <div className="weather-location-card__icon">
          <ConditionIcon
            condition={usableObservation ? observation.condition : "unknown"}
          />
        </div>
        <div className="weather-location-card__place">
          <h4>
            {location?.name ?? location?.label ?? t("No location selected")}
          </h4>
          <p>
            {location?.address ??
              (location
                ? `${location.latitude.toFixed(2)}, ${location.longitude.toFixed(2)}`
                : t("Select a city or use your approximate location."))}
          </p>
          {location && (
            <p className="weather-location-card__country">
              {countryName(t, location, locale)}
            </p>
          )}
        </div>
        <button
          className="text-button weather-location-card__refresh"
          type="button"
          disabled={!active || status === "loading"}
          onClick={onRefresh}
        >
          <Icon name={status === "loading" ? "loading" : "updates"} size={16} />{" "}
          {t("Refresh weather")}
        </button>
      </div>
      <p className="weather-location-card__state" role="status">
        {state}
      </p>
      {observation && (
        <>
          <p className="weather-location-card__observation">
            <span>
              {usableObservation && status !== "unavailable"
                ? t("Observed weather")
                : t("Last observed weather")}
            </span>
            <strong>{t(conditions[observation.condition])}</strong>
          </p>
          <p className="weather-location-card__measurements">
            {t("Precipitation")}{" "}
            {observation.precipitation.toLocaleString(locale)}{" "}
            {t("mm · Cloud cover")}{" "}
            {observation.cloudCover.toLocaleString(locale)}%
          </p>
          <p className="weather-location-card__age">
            {stale || !usableObservation ? t("Stale") : t("Fresh")}{" "}
            {t("· Observed")} {ageLabel(t, observation.observedAt, now)}{" "}
            {t("at")}{" "}
            <time dateTime={observation.observedAt}>
              {new Date(observation.observedAt).toLocaleTimeString(locale, {
                timeZone,
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
            {" · "}
            {t("Updated")} {ageLabel(t, observation.fetchedAt, now)}
          </p>
        </>
      )}
      {!cinematic && preview !== "auto" && (
        <p className="weather-location-card__preview">
          {t("Background preview:")} {t(conditions[preview])}
          {t(". This does not change the weather observation.")}{" "}
        </p>
      )}
      {active && error && (
        <p className="weather-location-card__error" role="alert">
          <Icon name="warning" size={16} /> {error}
        </p>
      )}
    </article>
  );
}
