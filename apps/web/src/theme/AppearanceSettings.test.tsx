import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AppearancePreferencesSchema,
  WeatherLocationSchema,
  WeatherSnapshotSchema,
  type AppearancePreferences,
} from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { AppearanceSettings } from "./AppearanceSettings";
import { ThemeProvider, useTheme } from "./ThemeProvider";
import {
  CHOOSER_APPEARANCE_STORAGE_KEY,
  DEVICE_ENVIRONMENT_STORAGE_KEY,
  defaultDeviceEnvironment,
  type DeviceEnvironment,
} from "./storage";

const { ambientBackground } = vi.hoisted(() => ({
  ambientBackground: vi.fn((_props: unknown) => null),
}));
vi.mock("./AmbientBackground", () => ({
  AmbientBackground: ambientBackground,
}));

const location = WeatherLocationSchema.parse({
  id: "prague",
  label: "Prague, Czechia",
  name: "Prague",
  address: "Prague, Central Bohemia",
  country: "Czechia",
  countryCode: "CZ",
  latitude: 50.083,
  longitude: 14.437,
  timezone: "Europe/Prague",
});
const geolocationDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "geolocation",
);

function EnvironmentProbe() {
  const theme = useTheme();
  return (
    <>
      <output data-testid="environment">
        {JSON.stringify(theme.environment)}
      </output>
      <output data-testid="appearance">
        {JSON.stringify(theme.appearance)}
      </output>
    </>
  );
}

function appearance(): AppearancePreferences {
  return JSON.parse(screen.getByTestId("appearance").textContent ?? "null");
}

function environment(): DeviceEnvironment {
  return JSON.parse(screen.getByTestId("environment").textContent ?? "null");
}

function renderSettings(
  locale: "en" | "cs" = "en",
  overrides: Partial<StreamerApi> = {},
) {
  const getCurrentPosition = vi.fn();
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition },
  });
  const api = {
    searchEnvironmentLocations: vi
      .fn()
      .mockResolvedValue({ items: [location] }),
    getEnvironmentWeather: vi.fn().mockResolvedValue({
      status: "unavailable",
      weather: null,
      attribution: {
        name: "Open-Meteo",
        url: "https://open-meteo.com/",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      },
    }),
    ...overrides,
  } as unknown as StreamerApi;
  render(
    <ThemeProvider api={api} profile={null} onProfileUpdated={vi.fn()}>
      <AppearanceSettings api={api} locale={locale} />
      <EnvironmentProbe />
    </ThemeProvider>,
  );
  return { api, getCurrentPosition };
}

afterEach(() => {
  Reflect.deleteProperty(window, "streamerDeviceLocation");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (geolocationDescriptor) {
    Object.defineProperty(navigator, "geolocation", geolocationDescriptor);
  } else {
    Reflect.deleteProperty(navigator, "geolocation");
  }
});

