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
  const theme = useTheme();
  const { showToast } = useToasts();
  const setPlaybackActive = theme.setPlaybackActive;
  const [route, setRoute] = useState<Route>(routeFromLocation);
  const [homeVisit, setHomeVisit] = useState(0);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [activePlayback, setActivePlayback] = useState<{
    title: CatalogTitle;
    grant: PlaybackGrant;
    episode?: EpisodeSelection;
    episodeTitle?: string;
  } | null>(null);
  const [playbackClosing, setPlaybackClosing] = useState(false);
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
  const profileId = profile.id;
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
    ) => {
      const response = sourceId
        ? await api.preparePlayback(profileId, title.id, episode, sourceId)
        : await api.preparePlayback(profileId, title.id, episode);
      if (response.playback.sourceFallback) {
        showToast(
          response.playback.sourceFallback === "ai"
            ? "The selected source is unavailable. Playing the source chosen by AI."
            : "The selected source is unavailable. Playing the next best source.",
          "info",
        );
      }
      setPlaybackClosing(false);
      setActivePlayback({
        title,
        grant: response.playback,
        episode,
        episodeTitle,
      });
      return response.playback.sourceId;
    },
    [api, profileId, showToast],
  );

  useEffect(() => {
    const update = () => setRoute(routeFromLocation());
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node))
        setProfileMenuOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileMenuOpen(false);
    };
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeEscape);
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
          aria-label="StreamerAI home"
        >
          <Brand />
        </button>
        <nav aria-label="Primary navigation" className="primary-nav">
          <button
            type="button"
            className={route === "home" ? "is-active" : ""}
            aria-current={route === "home" ? "page" : undefined}
            onClick={() => navigate("home")}
          >
            Home
          </button>
          <button
            type="button"
            className={route === "library" ? "is-active" : ""}
            aria-current={route === "library" ? "page" : undefined}
            onClick={() => navigate("library")}
          >
            Library
          </button>
          <button
            type="button"
            className={route === "downloads" ? "is-active" : ""}
            aria-current={route === "downloads" ? "page" : undefined}
            onClick={() => navigate("downloads")}
          >
            Download
          </button>
          <button
            type="button"
            className={route === "search" ? "is-active" : ""}
            aria-current={route === "search" ? "page" : undefined}
            onClick={() => navigate("search")}
          >
            Fast search
          </button>
        </nav>
        <div className="topbar__profile-actions">
          <div className="topbar__report-group">
            <span>Find some issues?</span>
            <button
              className="topbar__report"
              type="button"
              onClick={() => navigate("support")}
            >
              <svg
                aria-hidden="true"
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M8 8V6a4 4 0 0 1 8 0v2M12 8v13M5 11H3m18 0h-2M5 16H3m18 0h-2M6 7 4 5m14 2 2-2" />
                <rect x="5" y="8" width="14" height="13" rx="6" />
              </svg>
              Report a bug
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
              type="button"
              aria-label={`Profile menu for ${profile.name}`}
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
                aria-label="Profile menu"
              >
                <strong>{profile.name}</strong>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => navigate("profile")}
                >
                  Profile
                </button>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => navigate("settings")}
                >
                  Settings
                </button>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => navigate("preferences")}
                >
                  Preferences
                </button>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => navigate("statistics")}
                >
                  Statistics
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
                  Switch profile
                </button>
                {"streamerDesktop" in window &&
                  (() => {
                    const desktop = (
                      window as Window & {
                        streamerDesktop: {
                          quit: () => Promise<void>;
                          chooseServer: () => Promise<void>;
                        };
                      }
                    ).streamerDesktop;
                    return (
                      <>
                        <button
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            void desktop.chooseServer();
                          }}
                        >
                          Choose home server
                        </button>
                        <button
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            void desktop.quit();
                          }}
                        >
                          Exit application
                        </button>
                      </>
                    );
                  })()}
              </div>
            )}
          </div>
        </div>
      </header>

      {theme.appearanceError && (
        <div className="theme-save-status" role="alert">
          {theme.appearanceError}{" "}
          <button type="button" onClick={theme.retryAppearance}>
            Try again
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
          optimizeThemePerformance={theme.appearance.optimizePerformance}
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
          onPlayEpisode={async (episode, episodeTitle) => {
            await playFromDetail(activePlayback.title, episode, episodeTitle);
          }}
          onClosing={() => setPlaybackClosing(true)}
          onClose={() => {
            setPlaybackClosing(false);
            setActivePlayback(null);
            setLibraryVersion((value) => value + 1);
          }}
        />
      )}
    </div>
  );
}
