import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  AppearancePreferencesSchema,
  DEFAULT_PLAYBACK_PREFERENCES,
  ViewerProfileSchema,
  mergeAppearancePreferences,
  type UpdateViewerProfile,
  type ViewerProfile,
} from "@streamer-ai/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import type { StreamerApi } from "./api/client";
import { CHOOSER_APPEARANCE_STORAGE_KEY } from "./theme/storage";

vi.mock("./components/IntegrationManager", () => ({
  IntegrationManager: () => null,
}));
vi.mock("./components/AgentBackendSettings", () => ({
  AgentBackendSettings: () => null,
}));

const original = ViewerProfileSchema.parse({
  id: "alex",
  name: "Alex",
  onboardingComplete: true,
  locale: "en",
  genres: [],
  prompt: "",
  playback: DEFAULT_PLAYBACK_PREFERENCES,
  appearance: {
    mode: "cinematic",
    seasonalMode: "winter",
    ambientMotion: false,
  },
});

function createApi(): StreamerApi {
  return {
    getSetupStatus: vi.fn().mockResolvedValue({
      complete: true,
      tmdb: "not-configured",
      webshare: "not-configured",
      localAi: "not-configured",
      playback: false,
    }),
    getProfiles: vi.fn().mockResolvedValue({ items: [original], limit: 5 }),
    getOfflineDownloads: vi.fn().mockResolvedValue({ items: [] }),
    getHome: vi.fn().mockResolvedValue({
      profileId: "alex",
      mode: "preview",
      generatedAt: new Date().toISOString(),
      sections: [],
    }),
    getAgentSelection: vi.fn().mockResolvedValue({
      mode: "disabled",
      provider: "ollama",
      available: false,
      code: "DISABLED",
      message: "No agent selected.",
    }),
    completeSetup: vi.fn().mockResolvedValue(undefined),
    updateProfile: vi.fn(),
  } as unknown as StreamerApi;
}

function topbarTheme() {
  return within(screen.getByRole("banner")).getByLabelText("Theme");
}

function chooserAppearance() {
  return JSON.parse(
    localStorage.getItem(CHOOSER_APPEARANCE_STORAGE_KEY) ?? "null",
  );
}

