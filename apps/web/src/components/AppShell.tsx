import { useTranslation } from "../i18n";
import { ProfileAvatar } from "./ProfileAvatar";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CatalogTitle,
  EpisodeSelection,
  PlaybackGrant,
  ViewerProfile,
} from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { Brand } from "./Brand";
import { Icon } from "./Icon";
import { HomePage } from "./HomePage";
import { LibraryPage } from "./LibraryPage";
import { ProfilePages, type ProfilePage } from "./ProfilePages";
import { VideoPlayer } from "./VideoPlayer";
import { TitleDetail } from "./TitleDetail";
import { useDownloadManager } from "./DownloadManager";
import { DownloadPage } from "./DownloadPage";
import { FastSearchPage } from "./FastSearchPage";
import { useTheme } from "../theme/ThemeProvider";
import { ThemeSelect } from "../theme/ThemeSelect";
import { useToasts } from "./ToastProvider";

type Route = "home" | "library" | "downloads" | "search" | ProfilePage;

function routeFromLocation(): Route {
  const path = window.location.pathname.slice(1);
  return [
    "library",
    "downloads",
    "search",
    "settings",
    "preferences",
    "profile",
    "support",
    "statistics",
  ].includes(path)
    ? (path as Route)
    : "home";
}

export function AppShell({
  api,
  profile,
  onProfileUpdated,
  onSwitchAccount,
  onSignOut,
  onDeleteProfile,
  onRerunOnboarding,
  onIntegrationsChanged,
  playbackEnabled = false,
}: {
  api: StreamerApi;
  profile: ViewerProfile;
  onProfileUpdated: (profile: ViewerProfile) => void;
  onSwitchAccount: () => void;
  onSignOut?: () => Promise<void>;
  onDeleteProfile: () => Promise<void>;
  onRerunOnboarding: () => void;
  onIntegrationsChanged: () => void;
  playbackEnabled?: boolean;
}) {
  const t = useTranslation();
  const theme = useTheme();
  const { showToast } = useToasts();
  const setPlaybackActive = theme.setPlaybackActive;
  const [route, setRoute] = useState<Route>(routeFromLocation);
  const [homeVisit, setHomeVisit] = useState(0);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [activePlayback, setActivePlayback] = useState<{
    title: CatalogTitle;
    grant: PlaybackGrant;
    completedEpisodes?: number;
    episode?: EpisodeSelection;
    episodeTitle?: string;
  } | null>(null);
  const [playbackClosing, setPlaybackClosing] = useState(false);
  const [progressSave, setProgressSave] = useState<Promise<void>>();
  useEffect(() => {
    setPlaybackActive(activePlayback !== null);
    return () => setPlaybackActive(false);
  }, [activePlayback, setPlaybackActive]);
  const [detailTitle, setDetailTitle] = useState<CatalogTitle | null>(null);
  const [detailEpisode, setDetailEpisode] = useState<EpisodeSelection | null>(
    null,
  );
  const downloads = useDownloadManager();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const profileButtonRef = useRef<HTMLButtonElement>(null);
  const profileId = profile.id;
  const desktop = (
    window as Window & { streamerDesktop?: { quit?: () => Promise<void> } }
  ).streamerDesktop;
  const closeDetail = useCallback(() => {
    setDetailTitle(null);
    setDetailEpisode(null);
    setLibraryVersion((value) => value + 1);
  }, []);
  const openDetail = useCallback(
    (title: CatalogTitle, episode?: EpisodeSelection) => {
      void api.recordTitleOpen?.(profileId, title.id).catch(() => undefined);
      setDetailTitle(title);
      setDetailEpisode(episode ?? null);
    },
    [api, profileId],
  );
  const downloadSeries = useCallback(
    (title: CatalogTitle) => {
      downloads?.activateBatch(title);
    },
    [downloads],
  );
  useEffect(() => {
    if (downloads?.libraryRevision) setLibraryVersion((value) => value + 1);
  }, [downloads?.libraryRevision]);
  const playFromDetail = useCallback(
    async (
      title: CatalogTitle,
      episode?: EpisodeSelection,
      episodeTitle?: string,
      sourceId?: string,
      completedEpisodes = 0,
    ) => {
      const response = sourceId
        ? await api.preparePlayback(profileId, title.id, episode, sourceId)
        : await api.preparePlayback(profileId, title.id, episode);
      if (response.playback.sourceFallback) {
        showToast(
          response.playback.sourceFallback === "ai"
            ? t(
                "The selected source is unavailable. Playing the source chosen by AI.",
              )
            : t(
                "The selected source is unavailable. Playing the next best source.",
              ),
          "info",
        );
      }
      setPlaybackClosing(false);
      setActivePlayback({
        title,
        grant: response.playback,
        completedEpisodes,
        episode,
        episodeTitle,
      });
      return response.playback.sourceId;
    },
    [t, api, profileId, showToast],
  );

  useEffect(() => {
    const update = () => setRoute(routeFromLocation());
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const closeOutside = (event: PointerEvent | FocusEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node))
        setProfileMenuOpen(false);
    };
    const items = Array.from(
      profileMenuRef.current!.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]',
      ),
    );
    items[0]?.focus();
    const handleMenuKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setProfileMenuOpen(false);
        profileButtonRef.current?.focus();
        return;
      }
      const current = items.findIndex(
        (item) => item === document.activeElement,
      );
      if (current < 0) return;
      const destination = {
        ArrowDown: (current + 1) % items.length,
        ArrowUp: (current + items.length - 1) % items.length,
        Home: 0,
        End: items.length - 1,
      }[event.key];
      if (destination !== undefined) {
        event.preventDefault();
        items[destination]?.focus();
      }
    };
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("focusin", closeOutside);
    window.addEventListener("keydown", handleMenuKey);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("focusin", closeOutside);
      window.removeEventListener("keydown", handleMenuKey);
    };
  }, [profileMenuOpen]);

  const navigate = (next: Route) => {
    window.history.pushState({}, "", next === "home" ? "/" : `/${next}`);
    if (next === "home") setHomeVisit((visit) => visit + 1);
    setRoute(next);
    setProfileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: next === "home" ? "auto" : "smooth" });
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <button
          className="brand-button"
          type="button"
          onClick={() => navigate("home")}
          aria-label={t("StreamerAI home")}
        >
          <Brand />
        </button>
        <nav aria-label={t("Primary navigation")} className="primary-nav">
          <button
            type="button"
            className={route === "home" ? "is-active" : ""}
            aria-current={route === "home" ? "page" : undefined}
            onClick={() => navigate("home")}
          >
            <Icon name="household" />
            {t("Home")}
          </button>
          <button
            type="button"
            className={route === "library" ? "is-active" : ""}
            aria-current={route === "library" ? "page" : undefined}
            onClick={() => navigate("library")}
          >
            <Icon name="library" />
            {t("Library")}
          </button>
          <button
            type="button"
            className={route === "downloads" ? "is-active" : ""}
            aria-current={route === "downloads" ? "page" : undefined}
            onClick={() => navigate("downloads")}
          >
            <Icon name="download" />
            {t("Downloads")}
          </button>
          <button
            type="button"
            className={route === "search" ? "is-active" : ""}
            aria-current={route === "search" ? "page" : undefined}
            onClick={() => navigate("search")}
          >
            <Icon name="search" />
            {t("Fast search")}
          </button>
        </nav>
        <div className="topbar__profile-actions">
          <div className="topbar__report-group">
            <span>{t("Found an issue?")}</span>
            <button
              className="topbar__report"
              type="button"
              aria-label={t("Report a bug")}
              title={t("Report a bug")}
              onClick={() => navigate("support")}
            >
              <Icon name="reports" size={17} />
              <span>{t("Report a bug")}</span>
            </button>
          </div>
          <ThemeSelect
            compact
            selection="primary"
            locale={profile.locale}
            value={theme.appearance.mode}
            onChange={(mode) =>
              theme.setThemeFamily(mode === "cinematic" ? "cinematic" : "auto")
            }
          />
          <div className="profile-menu-anchor" ref={profileMenuRef}>
            <button
              className="avatar avatar--button"
              ref={profileButtonRef}
              type="button"
              aria-label={t("Profile menu for {0}", profile.name)}
              aria-expanded={profileMenuOpen}
              aria-haspopup="menu"
              onClick={() => setProfileMenuOpen((open) => !open)}
            >
              <ProfileAvatar name={profile.name} avatar={profile.avatar} />
            </button>
            {profileMenuOpen && (
              <div
                className="profile-menu"
                role="menu"
                aria-label={t("Profile menu")}
              >
                <strong>{profile.name}</strong>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => navigate("profile")}
                >
                  <Icon name="user" />
                  {t("Profile")}
                </button>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => navigate("settings")}
                >
                  <Icon name="settings" />
                  {t("Settings")}
                </button>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => navigate("preferences")}
                >
                  <Icon name="sliders" />
                  {t("Preferences")}
                </button>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => navigate("statistics")}
                >
                  <Icon name="chart" />
                  {t("Statistics")}
                </button>
                <span className="profile-menu__divider" aria-hidden="true" />
                <button
                  className="profile-menu__switch-profile"
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onSwitchAccount();
                  }}
                >
                  <Icon name="profiles" />
                  {t("Switch profile")}
                </button>
                {desktop?.quit && (
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void desktop.quit?.();
                    }}
                  >
                    <Icon name="power" />
                    {t("Exit application")}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {theme.appearanceError && (
        <div className="theme-save-status" role="alert">
          <Icon name="warning" />
          <span>{theme.appearanceError}</span>
          <button
            type="button"
            className="button button--secondary"
            onClick={theme.retryAppearance}
          >
            <Icon name="updates" size={16} />
            {t("Try again")}
          </button>
        </div>
      )}

      {route === "home" ? (
        <HomePage
          key={`${profileId}:${homeVisit}`}
          api={api}
          profileId={profileId}
          locale={profile.locale}
          playbackPreferences={profile.playback}
          optimizeThemePerformance={theme.optimizeThemePerformance}
          version={libraryVersion}
          onLibraryChanged={() => setLibraryVersion((value) => value + 1)}
          onOpenTitle={openDetail}
          onDownloadSeries={downloadSeries}
          onPlaybackReady={(title, grant, episode) =>
            setActivePlayback({ title, grant, episode })
          }
        />
      ) : route === "library" ? (
        <LibraryPage
          api={api}
          profileId={profileId}
          playbackPreferences={profile.playback}
          version={libraryVersion}
          onBackHome={() => navigate("home")}
          onOpenTitle={openDetail}
          onDownloadSeries={downloadSeries}
          playbackEnabled={playbackEnabled}
          onPlaybackReady={(title, grant, episode) =>
            setActivePlayback({ title, grant, episode })
          }
        />
      ) : route === "downloads" ? (
        <DownloadPage onOpenTitle={openDetail} />
      ) : route === "search" ? (
        <FastSearchPage
          api={api}
          profileId={profileId}
          onPlaybackReady={(title, grant) => {
            setPlaybackClosing(false);
            setActivePlayback({ title, grant });
          }}
        />
      ) : (
        <ProfilePages
          key={`${profile.id}:${route}`}
          page={route}
          api={api}
          profile={profile}
          onProfileUpdated={onProfileUpdated}
          onRerunOnboarding={onRerunOnboarding}
          onIntegrationsChanged={onIntegrationsChanged}
          onSignOut={onSignOut}
          onDeleteProfile={onDeleteProfile}
          onBackHome={() => navigate("home")}
        />
      )}
      {detailTitle && (
        <TitleDetail
          key={`${detailTitle.id}:${detailEpisode?.seasonNumber ?? "series"}:${detailEpisode?.episodeNumber ?? "all"}`}
          api={api}
          profileId={profileId}
          title={detailTitle}
          initialEpisode={detailEpisode ?? undefined}
          playbackEnabled={playbackEnabled}
          suspended={activePlayback !== null && !playbackClosing}
          progressSave={progressSave}
          onClose={closeDetail}
          onOpenRelated={openDetail}
          onPlay={playFromDetail}
          onAdded={() => setLibraryVersion((value) => value + 1)}
          onPriorityChanged={() => setLibraryVersion((value) => value + 1)}
        />
      )}
      {activePlayback && (
        <VideoPlayer
          key={activePlayback.grant.grantId}
          api={api}
          profileId={profileId}
          title={activePlayback.title}
          grant={activePlayback.grant}
          episode={activePlayback.episode}
          episodeTitle={activePlayback.episodeTitle}
          preferences={profile.playback}
          completedEpisodes={activePlayback.completedEpisodes}
          onPlayEpisode={async (episode, episodeTitle, completed) => {
            await playFromDetail(
              activePlayback.title,
              episode,
              episodeTitle,
              undefined,
              completed,
            );
          }}
          onInactivity={() => {
            if (desktop?.quit) void desktop.quit().catch(onSwitchAccount);
            else onSwitchAccount();
          }}
          onClosing={(save) => {
            setPlaybackClosing(true);
            setProgressSave(save);
            void save.then(() => setLibraryVersion((value) => value + 1));
          }}
          onClose={() => {
            setPlaybackClosing(false);
            setActivePlayback(null);
          }}
        />
      )}
    </div>
  );
}