describe("appearance settings", () => {
  it("keeps weather opt-in, lets the viewer select a city, and stores coarse coordinates", async () => {
    const { api, getCurrentPosition } = renderSettings();
    expect(screen.getByLabelText("Auto-detect")).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: /^Use local weather\b/ }),
    ).not.toBeChecked();
    expect(api.getEnvironmentWeather).not.toHaveBeenCalled();
    expect(getCurrentPosition).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("checkbox", { name: /^Use local weather\b/ }),
    );
    expect(api.getEnvironmentWeather).not.toHaveBeenCalled();
    const locate = screen.getByRole("button", { name: "Use my location" });
    expect(locate).toHaveAttribute("title", "Use my location");
    expect(locate.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(
      screen.getByLabelText("City").closest(".theme-location-search"),
    ).toContainElement(locate);
    fireEvent.change(screen.getByLabelText("City"), {
      target: { value: "Prague" },
    });
    const city = await screen.findByRole("button", { name: /Prague, Czechia/ });
    expect(api.searchEnvironmentLocations).toHaveBeenCalledWith(
      "Prague",
      "en",
      expect.any(AbortSignal),
    );
    fireEvent.click(city);
    await waitFor(() =>
      expect(api.getEnvironmentWeather).toHaveBeenCalledTimes(1),
    );
    expect(api.getEnvironmentWeather).toHaveBeenCalledWith(
      50.08,
      14.44,
      expect.any(AbortSignal),
    );
    expect(environment().location).toEqual({
      ...location,
      latitude: 50.08,
      longitude: 14.44,
    });
    const weatherCard = screen.getByRole("article");
    expect(
      within(weatherCard).getByRole("heading", { name: "Prague" }),
    ).toBeInTheDocument();
    expect(
      within(weatherCard).getByText("Prague, Central Bohemia"),
    ).toBeInTheDocument();
    expect(within(weatherCard).getByText("Czechia")).toBeInTheDocument();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /^Use local weather\b/ }),
    );
    expect(environment()).toMatchObject({
      weatherEnabled: false,
      location: null,
    });
    expect(
      JSON.parse(
        localStorage.getItem(DEVICE_ENVIRONMENT_STORAGE_KEY) ?? "null",
      ),
    ).toMatchObject({ weatherEnabled: false, location: null });
  });

  it("rejects a DST gap and requires an explicit offset for a repeated local time", () => {
    const { getCurrentPosition } = renderSettings("cs");
    fireEvent.click(screen.getByLabelText("Autodetekce"));
    fireEvent.change(screen.getByLabelText("Časové pásmo"), {
      target: { value: "Europe/Prague" },
    });
    const originalAnchor = environment().manualClock;
    fireEvent.change(screen.getByLabelText("Místní datum a čas"), {
      target: { value: "2026-03-29T02:30" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Uložit nastavení času" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Při posunu hodin dopředu tento čas neexistuje",
    );
    expect(environment().manualClock).toEqual(originalAnchor);

    fireEvent.change(screen.getByLabelText("Místní datum a čas"), {
      target: { value: "2026-10-25T02:30" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Uložit nastavení času" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "vyberte, který ze dvou časů máte na mysli",
    );
    expect(environment().manualClock).toEqual(originalAnchor);
    fireEvent.click(screen.getByLabelText("UTC+01:00"));
    fireEvent.click(
      screen.getByRole("button", { name: "Uložit nastavení času" }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(environment()).toMatchObject({
      autoDetectTime: false,
      timeZone: "Europe/Prague",
      manualClock: { instant: "2026-10-25T01:30:00.000Z" },
    });
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it("preserves the manual instant when only timezone changes and restores autodetection", () => {
    const anchor = {
      instant: "2026-12-31T23:30:00.000Z",
      setAt: new Date().toISOString(),
    };
    localStorage.setItem(
      DEVICE_ENVIRONMENT_STORAGE_KEY,
      JSON.stringify({
        ...defaultDeviceEnvironment(),
        autoDetectTime: false,
        timeZone: "UTC",
        manualClock: anchor,
      }),
    );
    renderSettings();
    fireEvent.change(screen.getByLabelText("Timezone"), {
      target: { value: "Pacific/Auckland" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save time settings" }));
    expect(environment().timeZone).toBe("Pacific/Auckland");
    expect(environment().manualClock).toEqual(anchor);
    fireEvent.click(screen.getByLabelText("Auto-detect"));
    expect(environment()).toMatchObject({
      autoDetectTime: true,
      manualClock: null,
    });
    expect(screen.queryByLabelText("Timezone")).not.toBeInTheDocument();
  });

  it("discards a location permission result after weather has been disabled", () => {
    const { api, getCurrentPosition } = renderSettings();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /^Use local weather\b/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Use my location" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Use my location" }),
    ).toHaveAttribute("aria-busy", "true");
    const success = getCurrentPosition.mock.calls[0]![0] as PositionCallback;
    fireEvent.click(
      screen.getByRole("checkbox", { name: /^Use local weather\b/ }),
    );
    act(() => {
      success({
        coords: { latitude: 50.083, longitude: 14.437 },
      } as GeolocationPosition);
    });
    expect(environment()).toMatchObject({
      weatherEnabled: false,
      location: null,
    });
    expect(api.getEnvironmentWeather).not.toHaveBeenCalled();
  });

  it("uses one toggle for system motion changes and the device exception", () => {
    const query = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal("matchMedia", () => query);
    renderSettings();
    const optimize = screen.getByLabelText("Optimize for speed and smoothness");
    const enabled = () => ambientBackground.mock.calls.at(-1)?.[0];
    expect(
      screen.queryByLabelText("Allow theme animations on this device"),
    ).toBeNull();
    expect(screen.queryByLabelText("Ambient motion")).toBeNull();
    expect(optimize).toBeChecked();
    expect(enabled()).toMatchObject({ enabled: false });
    expect(appearance().optimizePerformance).toBe(false);

    query.matches = false;
    act(() => {
      query.dispatchEvent(new Event("change"));
    });
    expect(optimize).not.toBeChecked();
    expect(enabled()).toMatchObject({ enabled: true });
    fireEvent.change(screen.getByLabelText("Weather influence"), {
      target: { value: "storm" },
    });
    query.matches = true;
    act(() => {
      query.dispatchEvent(new Event("change"));
    });
    expect(optimize).toBeChecked();
    expect(enabled()).toMatchObject({ enabled: false });

    fireEvent.click(optimize);
    expect(optimize).not.toBeChecked();
    expect(enabled()).toMatchObject({ enabled: true });
    expect(
      JSON.parse(localStorage.getItem(DEVICE_ENVIRONMENT_STORAGE_KEY)!),
    ).toMatchObject({ animateDespiteReducedMotion: true });
    fireEvent.click(optimize);
    expect(appearance().optimizePerformance).toBe(true);
    expect(enabled()).toMatchObject({ enabled: false });
    expect(environment().animateDespiteReducedMotion).toBeFalsy();
  });

  it("restores motion with one click for a profile with the old ambient switch off", () => {
    localStorage.setItem(
      CHOOSER_APPEARANCE_STORAGE_KEY,
      JSON.stringify({ ambientMotion: false }),
    );
    renderSettings();
    const optimize = screen.getByLabelText("Optimize for speed and smoothness");
    expect(optimize).toBeChecked();
    fireEvent.click(optimize);
    expect(appearance()).toMatchObject({
      ambientMotion: true,
      optimizePerformance: false,
    });
    expect(ambientBackground.mock.calls.at(-1)?.[0]).toMatchObject({
      enabled: true,
    });
    expect(localStorage.getItem(DEVICE_ENVIRONMENT_STORAGE_KEY)).toBeNull();
  });

  it("previews a chosen season, weather and lighting without sharing a location", () => {
    const { api, getCurrentPosition } = renderSettings();
    fireEvent.change(screen.getByLabelText("Season"), {
      target: { value: "christmas" },
    });
    fireEvent.change(screen.getByLabelText("Weather influence"), {
      target: { value: "rain" },
    });
    fireEvent.change(screen.getByLabelText("Lighting"), {
      target: { value: "night" },
    });
    expect(appearance()).toEqual(
      AppearancePreferencesSchema.parse({
        mode: "christmas",
        weatherOverride: "rain",
        daylightOverride: "night",
      }),
    );
    expect(document.documentElement).toHaveAttribute("data-theme", "christmas");
    expect(document.documentElement).toHaveAttribute("data-weather", "rain");
    expect(document.documentElement).toHaveAttribute("data-period", "night");
    expect(screen.getByText(/rain preview/)).toBeInTheDocument();
    expect(environment()).toMatchObject({
      weatherEnabled: false,
      location: null,
    });
    expect(api.getEnvironmentWeather).not.toHaveBeenCalled();
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it("keeps city search available after geolocation permission is denied", () => {
    const { getCurrentPosition } = renderSettings();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /^Use local weather\b/ }),
    );
    const locate = screen.getByRole("button", { name: "Use my location" });
    fireEvent.click(locate);
    const fail = getCurrentPosition.mock.calls[0]![1] as PositionErrorCallback;
    act(() =>
      fail({
        code: 1,
        message: "Permission denied",
      } as GeolocationPositionError),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "permission was denied",
    );
    expect(screen.getByLabelText("City")).toBeEnabled();
    expect(locate).toBeEnabled();
    expect(locate).toHaveAttribute("aria-busy", "false");
    expect(environment().location).toBeNull();
  });

  it("uses the desktop location bridge and reports Windows permission errors", async () => {
    const locate = vi
      .fn()
      .mockResolvedValue({ error: "Windows denied location access." });
    Object.defineProperty(window, "streamerDeviceLocation", {
      configurable: true,
      value: { locate },
    });
    const { getCurrentPosition } = renderSettings();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /^Use local weather\b/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Windows denied location access.",
    );
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(screen.getByLabelText("City")).toBeEnabled();
  });

  it("saves the approximate location returned by the desktop bridge", async () => {
    Object.defineProperty(window, "streamerDeviceLocation", {
      configurable: true,
      value: {
        locate: vi
          .fn()
          .mockResolvedValue({ latitude: 50.083, longitude: 14.437 }),
      },
    });
    renderSettings();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /^Use local weather\b/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
    await waitFor(() =>
      expect(environment().location).toMatchObject({
        latitude: 50.08,
        longitude: 14.44,
      }),
    );
  });

  it("fixes the current three axes, restores them after Cinematic, and can return to automatic", () => {
    localStorage.setItem(
      DEVICE_ENVIRONMENT_STORAGE_KEY,
      JSON.stringify({
        ...defaultDeviceEnvironment(),
        autoDetectTime: false,
        timeZone: "UTC",
        manualClock: {
          instant: "2026-10-20T10:00:00.000Z",
          setAt: new Date().toISOString(),
        },
      }),
    );
    const { api } = renderSettings();
    expect(document.documentElement).toHaveAttribute("data-theme", "autumn");
    expect(document.documentElement).toHaveAttribute("data-period", "day");
    fireEvent.click(screen.getByLabelText("Optimize for speed and smoothness"));
    const fixTheme = screen.getByRole("checkbox", {
      name: /^Use current theme as fixed\b/,
    });
    fireEvent.click(fixTheme);
    const pinned = AppearancePreferencesSchema.parse({
      mode: "autumn",
      optimizePerformance: true,
      weatherOverride: "clear",
      daylightOverride: "day",
    });
    expect(appearance()).toEqual(pinned);
    expect(
      screen.getByRole("checkbox", { name: /^Use current theme as fixed\b/ }),
    ).toBeChecked();
    expect(
      screen
        .getByRole("checkbox", { name: /^Use current theme as fixed\b/ })
        .closest("label")
        ?.querySelector("svg"),
    ).toHaveAttribute("data-lock-state", "locked");
    expect(
      screen.getByText(/season, weather and lighting will stay/),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Theme"), {
      target: { value: "cinematic" },
    });
    expect(screen.getByLabelText("Season")).toBeDisabled();
    expect(screen.getByLabelText("Weather influence")).toBeDisabled();
    expect(screen.getByLabelText("Lighting")).toBeDisabled();
    expect(appearance()).toEqual({ ...pinned, mode: "cinematic" });
    fireEvent.change(screen.getByLabelText("Theme"), {
      target: { value: "auto" },
    });
    expect(appearance()).toEqual(pinned);

    act(() => {
      localStorage.setItem(
        DEVICE_ENVIRONMENT_STORAGE_KEY,
        JSON.stringify({
          ...environment(),
          manualClock: {
            instant: "2027-04-01T23:00:00.000Z",
            setAt: new Date().toISOString(),
          },
        }),
      );
      window.dispatchEvent(
        new StorageEvent("storage", { key: DEVICE_ENVIRONMENT_STORAGE_KEY }),
      );
    });
    expect(document.documentElement).toHaveAttribute("data-theme", "autumn");
    expect(document.documentElement).toHaveAttribute("data-period", "day");
    fireEvent.click(
      screen.getByRole("checkbox", { name: /^Use current theme as fixed\b/ }),
    );
    expect(appearance()).toEqual(
      AppearancePreferencesSchema.parse({ optimizePerformance: true }),
    );
    expect(document.documentElement).toHaveAttribute("data-theme", "spring");
    expect(document.documentElement).toHaveAttribute("data-period", "night");
    expect(
      screen.queryByText(/season, weather and lighting will stay/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: /^Use current theme as fixed\b/ }),
    ).not.toBeChecked();
    expect(api.getEnvironmentWeather).not.toHaveBeenCalled();
  });

  it("groups Local time and Weather in your theme in one card below Appearance", () => {
    renderSettings();
    const card = screen.getByRole("region", { name: "Appearance" });
    expect(
      within(card).getByRole("heading", { name: "Appearance", level: 2 }),
    ).toBeInTheDocument();
    expect(
      within(card).getByRole("heading", { name: "Theme", level: 3 }),
    ).toBeInTheDocument();
    const device = screen.getByRole("region", {
      name: "Time and weather settings",
    });
    expect(card.nextElementSibling).toBe(device);
    const time = within(device).getByRole("region", { name: "Local time" });
    expect(time).toHaveAttribute("id", "settings-time");
    expect(
      within(time).getByRole("heading", { name: "Local time", level: 2 }),
    ).toBeInTheDocument();
    const weather = within(device).getByRole("region", {
      name: "Weather in your theme",
    });
    expect(weather).toHaveAttribute("id", "settings-weather");
    expect(
      within(weather).getByRole("heading", {
        name: "Weather in your theme",
        level: 2,
      }),
    ).toBeInTheDocument();
    expect(time.nextElementSibling).toBe(weather);
    expect(device.querySelectorAll(".profile-page__section")).toHaveLength(0);
    expect(within(weather).getByRole("article").previousElementSibling).toBe(
      within(weather)
        .getByRole("checkbox", { name: /^Use local weather\b/ })
        .closest("label"),
    );
    expect(card.querySelectorAll(".profile-page__section")).toHaveLength(0);
  });

  it("shows a clock with running seconds without restarting the ambient background or resetting a time draft", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-21T12:34:56.250Z"));
    localStorage.setItem(
      DEVICE_ENVIRONMENT_STORAGE_KEY,
      JSON.stringify({
        ...defaultDeviceEnvironment(),
        autoDetectTime: false,
        timeZone: "UTC",
        manualClock: {
          instant: "2026-10-21T12:34:56.250Z",
          setAt: "2026-10-21T12:34:56.250Z",
        },
      }),
    );
    renderSettings();
    const time = screen
      .getByRole("region", { name: "Local time" })
      .querySelector("time");
    expect(time).toHaveAttribute("datetime", "2026-10-21T12:34:56.250Z");
    expect(time).toHaveTextContent("12:34:56");
    fireEvent.change(screen.getByLabelText("Local date and time"), {
      target: { value: "2027-02-01T11:15" },
    });
    const backgroundRenders = ambientBackground.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(time).toHaveTextContent("12:34:58");
    expect(time).toHaveAttribute("datetime", "2026-10-21T12:34:58.000Z");
    expect(screen.getByLabelText("Local date and time")).toHaveValue(
      "2027-02-01T11:15",
    );
    expect(ambientBackground).toHaveBeenCalledTimes(backgroundRenders);
  });

  it("keeps observed weather ages on real time while the appearance clock is simulated", async () => {
    const now = new Date().toISOString();
    localStorage.setItem(
      DEVICE_ENVIRONMENT_STORAGE_KEY,
      JSON.stringify({
        ...defaultDeviceEnvironment(),
        autoDetectTime: false,
        timeZone: "UTC",
        manualClock: { instant: "2035-01-01T12:00:00.000Z", setAt: now },
        weatherEnabled: true,
        location,
      }),
    );
    const observed = WeatherSnapshotSchema.parse({
      condition: "rain",
      precipitation: 1,
      cloudCover: 90,
      observedAt: now,
      fetchedAt: now,
      isDay: true,
      timezone: "Europe/Prague",
      solar: [],
    });
    renderSettings("en", {
      getEnvironmentWeather: vi.fn().mockResolvedValue({
        status: "fresh",
        weather: observed,
        attribution: {
          name: "Open-Meteo",
          url: "https://open-meteo.com/",
          licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
        },
      }),
    });
    expect(await screen.findByText("Rain")).toBeInTheDocument();
    expect(screen.getByRole("article")).toHaveTextContent(
      "Fresh · Observed just now",
    );
    expect(
      screen.getByRole("region", { name: "Local time" }).querySelector("time")
        ?.dateTime,
    ).toContain("2035-01-01");
  });
});