afterEach(() => {
  localStorage.removeItem("streamerai.uiLanguage");
  Reflect.deleteProperty(window, "streamerDesktop");
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

it("keeps a device language across reloads and saves the viewer language independently", async () => {
  const api = createApi();
  vi.mocked(api.updateProfile).mockImplementation(async (_id, patch) => ({
    ...original,
    locale: patch.locale ?? original.locale,
  }));
  const view = render(<App api={api} />);
  fireEvent.change(
    await screen.findByRole("combobox", { name: "Interface language" }),
    { target: { value: "cs" } },
  );
  expect(await screen.findByText("Kdo se dívá?")).toBeInTheDocument();
  expect(document.documentElement.lang).toBe("cs");
  expect(api.getProfiles).toHaveBeenCalledTimes(1);
  view.unmount();
  window.history.replaceState({}, "", "/settings");
  render(<App api={api} />);
  expect(
    await screen.findByRole("combobox", { name: "Jazyk rozhraní" }),
  ).toHaveValue("cs");
  fireEvent.click(await screen.findByRole("button", { name: /Alex/ }));
  expect(document.documentElement.lang).toBe("en");
  fireEvent.change(
    await screen.findByLabelText("Preferred interface language"),
    { target: { value: "de" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
  expect(
    await screen.findByRole("button", { name: "Profilmenü für Alex" }),
  ).toBeInTheDocument();
  expect(document.documentElement.lang).toBe("de");
  expect(localStorage.getItem("streamerai.uiLanguage")).toBe("cs");
  expect(api.updateProfile).toHaveBeenCalledWith(
    "alex",
    expect.objectContaining({ locale: "de", playback: original.playback }),
  );
});

describe("application appearance synchronization", () => {
  it("keeps labels on navigation icons and returns keyboard focus when the profile menu closes", async () => {
    render(<App api={createApi()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Alex/ }));
    const nav = within(
      await screen.findByRole("navigation", { name: "Primary navigation" }),
    );
    for (const name of ["Home", "Library", "Downloads", "Fast search"]) {
      expect(
        nav.getByRole("button", { name }).querySelector("svg"),
      ).toHaveAttribute("aria-hidden", "true");
    }
    const avatar = screen.getByRole("button", {
      name: "Profile menu for Alex",
    });
    fireEvent.click(avatar);
    expect(screen.getByRole("menuitem", { name: "Profile" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Settings" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(avatar).toHaveFocus();
  });

  it("saves the performance toggle for the viewer and keeps the selected seasonal look", async () => {
    window.history.replaceState({}, "", "/settings");
    const api = createApi();
    const rainyWinter = {
      ...original,
      locale: "cs" as const,
      appearance: AppearancePreferencesSchema.parse({
        mode: "winter",
        weatherOverride: "rain",
        daylightOverride: "day",
      }),
    };
    vi.mocked(api.getProfiles).mockResolvedValue({
      items: [rainyWinter],
      limit: 5,
    });
    vi.mocked(api.updateProfile).mockImplementation(async (_id, patch) => ({
      ...rainyWinter,
      appearance: mergeAppearancePreferences(
        rainyWinter.appearance,
        patch.appearance ?? {},
      ),
    }));
    const { container } = render(<App api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Alex/ }));
    const label = "Optimalizace pro rychlost a plynulost";
    const toggle = screen.getByRole("checkbox", { name: label });
    expect(toggle).toHaveAccessibleDescription(
      /Vyhledávání, agent i načítání zůstanou animované/,
    );
    const particles = () =>
      container.querySelector(".theme-ambient__particles");
    expect(toggle).not.toBeChecked();
    expect(particles()).not.toHaveAttribute("hidden");

    fireEvent.click(toggle);
    expect(particles()).toHaveAttribute("hidden");
    expect(document.documentElement).toHaveAttribute("data-theme", "winter");
    expect(document.documentElement).toHaveAttribute("data-weather", "rain");
    expect(document.documentElement).toHaveAttribute("data-period", "day");
    expect(
      container.querySelector(".theme-ambient__wet-glass"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(chooserAppearance()).toEqual({
        ...rainyWinter.appearance,
        optimizePerformance: true,
      }),
    );
    expect(api.updateProfile).toHaveBeenLastCalledWith("alex", {
      appearance: { optimizePerformance: true },
    });

    fireEvent.click(screen.getByRole("button", { name: "Domů" }));
    expect(
      container.querySelector(".winter-search-ice"),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector(".theme-search-splash"),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Nabídka profilu Alex" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Nastavení" }));
    const savedToggle = screen.getByRole("checkbox", { name: label });
    expect(savedToggle).toBeChecked();
    fireEvent.click(savedToggle);
    expect(particles()).not.toHaveAttribute("hidden");
    await waitFor(() =>
      expect(chooserAppearance()).toEqual(rainyWinter.appearance),
    );
    fireEvent.click(screen.getByRole("button", { name: "Domů" }));
    expect(container.querySelector(".winter-search-ice")).toBeInTheDocument();
    expect(container.querySelector(".theme-search-splash")).toBeInTheDocument();
  });

  it("stops the browser viewer and restarts at profile selection if the tab stays open", async () => {
    const api = createApi();
    const closeTab = vi.spyOn(window, "close").mockImplementation(() => {
      throw new Error("Blocked");
    });
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Alex/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Profile menu for Alex" }),
    );
    vi.useFakeTimers();
    try {
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Exit application" }),
      );
      expect(closeTab).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(closeTab).toHaveBeenCalledOnce();
      expect(screen.queryByRole("banner")).toBeNull();
      const restart = screen.getByRole("button", {
        name: "Restart StreamerAI",
      });
      vi.mocked(api.getHome).mockClear();
      vi.mocked(api.getOfflineDownloads).mockClear();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120000);
      });
      expect(api.getHome).not.toHaveBeenCalled();
      expect(api.getOfflineDownloads).not.toHaveBeenCalled();
      fireEvent.click(restart);
    } finally {
      vi.useRealTimers();
    }
    expect(await screen.findByRole("button", { name: /Alex/ })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Restart StreamerAI" }),
    ).toBeNull();
  });

  it("offers server selection on the chooser and keeps exit in the profile menu", async () => {
    const desktop = {
      quit: vi.fn().mockResolvedValue(undefined),
      chooseServer: vi.fn().mockResolvedValue(undefined),
    };
    Object.defineProperty(window, "streamerDesktop", {
      configurable: true,
      value: desktop,
    });
    render(<App api={createApi()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Choose home server" }),
    );
    expect(desktop.chooseServer).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: /Alex/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Profile menu for Alex" }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "Choose home server" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Exit application" }));
    expect(desktop.quit).toHaveBeenCalledOnce();
  });
  it("keeps a new topbar theme when an older profile detail save replies late", async () => {
    window.history.replaceState({}, "", "/preferences");
    const api = createApi();
    let finishDetails!: (profile: ViewerProfile) => void;
    const details = new Promise<ViewerProfile>((resolve) => {
      finishDetails = resolve;
    });
    vi.mocked(api.updateProfile).mockImplementation(
      async (_id, patch: UpdateViewerProfile) => {
        if (patch.appearance) {
          return {
            ...original,
            appearance: mergeAppearancePreferences(
              original.appearance,
              patch.appearance,
            ),
          };
        }
        return details;
      },
    );
    render(<App api={api} />);
    const alex = await screen.findByRole("button", { name: /Alex/ });
    expect(
      within(screen.getByLabelText("Theme")).getAllByRole("option"),
    ).toHaveLength(2);
    fireEvent.click(alex);
    expect(within(topbarTheme()).getAllByRole("option")).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("What do you like to watch?"), {
      target: { value: "Rich dialogue." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    fireEvent.change(topbarTheme(), { target: { value: "auto" } });
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(chooserAppearance()).toEqual(
        AppearancePreferencesSchema.parse({
          mode: "winter",
          ambientMotion: false,
        }),
      ),
    );
    await act(async () =>
      finishDetails({ ...original, prompt: "Rich dialogue." }),
    );
    expect(topbarTheme()).toHaveValue("auto");
    expect(document.documentElement).toHaveAttribute("data-theme", "winter");
    expect(chooserAppearance()).toEqual(
      AppearancePreferencesSchema.parse({
        mode: "winter",
        ambientMotion: false,
      }),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Profile menu for Alex" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Switch profile" }));
    fireEvent.click(await screen.findByRole("button", { name: /Alex/ }));
    expect(topbarTheme()).toHaveValue("auto");
    fireEvent.click(
      screen.getByRole("button", { name: "Profile menu for Alex" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Preferences" }));
    expect(screen.getByLabelText("What do you like to watch?")).toHaveValue(
      "Rich dialogue.",
    );
  });

  it("keeps a successful onboarding rerun theme when profile refresh fails", async () => {
    window.history.replaceState({}, "", "/settings");
    const api = createApi();
    vi.mocked(api.getProfiles)
      .mockResolvedValueOnce({ items: [original], limit: 5 })
      .mockRejectedValue(new Error("Profile refresh unavailable."));
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Alex/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Run the setup guide again" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Start setup/ }));
    fireEvent.change(screen.getByLabelText("Theme"), {
      target: { value: "christmas" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }));
    fireEvent.click(screen.getByRole("button", { name: /Enter StreamerAI/ }));
    await waitFor(() =>
      expect(api.completeSetup).toHaveBeenCalledWith(
        expect.objectContaining({
          profileId: "alex",
          profile: expect.objectContaining({
            appearance: AppearancePreferencesSchema.parse({
              mode: "christmas",
              ambientMotion: false,
            }),
          }),
        }),
      ),
    );
    await waitFor(() => expect(api.getProfiles).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByRole("heading", { name: "Settings" }),
    ).toBeInTheDocument();
    expect(topbarTheme()).toHaveValue("auto");
    expect(document.documentElement).toHaveAttribute("data-theme", "christmas");
    expect(chooserAppearance()).toEqual(
      AppearancePreferencesSchema.parse({
        mode: "christmas",
        ambientMotion: false,
      }),
    );
  });
});
