import { randomUUID } from "../random-uuid";
import { type Translate, useTranslation } from "../i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranscription, SubtitleBolt } from "./useTranscription";
import { useUpdateSave } from "./updateSave";
import {
  fullEmbeddedSubtitle,
  SubtitleCueSchema,
  preferredSubtitleLanguage,
  usableExternalSubtitle,
} from "@streamer-ai/contracts";
import type {
  CatalogTitle,
  PlaybackGrant,
  PlaybackMediaInfo,
  PlaybackPreferences,
  SubtitleWindow,
  EpisodeSelection,
  SeriesEpisodeDetail,
} from "@streamer-ai/contracts";
import type { StreamerApi } from "../api/client";
import { safeErrorMessage } from "../api/client";
import { lockBodyScroll } from "../body-scroll-lock";
import { connectionInterrupted } from "../connection-recovery";
import { applyAudioOutput } from "../audio-output";
import {
  preferredAudioTrack,
  preferredSubtitle,
} from "../playback-preferences";
import { Brand } from "./Brand";
import {
  adjacentEpisode,
  knownEpisodes,
  playableEpisodes,
  sameEpisode,
} from "./episode-sequence";
import { useToasts } from "./ToastProvider";
import { Icon } from "./Icon";
import { subtitleFileToVtt } from "./subtitle-file";
import {
  canonicalSubtitleWindowStart,
  nearbySubtitleCues,
  parseSubtitleWindow,
  SUBTITLE_WINDOW_MS,
} from "./subtitle-windows";
import { parseWebVtt, subtitleTextAt, type SubtitleCue } from "./webvtt";

const MEDIA_ERR_NETWORK = 2;
const MAX_AUTO_RETRIES = 2;
const RETRY_RESET_SECONDS = 30;

interface LocalSubtitle {
  id: string;
  name: string;
  url: string;
}

const subtitleOrigins = {
  embedded: { label: "Embedded", icon: "captions" },
  external: { label: "Found subtitles", icon: "search" },
  local: { label: "Added manually", icon: "plus" },
  generated: { label: "AI transcription", icon: "bolt" },
  translated: { label: "AI translation", icon: "bolt" },
} as const;

function SearchLens({
  active = false,
  missed = false,
}: {
  active?: boolean;
  missed?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={
        active ? "video-player__lens is-searching" : "video-player__lens"
      }
    >
      <Icon name="search" size={16} />
      {missed && (
        <Icon name="close" size={11} className="video-player__lens-cross" />
      )}
    </span>
  );
}

function SubtitleMatch({ score }: { score: number }) {
  const t = useTranslation();
  const fraction = Math.min(1, Math.max(0, score));
  const label = t("Subtitle match: {0}%", Math.round(fraction * 100));
  return (
    <span
      className="video-player__match"
      title={label}
      role="img"
      aria-label={label}
    >
      {Array.from({ length: 5 }, (_, i) => (
        <Icon
          key={i}
          name="star"
          size={13}
          className={i < Math.round(5 * fraction) ? "is-filled" : ""}
        />
      ))}
    </span>
  );
}

function SubtitleOrigin({
  source,
  active = false,
}: {
  source: keyof typeof subtitleOrigins;
  active?: boolean;
}) {
  const t = useTranslation();
  const { label, icon } = subtitleOrigins[source];
  return (
    <span className="video-player__subtitle-origin" data-source={source}>
      {icon === "bolt" ? (
        <SubtitleBolt audio={source === "generated"} active={active} />
      ) : (
        <Icon name={icon} size={14} />
      )}
      {t(label)}
    </span>
  );
}

function allTranslationWindowsReady(
  starts: Set<number>,
  duration: number,
  windowMs: number,
) {
  const count = Math.ceil((duration * 1_000) / windowMs);
  if (starts.size < count) return false;
  for (let index = 0; index < count; index++) {
    if (!starts.has(index * windowMs)) return false;
  }
  return true;
}

const captionColors = [
  ["#ffffff", "White"],
  ["#ffff00", "Yellow"],
  ["#86efac", "Light green"],
  ["#7dd3fc", "Light blue"],
  ["#f9a8d4", "Pink"],
] as const;

type CaptionStyle = Pick<
  PlaybackPreferences,
  "subtitleColor" | "subtitleSizePercent"
>;

function SubtitleMenuHeader({
  children,
  value,
  onChange,
}: {
  children: React.ReactNode;
  value: CaptionStyle;
  onChange: (style: CaptionStyle | null) => void;
}) {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="video-player__subtitle-heading">
        <strong>{t("Subtitles")}</strong>
        {children}
        <button
          type="button"
          aria-expanded={open}
          aria-label={t("Subtitle settings")}
          title={t("Subtitle settings")}
          onClick={() => setOpen(!open)}
        >
          <Icon name="settings" size={18} />
        </button>
      </div>
      {open && (
        <div className="video-player__caption-style">
          <label>
            <span>{t("Subtitle size")}</span>
            <b aria-hidden="true">{value.subtitleSizePercent}%</b>
            <input
              type="range"
              min={75}
              max={200}
              step={25}
              value={value.subtitleSizePercent}
              aria-valuetext={value.subtitleSizePercent + "%"}
              onChange={(event) =>
                onChange({
                  ...value,
                  subtitleSizePercent: Number(event.target.value),
                })
              }
            />
          </label>
          <span>{t("Subtitle color")}</span>
          <div className="video-player__swatches">
            {captionColors.map(([color, label]) => (
              <button
                type="button"
                key={color}
                aria-label={t(label)}
                title={t(label)}
                aria-pressed={value.subtitleColor.toLowerCase() === color}
                style={{ backgroundColor: color }}
                onClick={() => onChange({ ...value, subtitleColor: color })}
              />
            ))}
            <input
              type="color"
              aria-label={t("Subtitle color")}
              title={t("Subtitle color")}
              value={value.subtitleColor}
              onChange={(event) =>
                onChange({ ...value, subtitleColor: event.target.value })
              }
            />
          </div>
          <button type="button" onClick={() => onChange(null)}>
            {t("Use profile defaults")}
          </button>
        </div>
      )}
    </>
  );
}

interface VideoPlayerProps {
  api: StreamerApi;
  profileId: string;
  title: CatalogTitle;
  grant: PlaybackGrant;
  episode?: EpisodeSelection;
  episodeTitle?: string;
  completedEpisodes?: number;
  onInactivity?: () => void;
  preferences: PlaybackPreferences;
  onPlayEpisode: (
    episode: EpisodeSelection,
    episodeTitle: string,
    completedEpisodes: number,
  ) => Promise<void>;
  onClosing?: (progressSave: Promise<void>) => void;
  onClose: () => void;
}

const CLOSE_TRANSITION_MS = 280;

function PresencePrompt({
  deadline,
  onContinue,
  onStop,
  onExpire,
}: {
  deadline: number;
  onContinue: () => void;
  onStop: () => void;
  onExpire: () => void;
}) {
  const t = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [seconds, setSeconds] = useState(60);
  useEffect(() => {
    const node = dialog.current!;
    if (node.showModal) node.showModal();
    else node.open = true;
    return () => node.close?.();
  }, []);
  useEffect(() => {
    const timer = setInterval(
      () => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))),
      1000,
    );
    return () => clearInterval(timer);
  }, [deadline]);
  useEffect(() => {
    if (!seconds) onExpire();
  }, [seconds, onExpire]);
  return (
    <dialog
      ref={dialog}
      className="video-player__next-episode video-player__presence"
      aria-labelledby="presence-question"
      onCancel={(event) => {
        event.preventDefault();
        onStop();
      }}
    >
      <Icon name="power" size={32} />
      <h3 id="presence-question">{t("Are you still there?")}</h3>
      <p role="timer">
        {"streamerDesktop" in window
          ? t("StreamerAI will close in {0} seconds.", seconds)
          : t("Returning to profile selection in {0} seconds.", seconds)}
      </p>
      <progress value={seconds} max={60} aria-hidden="true" />
      <div className="video-player__next-episode-actions">
        <button
          type="button"
          className="button button--primary"
          disabled={!seconds}
          onClick={onContinue}
        >
          {t("Continue watching")}
        </button>
        <button
          type="button"
          className="button button--secondary"
          disabled={!seconds}
          onClick={onStop}
        >
          {t("Stop watching")}
        </button>
      </div>
    </dialog>
  );
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

function channelLabel(
  t: Translate,
  channels: number,
  layout: string | null,
): string {
  const known = /\b(?:2\.0|2\.1|5\.1|7\.1)\b/.exec(layout ?? "")?.[0];
  if (known) return known;
  if (channels === 1) return "Mono";
  if (channels === 2) return "2.0";
  if (channels === 6) return "5.1";
  if (channels === 8) return "7.1";
  return t("{0} channels", channels);
}

function PauseIcon({ size }: { size: "overlay" | "control" }) {
  return (
    <span
      className={`video-player__pause-icon video-player__pause-icon--${size}`}
      aria-hidden="true"
    >
      <span />
      <span />
    </span>
  );
}

export function VideoPlayer({
  api,
  profileId,
  title,
  grant,
  episode,
  episodeTitle,
  completedEpisodes = 0,
  onInactivity,
  preferences,
  onPlayEpisode,
  onClosing,
  onClose,
}: VideoPlayerProps) {
  const t = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playToggleRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const localUrlsRef = useRef(new Set<string>());
  const resumeAfterLoadRef = useRef(true);
  const lastThumbnailAtRef = useRef(0);
  const progressRef = useRef(0);
  const positionSecondsRef = useRef(0);
  const durationSecondsRef = useRef(0);
  const lastProgressAtRef = useRef(0);
  const startedRef = useRef(false);
  const pauseResumePendingRef = useRef(false);
  const closingRef = useRef(false);
  const cleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pauseBurstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetriesRef = useRef(0);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canAutoHideRef = useRef(false);
  const nextCheckIdRef = useRef(0);
  const [presenceDeadline, setPresenceDeadline] = useState<number | null>(null);
  const nextCompleted = useRef(0);
  const endSave = useRef<Promise<void>>();
  const subtitleWindowsRef = useRef(new Map<number, SubtitleWindow>());
  const subtitleRequestsRef = useRef(new Map<number, AbortController>());
  const subtitleGenerationRef = useRef(0);
  const searchId = useRef(0);
  const invalidateSearch = useCallback(() => {
    searchId.current++;
  }, []);
  const [lookupState, setLookupState] = useState<
    "idle" | "searching" | "done" | "failed"
  >("idle");
  const searching = lookupState === "searching";
  const subtitleChoiceRef = useRef(0);
  const invalidateSubtitleChoice = useCallback(() => {
    subtitleChoiceRef.current++;
  }, []);
  const subtitleTrackUrlRef = useRef<string | null>(null);
  const subtitleWindowStartRef = useRef(0);
  const [info, setInfo] = useState<PlaybackMediaInfo | null>(null);
  const [loadingError, setLoadingError] = useState("");
  const [subtitleError, setSubtitleError] = useState("");
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subtitleLoading, setSubtitleLoading] = useState(false);
  const [translationPending, setTranslationPending] = useState(false);
  const [translatedWindows, setTranslatedWindows] = useState<{
    url: string;
    track: string;
    starts: Set<number>;
    status?: string | null;
  }>();
  const [audioOutputError, setAudioOutputError] = useState("");
  const [playbackError, setPlaybackError] = useState("");
  const [retryingPlayback, setRetryingPlayback] = useState(false);
  const [selectedAudio, setSelectedAudio] = useState<number | null>(null);
  const [selectedSubtitle, setSelectedSubtitle] = useState("off");
  const [localSubtitles, setLocalSubtitles] = useState<LocalSubtitle[]>([]);
  const [menu, setMenu] = useState<"audio" | "subtitles" | "speed" | null>(
    null,
  );
  const [playbackRate, setPlaybackRate] = useState(1);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle | null>(null);
  const { subtitleColor, subtitleSizePercent } = captionStyle ?? preferences;
  const [sourceStart, setSourceStart] = useState(0);
  const [sourceVersion, setSourceVersion] = useState(0);
  const [forceSourceRefresh, setForceSourceRefresh] = useState(false);
  const [position, setPosition] = useState(0);
  const [captionPosition, setCaptionPosition] = useState(0);
  const [subtitleSeekVersion, setSubtitleSeekVersion] = useState(0);
  const [scrubPosition, setScrubPosition] = useState<number | null>(null);
  const [preview, setPreview] = useState<{
    time: number;
    percent: number;
  } | null>(null);
  const [thumbnailAt, setThumbnailAt] = useState(0);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [closing, setClosing] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [controlsIdle, setControlsIdle] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);
  const [showPauseBurst, setShowPauseBurst] = useState(false);
  const [needsClick, setNeedsClick] = useState(false);
  const [volume, setVolume] = useState(preferences.defaultVolume / 100);
  const [muted, setMuted] = useState(false);
  const [resumePrompt, setResumePrompt] = useState(false);
  const [resumeCountdown, setResumeCountdown] = useState(5);
  const [resumeChosen, setResumeChosen] = useState(false);
  const [loadedEpisodeTitle, setLoadedEpisodeTitle] = useState<string | null>(
    null,
  );
  const [availableEpisodes, setAvailableEpisodes] = useState<
    SeriesEpisodeDetail[]
  >([]);
  const [nextEpisodeCountdown, setNextEpisodeCountdown] = useState<
    number | null
  >(null);
  const [findingNextEpisode, setFindingNextEpisode] = useState(false);
  const [queuedEpisode, setQueuedEpisode] =
    useState<SeriesEpisodeDetail | null>(null);
  const [nextEpisodeNotice, setNextEpisodeNotice] = useState("");
  const [episodeSwitching, setEpisodeSwitching] = useState(false);
  const [episodeError, setEpisodeError] = useState("");

  const applyManifest = useCallback(
    (manifest: PlaybackMediaInfo) => {
      const sameResumeEpisode =
        title.kind !== "series" ||
        (episode !== undefined && sameEpisode(title.resumeEpisode, episode));
      const savedPercent = sameResumeEpisode ? (title.progressPercent ?? 0) : 0;
      const resumeAt = sameResumeEpisode
        ? (title.resumePositionSeconds ??
          (title.kind === "movie" && manifest.durationSeconds !== null
            ? (manifest.durationSeconds * savedPercent) / 100
            : 0))
        : 0;
      const canResume =
        (title.kind === "series" || savedPercent >= 2) &&
        savedPercent < 95 &&
        resumeAt > 0;
      const audio = preferredAudioTrack(
        manifest,
        preferences,
        grant.titleLanguages,
      );
      setLookupState("idle");
      setInfo(manifest);
      setSelectedAudio(audio?.streamIndex ?? null);
      setSelectedSubtitle(
        preferredSubtitle(manifest, preferences, audio, grant.titleLanguages),
      );
      setSourceStart(resumeAt);
      setPosition(resumeAt);
      setCaptionPosition(resumeAt);
      positionSecondsRef.current = resumeAt;
      durationSecondsRef.current = manifest.durationSeconds ?? 0;
      progressRef.current = resumeAt > 0 ? savedPercent : 0;
      setResumePrompt(canResume);
      setResumeChosen(!canResume);
    },
    [
      episode,
      grant.titleLanguages,
      preferences,
      title.kind,
      title.progressPercent,
      title.resumeEpisode,
      title.resumePositionSeconds,
    ],
  );

  useEffect(() => {
    if (title.kind !== "series") return;
    let active = true;
    void api
      .getTitleDetail(profileId, title.id)
      .then((detail) => {
        if (!active) return;
        const episodes = knownEpisodes(
          detail.series?.seasons.flatMap((season) => season.episodes) ?? [],
        );
        setAvailableEpisodes(episodes);
        if (!episode || episodeTitle) return;
        const name = episodes.find(
          (item) =>
            item.seasonNumber === episode.seasonNumber &&
            item.episodeNumber === episode.episodeNumber,
        )?.title;
        if (name) setLoadedEpisodeTitle(name);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, profileId, title.id, title.kind, episode, episodeTitle]);

  const previousEpisode = adjacentEpisode(
    playableEpisodes(availableEpisodes),
    episode,
    "previous",
  );
  const nextEpisode = adjacentEpisode(availableEpisodes, episode, "next");
  const shownNextEpisode =
    queuedEpisode ?? (findingNextEpisode ? nextEpisode : null);
  const { showToast } = useToasts();

  const playEpisode = useCallback(
    async (item: SeriesEpisodeDetail) => {
      if (episodeSwitching) return;
      setEpisodeSwitching(true);
      setEpisodeError("");
      setFindingNextEpisode(false);
      setNextEpisodeCountdown(null);
      videoRef.current?.pause();
      const start = (candidate: SeriesEpisodeDetail) =>
        onPlayEpisode(
          {
            seasonNumber: candidate.seasonNumber,
            episodeNumber: candidate.episodeNumber,
          },
          candidate.title,
          item === queuedEpisode ? nextCompleted.current : 0,
        );
      try {
        try {
          await start(item);
        } catch (error) {
          const later =
            item === queuedEpisode
              ? adjacentEpisode(
                  playableEpisodes(availableEpisodes),
                  item,
                  "next",
                )
              : null;
          if (!later) throw error;
          await start(later);
          showToast(
            t(
              "Could not play S{0}E{1}. Playing the next available episode.",
              String(item.seasonNumber).padStart(2, "0"),
              String(item.episodeNumber).padStart(2, "0"),
            ),
            "info",
          );
        }
      } catch (error) {
        setEpisodeSwitching(false);
        setQueuedEpisode(null);
        setNextEpisodeNotice("");
        setEpisodeError(safeErrorMessage(error));
        if (!hasEnded)
          void videoRef.current?.play().catch(() => setNeedsClick(true));
      }
    },
    [
      t,
      availableEpisodes,
      episodeSwitching,
      hasEnded,
      onPlayEpisode,
      queuedEpisode,
      showToast,
    ],
  );

  const cancelNextEpisode = useCallback(() => {
    nextCompleted.current = 0;
    nextCheckIdRef.current += 1;
    setFindingNextEpisode(false);
    setQueuedEpisode(null);
    setNextEpisodeCountdown(null);
    setNextEpisodeNotice("");
  }, []);

  const queueNextEpisode = useCallback(
    async (completed = 0) => {
      if (title.kind !== "series" || !episode) return;
      nextCompleted.current = completed;
      const checkId = ++nextCheckIdRef.current;
      setFindingNextEpisode(true);
      setQueuedEpisode(null);
      setNextEpisodeCountdown(null);
      setNextEpisodeNotice("");
      let known = availableEpisodes;
      try {
        const detail = await api.getTitleDetail(profileId, title.id);
        if (nextCheckIdRef.current !== checkId) return;
        known = knownEpisodes(
          detail.series?.seasons.flatMap((season) => season.episodes) ?? [],
        );
        setAvailableEpisodes(known);
      } catch {
        // Reuse the episode guide already shown in the player.
      }
      if (nextCheckIdRef.current !== checkId) return;
      const first = adjacentEpisode(known, episode, "next");
      if (!first) {
        setFindingNextEpisode(false);
        setNextEpisodeNotice(t("No further episode is available right now."));
        return;
      }
      setFindingNextEpisode(false);
      setQueuedEpisode(first);
      setNextEpisodeCountdown(5);
    },
    [t, api, availableEpisodes, episode, profileId, title],
  );

  useEffect(() => {
    if (cleanupTimerRef.current !== null) {
      clearTimeout(cleanupTimerRef.current);
      cleanupTimerRef.current = null;
    }
    let active = true;
    api
      .getPlaybackManifest(grant.grantId)
      .then((manifest) => {
        if (!active) return;
        applyManifest(manifest);
      })
      .catch((error: unknown) => {
        if (active) setLoadingError(safeErrorMessage(error));
      });
    return () => {
      active = false;
      invalidateSearch();
      invalidateSubtitleChoice();
      // StrictMode replays effects in development; do not revoke that live grant.
      cleanupTimerRef.current = setTimeout(() => {
        cleanupTimerRef.current = null;
        if (closingRef.current) return;
        void Promise.resolve()
          .then(() =>
            startedRef.current
              ? api.savePlaybackProgress(
                  grant.grantId,
                  progressRef.current,
                  positionSecondsRef.current,
                  durationSecondsRef.current,
                )
              : undefined,
          )
          .catch(() => undefined)
          .then(() => api.closePlayback(grant.grantId))
          .catch(() => undefined);
      }, 0);
    };
  }, [
    api,
    grant.grantId,
    applyManifest,
    invalidateSearch,
    invalidateSubtitleChoice,
  ]);

  useEffect(() => {
    if (!resumePrompt || resumeChosen || resumeCountdown <= 0) return;
    const timer = window.setTimeout(
      () => setResumeCountdown((seconds) => seconds - 1),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resumePrompt, resumeChosen, resumeCountdown]);

  useEffect(() => {
    if (!resumePrompt || resumeCountdown > 0) return;
    setResumePrompt(false);
    setResumeChosen(true);
    const video = videoRef.current;
    if (video)
      void video
        .play()
        .then(() => setNeedsClick(false))
        .catch(() => setNeedsClick(true));
  }, [resumePrompt, resumeCountdown]);

  useEffect(() => {
    if (nextEpisodeCountdown === null || !queuedEpisode) return;
    const timer = window.setTimeout(() => {
      if (nextEpisodeCountdown <= 1) void playEpisode(queuedEpisode);
      else setNextEpisodeCountdown(nextEpisodeCountdown - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [nextEpisodeCountdown, queuedEpisode, playEpisode]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const localUrls = localUrlsRef.current;
    const releaseScrollLock = lockBodyScroll();
    rootRef.current?.focus();
    return () => {
      nextCheckIdRef.current += 1;
      releaseScrollLock();
      previous?.focus();
      for (const url of localUrls) URL.revokeObjectURL(url);
    };
  }, []);

  useEffect(
    () => () => {
      if (pauseBurstTimerRef.current !== null)
        clearTimeout(pauseBurstTimerRef.current);
      if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
      if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    },
    [],
  );

  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (
        !event.deltaY ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof Element &&
          event.target.closest(".video-player__menu"))
      )
        return;
      event.preventDefault();
      setMuted(false);
      setVolume(
        (current) =>
          Math.min(
            100,
            Math.max(
              0,
              Math.round(current * 100) + (event.deltaY < 0 ? 5 : -5),
            ),
          ) / 100,
      );
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.muted = muted;
    }
  }, [volume, muted, sourceVersion, info]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.defaultPlaybackRate = playbackRate;
    video.playbackRate = playbackRate;
  }, [playbackRate, sourceVersion, selectedAudio, info]);

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video || mediaLoading || closingRef.current) return;
    if (video.paused) {
      void video
        .play()
        .then(() => setNeedsClick(false))
        .catch(() => {
          setNeedsClick(true);
        });
    } else {
      pauseResumePendingRef.current = true;
      video.pause();
    }
  };

  const revealControls = useCallback(() => {
    setControlsIdle(false);
    if (controlsTimerRef.current !== null)
      clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = canAutoHideRef.current
      ? setTimeout(() => {
          controlsTimerRef.current = null;
          setControlsIdle(true);
        }, 3000)
      : null;
  }, []);

  const canAutoHide =
    playing &&
    !mediaLoading &&
    !playbackError &&
    !retryingPlayback &&
    !resumePrompt &&
    !needsClick &&
    !menu &&
    !episodeSwitching &&
    !findingNextEpisode &&
    nextEpisodeCountdown === null;
  canAutoHideRef.current = Boolean(canAutoHide);

  useEffect(() => {
    revealControls();
    return () => {
      if (controlsTimerRef.current !== null)
        clearTimeout(controlsTimerRef.current);
      controlsTimerRef.current = null;
    };
  }, [canAutoHide, revealControls]);

  useEffect(() => {
    if (!canAutoHide || typeof navigator.getGamepads !== "function") return;
    const timer = window.setInterval(() => {
      try {
        const gamepads = navigator.getGamepads();
        if (
          Array.from(gamepads).some(
            (gamepad) =>
              gamepad &&
              (gamepad.buttons.some((button) => button.pressed) ||
                gamepad.axes.some((axis) => Math.abs(axis) > 0.3)),
          )
        )
          revealControls();
      } catch {
        // Some browsers expose the API while blocking access to gamepads.
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [canAutoHide, revealControls]);

  useUpdateSave(true, async () => {
    // An explicit update pauses playback and waits for the final progress write.
    videoRef.current?.pause();
    if (startedRef.current)
      await api.savePlaybackProgress(
        grant.grantId,
        progressRef.current,
        positionSecondsRef.current,
        durationSecondsRef.current,
      );
  });

  const closePlayer = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    const shouldSave = startedRef.current;
    const progress = progressRef.current;
    const positionSeconds = positionSecondsRef.current;
    const durationSeconds = durationSecondsRef.current;
    if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
    setClosing(true);
    const progressSave = Promise.resolve()
      .then(() =>
        shouldSave
          ? api.savePlaybackProgress(
              grant.grantId,
              progress,
              positionSeconds,
              durationSeconds,
            )
          : undefined,
      )
      .catch(() => undefined);
    onClosing?.(progressSave);
    void progressSave
      .then(() => api.closePlayback(grant.grantId))
      .catch(() => undefined);
    const finishClose = () => {
      closeTimerRef.current = null;
      onClose();
    };
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      finishClose();
    } else {
      closeTimerRef.current = setTimeout(finishClose, CLOSE_TRANSITION_MS);
    }
  };

  const expirePlayback = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    // The completed episode was saved at ended. A stalled server must not
    // leave the client running unattended.
    const finish = () => {
      if (closeTimerRef.current === null) return;
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
      (onInactivity ?? onClose)();
    };
    closeTimerRef.current = setTimeout(finish, 3000);
    void Promise.resolve(endSave.current)
      .then(() => api.closePlayback(grant.grantId))
      .then(finish, finish);
  };

  const dismissMenu = () => {
    rootRef.current
      ?.querySelector<HTMLButtonElement>(
        ".video-player__menu-anchor > button[aria-expanded=true]",
      )
      ?.focus();
    setMenu(null);
  };

  const chooseResume = (continueWatching: boolean) => {
    setResumePrompt(false);
    setResumeChosen(true);
    setResumeCountdown(5);
    if (!continueWatching) {
      invalidateSubtitleRequests();
      setSubtitleSeekVersion((version) => version + 1);
      progressRef.current = 0;
      positionSecondsRef.current = 0;
      setPosition(0);
      setCaptionPosition(0);
      setSourceStart(0);
      setSourceVersion((value) => value + 1);
      void api
        .savePlaybackProgress(grant.grantId, 0, 0, durationSecondsRef.current)
        .catch(() => undefined);
    }
    const video = videoRef.current;
    if (continueWatching && video) {
      void video
        .play()
        .then(() => setNeedsClick(false))
        .catch(() => setNeedsClick(true));
    } else {
      resumeAfterLoadRef.current = true;
    }
  };

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (closingRef.current || presenceDeadline !== null) return;
      revealControls();
      if (event.code === "Space") {
        if (
          !event.altKey &&
          event.target instanceof Element &&
          event.target.closest(".video-player__menu")
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) {
          togglePlayback();
          const playToggle = playToggleRef.current;
          if (playToggle && document.activeElement === playToggle) {
            playToggle.blur();
          }
        }
        return;
      }
      if (event.key === "Escape") {
        if (menu) {
          event.preventDefault();
          dismissMenu();
          return;
        }
        if (document.fullscreenElement) return;
        closePlayer();
        return;
      }
      if (event.key === "Tab" && rootRef.current) {
        const focusable = Array.from(
          rootRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => element.offsetParent !== null);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
        return;
      }
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  });

  const duration = info?.durationSeconds ?? 0;
  const shownPosition = scrubPosition ?? position;
  const progress =
    duration > 0 ? Math.min(100, (shownPosition / duration) * 100) : 0;
  const isPaused =
    startedRef.current &&
    !playing &&
    !closing &&
    !hasEnded &&
    !resumePrompt &&
    !episodeSwitching &&
    !mediaLoading &&
    !playbackError;
  const mediaUrl = useMemo(() => {
    if (!info) return "";
    const parameters = new URLSearchParams({ start: sourceStart.toFixed(3) });
    if (selectedAudio !== null) parameters.set("audio", String(selectedAudio));
    if (forceSourceRefresh) parameters.set("refresh", "1");
    return `${grant.url}/media?${parameters}`;
  }, [grant.url, info, selectedAudio, sourceStart, forceSourceRefresh]);

  const selectedLocal = localSubtitles.find(
    (track) => selectedSubtitle === `local:${track.id}`,
  );
  const offeredPlan = info?.subtitleTranslation;
  const plan =
    offeredPlan?.trackId.startsWith("transcribed:") &&
    !offeredPlan.trackId.startsWith(`transcribed:${selectedAudio}:`)
      ? undefined
      : offeredPlan;
  const aiTrack = plan
    ? `ai:${plan.to}:${plan.trackId}${plan.agent ? ":" + plan.agent : ""}`
    : null;
  const translating = plan && selectedSubtitle === aiTrack ? plan : null;
  const sourceTrack = translating?.trackId ?? selectedSubtitle;
  const windowMs = translating ? 30_000 : SUBTITLE_WINDOW_MS;
  const selectedEmbedded = info?.subtitleTracks.find(
    (track) => sourceTrack === `embedded:${track.streamIndex}`,
  );
  const externalSubtitleTracks = info?.externalSubtitleTracks ?? [];
  const manualAvailable =
    info?.subtitleLookup === "audio-and-manual" ||
    grant.automaticSubtitleLookup === false ||
    lookupState === "failed";
  const missed =
    !searching &&
    externalSubtitleTracks.length === 0 &&
    (lookupState !== "idle" || grant.automaticSubtitleLookup === true);
  const lookupLabel = searching
    ? t("Searching for subtitles…")
    : lookupState === "failed"
      ? t("Search failed. Try again")
      : [
          manualAvailable ? t("Find subtitles") : t("Subtitle search"),
          externalSubtitleTracks.length
            ? t("Found: {0}", externalSubtitleTracks.length)
            : missed
              ? t("No subtitles found")
              : "",
        ]
          .filter(Boolean)
          .join(" · ");
  const selectedExternal = externalSubtitleTracks.find(
    (track) => sourceTrack === `external:${track.fileId}`,
  );
  const sourceSubtitleUrl = translating?.trackId.startsWith("transcribed:")
    ? `${grant.url}/subtitles/generated/${encodeURIComponent(translating.trackId)}/window`
    : selectedEmbedded
      ? `${grant.url}/subtitles/${selectedEmbedded.streamIndex}/window`
      : selectedExternal
        ? `${grant.url}/subtitles/external/${encodeURIComponent(selectedExternal.fileId)}/window`
        : null;
  const windowUrl =
    sourceSubtitleUrl && translating
      ? sourceSubtitleUrl +
        "?translate=" +
        translating.to +
        (translating.agent
          ? "&agent=" + encodeURIComponent(translating.agent)
          : "")
      : sourceSubtitleUrl;
  const translationKey = grant.url + ":" + aiTrack;
  const translationProgress =
    translatedWindows?.track === translationKey ? translatedWindows : undefined;
  const hasTranslation =
    plan?.storage === "saved" || translationProgress?.status === "saved";
  const savedTranslationUrl =
    translating && hasTranslation
      ? grant.url + "/subtitles/translated/" + translating.to
      : null;
  const remoteSubtitleUrl =
    savedTranslationUrl || (translating && closing) ? null : windowUrl;
  const completeTranslation =
    !!translating &&
    !closing &&
    duration > 0 &&
    duration <= 86400 &&
    !hasTranslation &&
    translationProgress?.status !== "unsaved" &&
    translating.storage === "background";
  const subtitleLookupPosition =
    duration > 0 ? Math.min(position, Math.max(0, duration - 0.001)) : position;
  const currentSubtitleWindowStartMs = canonicalSubtitleWindowStart(
    subtitleLookupPosition,
    windowMs,
  );
  const nextSubtitleWindowStartMs =
    remoteSubtitleUrl &&
    position * 1_000 - currentSubtitleWindowStartMs >=
      windowMs * (translating ? 0.5 : 0.8) &&
    (duration <= 0 ||
      currentSubtitleWindowStartMs + windowMs < duration * 1_000)
      ? currentSubtitleWindowStartMs + windowMs
      : null;
  const generatedTrack = "transcribed:" + grant.grantId + ":" + selectedAudio;
  const generating = selectedSubtitle === generatedTrack;
  const {
    result: generated,
    saved,
    start: startGeneration,
  } = useTranscription(grant.url, selectedAudio, generating && !closing);
  useEffect(() => {
    if (
      generated?.state !== "complete" ||
      generated.unsaved ||
      selectedAudio === null
    )
      return;
    let active = true;
    void api
      .getPlaybackManifest(grant.grantId, selectedAudio)
      .then((result) => {
        if (active && result.savedTranscriptions?.includes(selectedAudio)) {
          setInfo((previous) =>
            grant.automaticSubtitleLookup === false &&
            previous?.externalSubtitleTracks?.length &&
            !result.externalSubtitleTracks?.length
              ? {
                  ...result,
                  externalSubtitleTracks: previous.externalSubtitleTracks,
                }
              : result,
          );
          const savedPlan = result.subtitleTranslation;
          if (
            generated.translated?.length === generated.cues.length &&
            savedPlan?.storage === "saved"
          ) {
            setSelectedSubtitle((current) =>
              current === generatedTrack
                ? "ai:" + savedPlan.to + ":saved"
                : current,
            );
          }
        }
      })
      .catch(() => {
        /* The original transcript remains playable. */
      });
    return () => {
      active = false;
    };
  }, [
    api,
    grant.grantId,
    grant.automaticSubtitleLookup,
    generated,
    selectedAudio,
    generatedTrack,
  ]);
  const hasSaved =
    saved ||
    (selectedAudio !== null &&
      info?.savedTranscriptions?.includes(selectedAudio));
  const hasGenerated = hasSaved || generated?.state === "complete";
  const transcriptionOffer =
    info &&
    (hasGenerated ||
      (!info.hasNonTextSubtitles &&
        !info.subtitleTracks.length &&
        !externalSubtitleTracks.length &&
        !localSubtitles.length)) &&
    selectedAudio !== null
      ? info.transcription
      : undefined;
  const processing = generated?.state === "running";
  const noSubtitles =
    info &&
    !info.subtitleTracks.length &&
    !externalSubtitleTracks.length &&
    !localSubtitles.length &&
    !hasGenerated &&
    !hasTranslation &&
    !processing &&
    !translating;
  const activeOrigin = translating
    ? "translated"
    : generating
      ? "generated"
      : selectedLocal
        ? "local"
        : selectedExternal
          ? "external"
          : selectedEmbedded
            ? "embedded"
            : null;
  const translatingNow = !!translating && translationPending;
  const transcriptionProgress =
    processing && duration > 0
      ? Math.min(99, Math.floor((generated.through / duration) * 100)) + "%"
      : null;
  const generatedCues = useMemo(
    () =>
      processing && generated.translated
        ? generated.translated.concat(
            generated.cues.slice(generated.translated.length),
          )
        : (generated?.cues ?? []),
    [processing, generated],
  );
  const captionText = subtitleTextAt(
    generating ? generatedCues : subtitleCues,
    captionPosition,
  );
  const captionError =
    generated?.state === "error"
      ? t(
          "Could not load or generate subtitles. Try again from the Subtitles menu.",
        )
      : generated?.state === "empty"
        ? t("No speech was detected in the selected audio.")
        : subtitleError;
  const translationIncomplete =
    !!translating &&
    !!remoteSubtitleUrl &&
    !captionError &&
    (duration <= 0 ||
      translatedWindows?.url !== remoteSubtitleUrl ||
      !allTranslationWindowsReady(
        translatedWindows.starts,
        duration,
        windowMs,
      ));

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !info) return;
    let active = true;
    const output = preferences.audioOutputDeviceId;
    void applyAudioOutput(video, output)
      .then((result) => {
        if (!active) return;
        setAudioOutputError(
          result === "unsupported"
            ? t(
                "This browser cannot select the saved audio output. Using the system default.",
              )
            : "",
        );
      })
      .catch(() => {
        if (!active) return;
        setAudioOutputError(
          t(
            "The selected audio output is unavailable. Using the system default.",
          ),
        );
        void applyAudioOutput(video, "default").catch(() => undefined);
      });
    return () => {
      active = false;
    };
  }, [t, info, preferences.audioOutputDeviceId, selectedAudio, sourceVersion]);

  useEffect(() => setSubtitleCues([]), [selectedSubtitle]);

  const requestSubtitleWindow = useCallback(
    (url: string, startMs: number, generation: number) => {
      if (
        subtitleWindowsRef.current.has(startMs) ||
        subtitleRequestsRef.current.has(startMs)
      )
        return;
      const controller = new AbortController();
      subtitleRequestsRef.current.set(startMs, controller);
      // Include translation of the next window while the current one is cached.
      if (translating) setTranslationPending(true);
      const finish = () => {
        if (subtitleRequestsRef.current.get(startMs) !== controller) return;
        subtitleRequestsRef.current.delete(startMs);
        if (translating && !subtitleRequestsRef.current.size)
          setTranslationPending(false);
      };
      let timedOut = false;
      const isCurrent = () =>
        subtitleGenerationRef.current === generation &&
        subtitleTrackUrlRef.current === url &&
        subtitleWindowStartRef.current === startMs;
      const timeout = window.setTimeout(
        () => {
          timedOut = true;
          controller.abort();
          finish();
          if (isCurrent()) {
            setSubtitleLoading(false);
            setSubtitleError(
              t(
                "Preparing this subtitle window is taking too long. Try another track or load a local file.",
              ),
            );
          }
        },
        translating ? 55_000 : 30_000,
      );
      void (async () => {
        try {
          const response = await fetch(
            `${url}${translating ? "&" : "?"}startMs=${startMs}&durationMs=${windowMs}`,
            { credentials: "same-origin", signal: controller.signal },
          );
          if (!response.ok) throw new Error(t("Subtitle download failed."));
          const result = parseSubtitleWindow(await response.json(), startMs);
          if (
            controller.signal.aborted ||
            subtitleGenerationRef.current !== generation ||
            subtitleTrackUrlRef.current !== url
          )
            return;
          if (Math.abs(startMs - subtitleWindowStartRef.current) <= windowMs)
            subtitleWindowsRef.current.set(startMs, result);
          if (translating) {
            setTranslatedWindows((previous) => {
              const starts = new Set(
                previous?.url === url
                  ? previous.starts
                  : translating.completedStarts,
              );
              starts.add(startMs);
              return {
                url,
                track: translationKey,
                starts,
                status: response.headers.get("x-subtitle-translation"),
              };
            });
          }
          setSubtitleCues(
            nearbySubtitleCues(
              subtitleWindowsRef.current,
              subtitleWindowStartRef.current,
              windowMs,
            ),
          );
          if (isCurrent()) {
            setSubtitleLoading(false);
            setSubtitleError("");
          }
        } catch {
          if (controller.signal.aborted || timedOut || !isCurrent()) return;
          setSubtitleLoading(false);
          setSubtitleError(
            translating
              ? t(
                  "AI subtitle translation failed. Choose the original track or try again.",
                )
              : t(
                  "These subtitles could not be loaded. Choose another track or a local file.",
                ),
          );
        } finally {
          window.clearTimeout(timeout);
          finish();
        }
      })();
    },
    [t, translating, windowMs, translationKey],
  );

  const invalidateSubtitleRequests = useCallback(() => {
    subtitleGenerationRef.current++;
    for (const controller of subtitleRequestsRef.current.values())
      controller.abort();
    subtitleRequestsRef.current.clear();
    setTranslationPending(false);
  }, []);

  useEffect(() => {
    invalidateSubtitleRequests();
    const generation = subtitleGenerationRef.current;
    if (subtitleTrackUrlRef.current !== remoteSubtitleUrl)
      subtitleWindowsRef.current.clear();
    subtitleTrackUrlRef.current = remoteSubtitleUrl;
    subtitleWindowStartRef.current = currentSubtitleWindowStartMs;
    if (!remoteSubtitleUrl) {
      if (!selectedLocal) {
        setSubtitleLoading(false);
      }
      return;
    }
    for (const startMs of subtitleWindowsRef.current.keys()) {
      if (Math.abs(startMs - currentSubtitleWindowStartMs) > windowMs)
        subtitleWindowsRef.current.delete(startMs);
    }
    setSubtitleCues(
      nearbySubtitleCues(
        subtitleWindowsRef.current,
        currentSubtitleWindowStartMs,
        windowMs,
      ),
    );
    setSubtitleError("");
    const cached = subtitleWindowsRef.current.has(currentSubtitleWindowStartMs);
    setSubtitleLoading(!cached);
    if (!cached)
      requestSubtitleWindow(
        remoteSubtitleUrl,
        currentSubtitleWindowStartMs,
        generation,
      );
    return invalidateSubtitleRequests;
  }, [
    remoteSubtitleUrl,
    currentSubtitleWindowStartMs,
    requestSubtitleWindow,
    invalidateSubtitleRequests,
    selectedLocal,
    windowMs,
    subtitleSeekVersion,
  ]);

  // Fill one gap at a time starting at the playhead. A seek cancels the
  // pending request and gives the newly visible window priority.
  useEffect(() => {
    if (
      !completeTranslation ||
      !remoteSubtitleUrl ||
      !info?.durationSeconds ||
      !translationProgress?.starts.has(currentSubtitleWindowStartMs) ||
      subtitleRequestsRef.current.size
    )
      return;
    const count = Math.ceil((info.durationSeconds * 1000) / windowMs);
    for (let i = 1; i < count; i++) {
      const startMs =
        (currentSubtitleWindowStartMs + i * windowMs) % (count * windowMs);
      if (!translationProgress.starts.has(startMs)) {
        requestSubtitleWindow(
          remoteSubtitleUrl,
          startMs,
          subtitleGenerationRef.current,
        );
        break;
      }
    }
  }, [
    completeTranslation,
    remoteSubtitleUrl,
    info?.durationSeconds,
    translationProgress,
    currentSubtitleWindowStartMs,
    windowMs,
    requestSubtitleWindow,
    subtitleSeekVersion,
  ]);

  useEffect(() => {
    if (remoteSubtitleUrl && nextSubtitleWindowStartMs !== null)
      requestSubtitleWindow(
        remoteSubtitleUrl,
        nextSubtitleWindowStartMs,
        subtitleGenerationRef.current,
      );
  }, [
    remoteSubtitleUrl,
    nextSubtitleWindowStartMs,
    requestSubtitleWindow,
    subtitleSeekVersion,
  ]);

  // A deferred search must not restart playback or undo a newer manual choice.
  const lookupSubtitles = async (lookup: number | "manual") => {
    if (
      !info ||
      (lookup === "manual"
        ? !manualAvailable || searching
        : !info.subtitleLookup)
    )
      return;
    const audio = info.audioTracks.find(
      (track) => track.streamIndex === lookup,
    );
    if (lookup !== "manual") {
      const desired = preferredSubtitleLanguage(
        preferences,
        audio,
        grant.titleLanguages,
      );
      if (
        desired === "off" ||
        fullEmbeddedSubtitle(info, desired) ||
        info.externalSubtitleTracks?.some((track) =>
          usableExternalSubtitle(track, desired),
        )
      )
        return;
    }
    const choice = subtitleChoiceRef.current;
    const id = ++searchId.current;
    const manual = lookup === "manual";
    const discovery = manual || grant.automaticSubtitleLookup !== false;
    if (discovery) setLookupState("searching");
    try {
      const result = manual
        ? await api.getPlaybackManifest(
            grant.grantId,
            "manual",
            selectedAudio ?? undefined,
          )
        : await api.getPlaybackManifest(grant.grantId, lookup);
      if (id !== searchId.current) return;
      if (discovery) setLookupState("done");
      if (choice !== subtitleChoiceRef.current) {
        // Keep new suggestions available without replacing a newer selection.
        if (result.externalSubtitleTracks?.length)
          setInfo(
            (previous) =>
              previous && {
                ...previous,
                externalSubtitleTracks: result.externalSubtitleTracks,
              },
          );
        return;
      }
      // A translation refresh with automatic lookup off must not discard
      // the viewer's manually discovered tracks.
      const updated =
        !discovery && !result.externalSubtitleTracks?.length
          ? { ...result, externalSubtitleTracks: info.externalSubtitleTracks }
          : result;
      setInfo(
        manual && translating
          ? { ...updated, subtitleTranslation: translating }
          : updated,
      );
      if (!manual) {
        setSelectedSubtitle(
          preferredSubtitle(updated, preferences, audio, grant.titleLanguages),
        );
      }
    } catch {
      if (id === searchId.current && discovery) setLookupState("failed");
    }
  };

  const selectSubtitle = (trackId: string) => {
    invalidateSubtitleChoice();
    if (trackId !== selectedSubtitle) {
      invalidateSubtitleRequests();
      setSelectedSubtitle(trackId);
    } else if (remoteSubtitleUrl) {
      // Re-selecting a failed remote track should retry its current window.
      invalidateSubtitleRequests();
      setSubtitleSeekVersion((version) => version + 1);
    }
    setMenu(null);
  };

  useEffect(() => {
    const url = savedTranslationUrl ?? selectedLocal?.url;
    if (!url) return;
    let active = true;
    const controller = new AbortController();
    setSubtitleError("");
    setSubtitleLoading(true);
    void fetch(url, { signal: controller.signal, credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error(t("Subtitle download failed."));
        if (savedTranslationUrl)
          return SubtitleCueSchema.array()
            .max(10_000)
            .parse(await response.json())
            .map(({ startMs, endMs, text }) => ({
              start: startMs / 1000,
              end: endMs / 1000,
              text,
            }));
        return parseWebVtt(await response.text());
      })
      .then((cues) => {
        if (!active) return;
        setSubtitleCues(cues);
        setSubtitleLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setSubtitleLoading(false);
        setSubtitleError(t("The subtitle file could not be read."));
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [t, selectedLocal, savedTranslationUrl]);

  const restartAt = (seconds: number, audio = selectedAudio) => {
    const at =
      duration > 0
        ? Math.min(Math.max(0, seconds), Math.max(0, duration - 0.2))
        : Math.max(0, seconds);
    if (duration > 0) progressRef.current = (at / duration) * 100;
    positionSecondsRef.current = at;
    resumeAfterLoadRef.current = videoRef.current
      ? !videoRef.current.paused
      : true;
    videoRef.current?.pause();
    if (pauseBurstTimerRef.current !== null) {
      clearTimeout(pauseBurstTimerRef.current);
      pauseBurstTimerRef.current = null;
    }
    pauseResumePendingRef.current = false;
    setShowPauseBurst(false);
    setMediaLoading(true);
    if (audio !== selectedAudio && generating) setSelectedSubtitle("off");
    setSelectedAudio(audio);
    setPosition(at);
    setCaptionPosition(at);
    setSourceStart(at);
    setForceSourceRefresh(false);
    setSourceVersion((value) => value + 1);
    setScrubPosition(null);
    setPreview(null);
    setPlaybackError("");
  };

  const lastPlaybackPosition = () => {
    const mediaTime = videoRef.current?.currentTime;
    return Math.max(
      positionSecondsRef.current,
      mediaTime !== undefined && Number.isFinite(mediaTime)
        ? sourceStart + Math.max(0, mediaTime)
        : 0,
    );
  };

  const retryPlayback = () => {
    if (!info) {
      setLoadingError("");
      void api
        .getPlaybackManifest(grant.grantId)
        .then((manifest) => {
          if (!rootRef.current || closingRef.current) return;
          applyManifest(manifest);
        })
        .catch((error: unknown) => {
          if (rootRef.current && !closingRef.current)
            setLoadingError(safeErrorMessage(error));
        });
      return;
    }
    restartAt(lastPlaybackPosition());
    setForceSourceRefresh(true);
    resumeAfterLoadRef.current = true;
    setHasEnded(false);
    setNeedsClick(false);
    setRetryingPlayback(true);
    if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      setRetryingPlayback(false);
      setPlaybackError(
        t(
          "This video could not be reloaded. Try again or return to StreamerAI.",
        ),
      );
    }, 30_000);
  };

  const recoverInterruption = (reason: "early-end" | "network") => {
    const at = lastPlaybackPosition();
    // The browser knows the length of this response only. Compare the
    // absolute movie position with the manifest, allowing for muxer padding.
    const tolerance = Math.min(3, duration * 0.05);
    if (duration <= 0 || duration - at <= tolerance) return false;
    if (reason === "network" && !startedRef.current) return false;

    positionSecondsRef.current = at;
    progressRef.current = (at / duration) * 100;
    setPosition(at);
    setPlaying(false);
    void api
      .savePlaybackProgress(
        grant.grantId,
        progressRef.current,
        at,
        duration,
        reason,
      )
      .catch(() => undefined);

    const canResume = info?.seekable ?? grant.supportsHttpRange;
    if (autoRetriesRef.current < MAX_AUTO_RETRIES && canResume) {
      autoRetriesRef.current++;
      retryPlayback();
    } else {
      if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
      setRetryingPlayback(false);
      setMediaLoading(false);
      setPlaybackError(
        t(
          "Playback stopped early at {0}. Try reloading or choose another source.",
          formatTime(at),
        ),
      );
    }
    return true;
  };

  const commitSeek = (seconds: number) => {
    if (duration <= 0) return;
    invalidateSubtitleRequests();
    setSubtitleSeekVersion((version) => version + 1);
    restartAt(seconds);
  };

  const previewAtPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const percent = Math.max(
      0,
      Math.min(1, (event.clientX - bounds.left) / bounds.width),
    );
    const time = percent * duration;
    setPreview({ time, percent: percent * 100 });
    const now = Date.now();
    if (now - lastThumbnailAtRef.current >= 200) {
      lastThumbnailAtRef.current = now;
      setThumbnailAt(Math.floor(time / 5) * 5);
      setThumbnailFailed(false);
    }
  };

  const addSubtitleFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error(t("Subtitle files must be smaller than 5 MB."));
      }
      const vtt = subtitleFileToVtt(file.name, await file.text());
      const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
      const track = { id: randomUUID(), name: file.name, url };
      localUrlsRef.current.add(url);
      invalidateSubtitleChoice();
      setLocalSubtitles((current) => [...current, track]);
      invalidateSubtitleRequests();
      setSelectedSubtitle(`local:${track.id}`);
      setSubtitleError("");
      setMenu(null);
    } catch (error) {
      setSubtitleError(
        error instanceof Error
          ? error.message
          : t("The subtitle file could not be read."),
      );
    }
  };

  return (
    <div
      className={`video-player${controlsIdle ? " is-idle" : ""}${closing ? " is-closing" : ""}`}
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("Playing {0}", title.title)}
      tabIndex={-1}
      onPointerMove={revealControls}
      onPointerDown={revealControls}
    >
      <div
        className="video-player__stage"
        style={{
          backgroundImage:
            title.backdropUrl || title.posterUrl
              ? `linear-gradient(#0009, #000), url("${title.backdropUrl ?? title.posterUrl}")`
              : undefined,
        }}
      >
        {info && (
          <video
            key={`${sourceVersion}:${selectedAudio ?? "silent"}`}
            ref={videoRef}
            className={`video-player__video${isPaused ? " is-paused" : ""}`}
            src={mediaUrl}
            poster={title.backdropUrl ?? title.posterUrl ?? undefined}
            playsInline
            preload="auto"
            onCanPlay={() => {
              setMediaLoading(false);
              if (retryTimerRef.current !== null) {
                clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
              }
              setRetryingPlayback(false);
              if (!resumeAfterLoadRef.current || resumePrompt) return;
              resumeAfterLoadRef.current = false;
              void videoRef.current
                ?.play()
                .then(() => setNeedsClick(false))
                .catch(() => setNeedsClick(true));
            }}
            onPlay={() => {
              startedRef.current = true;
              setHasEnded(false);
              setPlaying(true);
              if (pauseResumePendingRef.current) {
                pauseResumePendingRef.current = false;
                setShowPauseBurst(true);
                if (pauseBurstTimerRef.current !== null)
                  clearTimeout(pauseBurstTimerRef.current);
                pauseBurstTimerRef.current = setTimeout(
                  () => setShowPauseBurst(false),
                  650,
                );
              }
            }}
            onWaiting={() => setMediaLoading(true)}
            onPlaying={() => setMediaLoading(false)}
            onPause={() => {
              setPlaying(false);
              if (startedRef.current && duration > 0 && !closingRef.current) {
                void api
                  .savePlaybackProgress(
                    grant.grantId,
                    progressRef.current,
                    positionSecondsRef.current,
                    durationSecondsRef.current,
                  )
                  .catch(() => undefined);
              }
            }}
            onTimeUpdate={(event) => {
              // Loading a new response alone does not prove recovery.
              if (event.currentTarget.currentTime >= RETRY_RESET_SECONDS)
                autoRetriesRef.current = 0;
              const at = sourceStart + event.currentTarget.currentTime;
              setPosition(at);
              setCaptionPosition(at);
              positionSecondsRef.current = at;
              if (duration > 0) {
                progressRef.current = Math.min(100, (at / duration) * 100);
                if (
                  startedRef.current &&
                  Date.now() - lastProgressAtRef.current > 15_000
                ) {
                  lastProgressAtRef.current = Date.now();
                  void api
                    .savePlaybackProgress(
                      grant.grantId,
                      progressRef.current,
                      positionSecondsRef.current,
                      durationSecondsRef.current,
                    )
                    .catch(() => undefined);
                }
              }
            }}
            onEnded={() => {
              if (
                closingRef.current ||
                episodeSwitching ||
                resumePrompt ||
                presenceDeadline !== null
              )
                return;
              if (recoverInterruption("early-end")) return;
              setPlaying(false);
              setHasEnded(true);
              if (duration > 0) {
                positionSecondsRef.current = duration;
                setPosition(duration);
                setCaptionPosition(duration);
              }
              progressRef.current = 100;
              endSave.current = api
                .savePlaybackProgress(grant.grantId, 100, duration, duration)
                .catch(() => undefined);
              if (
                title.kind === "series" &&
                episode &&
                preferences.autoPlayNextEpisode
              ) {
                const count = completedEpisodes + 1;
                const limit = preferences.presenceCheckEpisodes;
                if (limit > 0 && count >= limit) {
                  cancelNextEpisode();
                  setMenu(null);
                  setPresenceDeadline(Date.now() + 60_000);
                } else void queueNextEpisode(count);
              }
            }}
            onLoadedData={() => {
              if (retryTimerRef.current !== null) {
                clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
              }
              setRetryingPlayback(false);
              setPlaybackError("");
            }}
            onError={(event) => {
              if (closingRef.current || episodeSwitching) return;
              if (event.currentTarget.error?.code === MEDIA_ERR_NETWORK) {
                if (!resumePrompt && recoverInterruption("network")) return;
                window.dispatchEvent(new Event(connectionInterrupted));
              }
              setMediaLoading(false);
              if (retryTimerRef.current !== null) {
                clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
              }
              setRetryingPlayback(false);
              setPlaying(false);
              setPlaybackError(
                t(
                  "This video could not be played. Try reloading or return to StreamerAI.",
                ),
              );
            }}
            onClick={togglePlayback}
          />
        )}
        {captionText && (
          <div
            className="video-player__captions"
            aria-live="off"
            style={{
              color: subtitleColor,
              fontFamily:
                preferences.subtitleFont === "serif"
                  ? "Georgia, serif"
                  : preferences.subtitleFont === "mono"
                    ? "Consolas, monospace"
                    : "Arial, sans-serif",
              fontSize: `clamp(${Math.round((16 * subtitleSizePercent) / 100)}px, ${(2.4 * subtitleSizePercent) / 100}vw, ${Math.round((30 * subtitleSizePercent) / 100)}px)`,
            }}
          >
            <span>{captionText}</span>
          </div>
        )}
        <div className="video-player__top">
          <div>
            <Brand className="brand--player" />
            <p className="video-player__eyebrow">{t("Now playing")}</p>
            <h2>
              {title.title}
              {title.kind === "series" && episode && (
                <>
                  {" "}
                  <span aria-hidden="true">•</span> S
                  {String(episode.seasonNumber).padStart(2, "0")}E
                  {String(episode.episodeNumber).padStart(2, "0")}
                  {(episodeTitle || loadedEpisodeTitle) &&
                    ` · ${episodeTitle || loadedEpisodeTitle}`}
                </>
              )}
            </h2>
            {title.year && <small>{title.year}</small>}
          </div>
          <button
            type="button"
            className="video-player__icon-button video-player__close-button close-icon-button"
            onClick={closePlayer}
            aria-label={t("Close player")}
          >
            <Icon name="close" size={24} />
          </button>
        </div>

        {!info && !loadingError && (
          <div className="video-player__center-message" role="status">
            <span className="video-player__spinner" />
            {t("Preparing your video…")}
          </div>
        )}
        {info && retryingPlayback && !playbackError && (
          <div className="video-player__center-message" role="status">
            <span className="video-player__spinner" />
            {t("Reloading from")} {formatTime(positionSecondsRef.current)}…
          </div>
        )}
        {(loadingError || playbackError) && (
          <div
            className="video-player__center-message video-player__center-message--error"
            role="alert"
          >
            <strong>
              <Icon name="warning" /> {t("Playback unavailable")}
            </strong>
            <span>{loadingError || playbackError}</span>
            <button
              type="button"
              className="button button--secondary"
              onClick={closePlayer}
            >
              <Icon name="back" />
              {t("Back to StreamerAI")}
            </button>
            <button
              type="button"
              className="button button--primary"
              onClick={retryPlayback}
            >
              <Icon name="updates" />
              {t("Retry playback")}
            </button>
          </div>
        )}
        {resumePrompt && info && (
          <div className="video-player__resume-backdrop">
            <section
              className="video-player__resume-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="resume-title"
            >
              <p className="video-player__eyebrow">
                {t("Playback progress saved")}
              </p>
              <h3 id="resume-title">{t("Continue watching?")}</h3>
              <p>
                {t("Pick up at")} {formatTime(sourceStart)}
                {t(", or start from the beginning.")}
              </p>
              <div className="video-player__resume-actions">
                <button
                  type="button"
                  className="button button--primary video-player__continue"
                  onClick={() => chooseResume(true)}
                >
                  <span style={{ animationDuration: "5s" }} />
                  <span className="video-player__continue-label">
                    {t("Continue watching")} <small>{resumeCountdown}</small>
                  </span>
                </button>
                <button
                  type="button"
                  className="button button--secondary button--play-action"
                  onClick={() => chooseResume(false)}
                >
                  {t("Play from the beginning")}
                </button>
              </div>
            </section>
          </div>
        )}
        {presenceDeadline !== null && (
          <PresencePrompt
            deadline={presenceDeadline}
            onContinue={() => {
              if (closingRef.current) return;
              setPresenceDeadline(null);
              void queueNextEpisode();
            }}
            onStop={closePlayer}
            onExpire={expirePlayback}
          />
        )}
        {(findingNextEpisode ||
          (nextEpisodeCountdown !== null && queuedEpisode) ||
          (nextEpisodeNotice && !queuedEpisode)) && (
          <div className="video-player__next-episode-backdrop">
            <section
              className="video-player__next-episode"
              role="group"
              aria-label={t("Next episode")}
              aria-live="polite"
              aria-busy={findingNextEpisode || undefined}
            >
              <p className="video-player__eyebrow">{t("Up next")}</p>
              <h3>
                {shownNextEpisode ? (
                  <>
                    S{String(shownNextEpisode.seasonNumber).padStart(2, "0")}E
                    {String(shownNextEpisode.episodeNumber).padStart(2, "0")} ·{" "}
                    {shownNextEpisode.title}
                  </>
                ) : findingNextEpisode ? (
                  t("Finding next episode…")
                ) : (
                  t("No next episode available")
                )}
              </h3>
              {findingNextEpisode ? (
                <p role="status">{t("Loading episode guide…")}</p>
              ) : (
                <>
                  <p>{nextEpisodeNotice}</p>
                  {nextEpisodeCountdown !== null && (
                    <p>
                      {t("Starting in")} {nextEpisodeCountdown} {t("seconds")}
                    </p>
                  )}
                </>
              )}
              <div className="video-player__next-episode-actions">
                {(findingNextEpisode || queuedEpisode) && (
                  <button
                    className={`button button--primary button--play-action video-player__next-play${findingNextEpisode ? " is-checking" : ""}`}
                    type="button"
                    disabled={findingNextEpisode || episodeSwitching}
                    aria-label={
                      findingNextEpisode
                        ? t("Loading next episode")
                        : t("Play now")
                    }
                    aria-busy={findingNextEpisode || undefined}
                    onClick={() =>
                      queuedEpisode && void playEpisode(queuedEpisode)
                    }
                  >
                    {findingNextEpisode ? (
                      <span
                        className="video-player__next-check-dots"
                        aria-hidden="true"
                      >
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      <>
                        <span
                          className="video-player__next-play-progress"
                          aria-hidden="true"
                        />
                        <span className="video-player__next-play-label">
                          {t("Play now")}
                        </span>
                      </>
                    )}
                  </button>
                )}
                <button
                  className="button button--secondary"
                  type="button"
                  onClick={cancelNextEpisode}
                >
                  {findingNextEpisode || queuedEpisode
                    ? t("Cancel")
                    : t("Close")}
                </button>
              </div>
            </section>
          </div>
        )}
        {(isPaused || showPauseBurst) && (
          <div
            className={`video-player__paused-indicator${showPauseBurst ? " is-resuming" : ""}`}
            aria-hidden="true"
          >
            <PauseIcon size="overlay" />
          </div>
        )}

        {info && !loadingError && !playbackError && !retryingPlayback && (
          <div className="video-player__controls">
            {needsClick && !playing && !resumePrompt && (
              <p className="video-player__audio-notice" role="status">
                <Icon name="play" size={16} />
                {t("Press Play to start playback with sound.")}
              </p>
            )}
            {info.audioTracks.length === 0 && (
              <p className="video-player__audio-notice" role="status">
                <Icon name="warning" size={16} />
                {t(
                  "No audio track was found in this file. Try another source.",
                )}
              </p>
            )}
            {audioOutputError && (
              <p className="video-player__audio-notice" role="status">
                <Icon name="warning" size={16} />
                {audioOutputError}
              </p>
            )}
            {episodeError && (
              <p className="video-player__subtitle-error" role="alert">
                <Icon name="error" size={16} />
                {t("Could not start that episode:")} {episodeError}
              </p>
            )}
            {captionError && (
              <p
                id="video-player-subtitle-error"
                className="video-player__subtitle-error"
                role="alert"
              >
                <Icon name="error" size={16} />
                {captionError}
              </p>
            )}
            {duration > 0 && (
              <div
                className="video-player__timeline"
                onPointerMove={previewAtPointer}
                onPointerLeave={() => setPreview(null)}
              >
                {preview && (
                  <div
                    className="video-player__preview"
                    style={{ left: `${preview.percent}%` }}
                  >
                    {!thumbnailFailed && (
                      <img
                        src={`${grant.url}/thumbnail?at=${thumbnailAt}`}
                        alt=""
                        onError={() => setThumbnailFailed(true)}
                      />
                    )}
                    <span>{formatTime(preview.time)}</span>
                  </div>
                )}
                <input
                  className="video-player__seek"
                  type="range"
                  min={0}
                  max={duration}
                  step={0.1}
                  value={Math.min(shownPosition, duration)}
                  style={
                    { "--seek-progress": `${progress}%` } as React.CSSProperties
                  }
                  aria-label={t("Seek through video")}
                  aria-valuetext={t(
                    "{0} of {1}",
                    formatTime(shownPosition),
                    formatTime(duration),
                  )}
                  onChange={(event) =>
                    setScrubPosition(Number(event.target.value))
                  }
                  onPointerUp={(event) =>
                    commitSeek(Number(event.currentTarget.value))
                  }
                  onKeyUp={(event) => {
                    if (
                      [
                        "ArrowLeft",
                        "ArrowRight",
                        t("Home"),
                        "End",
                        "PageUp",
                        "PageDown",
                      ].includes(event.key)
                    ) {
                      commitSeek(Number(event.currentTarget.value));
                    }
                  }}
                />
              </div>
            )}
            <div className="video-player__control-row">
              {title.kind === "series" && episode && (
                <>
                  <button
                    type="button"
                    className="video-player__episode-button"
                    disabled={!previousEpisode || episodeSwitching}
                    onClick={() =>
                      previousEpisode && void playEpisode(previousEpisode)
                    }
                    aria-label={
                      previousEpisode
                        ? t(
                            "Play previous episode, season {0}, episode {1}",
                            previousEpisode.seasonNumber,
                            previousEpisode.episodeNumber,
                          )
                        : t("No previous episode available")
                    }
                  >
                    {t("‹ Previous")}
                  </button>
                  <button
                    type="button"
                    className="video-player__episode-button"
                    disabled={!nextEpisode || episodeSwitching}
                    onClick={() => nextEpisode && void queueNextEpisode()}
                    aria-label={
                      nextEpisode
                        ? t(
                            "Play next episode, season {0}, episode {1}",
                            nextEpisode.seasonNumber,
                            nextEpisode.episodeNumber,
                          )
                        : t("No next episode available")
                    }
                  >
                    {t("Next ›")}
                  </button>
                </>
              )}
              <span className="video-player__time">
                {formatTime(shownPosition)}{" "}
                <span>/ {duration > 0 ? formatTime(duration) : "—"}</span>
              </span>
              <div className="video-player__spacer" />
              <div
                className="video-player__transport"
                role="group"
                aria-label={t("Playback controls")}
              >
                <button
                  type="button"
                  className="video-player__text-button"
                  aria-label={t(
                    "Skip back {0} seconds",
                    preferences.skipSeconds,
                  )}
                  disabled={duration <= 0 || mediaLoading}
                  onClick={() => commitSeek(position - preferences.skipSeconds)}
                >
                  -{preferences.skipSeconds}s
                </button>
                <button
                  type="button"
                  className={`video-player__icon-button video-player__play-toggle${mediaLoading ? " is-loading" : ""}`}
                  ref={playToggleRef}
                  onClick={togglePlayback}
                  disabled={mediaLoading}
                  aria-label={
                    mediaLoading
                      ? t("Loading video")
                      : playing
                        ? t("Pause")
                        : t("Play")
                  }
                  aria-busy={mediaLoading}
                >
                  <span
                    className="video-player__play-symbol"
                    aria-hidden="true"
                  >
                    {playing ? (
                      <PauseIcon size="control" />
                    ) : (
                      <Icon name="play" size={20} />
                    )}
                  </span>
                  <span
                    className="video-player__loading-dots"
                    aria-hidden="true"
                  >
                    <span />
                    <span />
                    <span />
                  </span>
                </button>
                <button
                  type="button"
                  className="video-player__text-button"
                  aria-label={t(
                    "Skip forward {0} seconds",
                    preferences.skipSeconds,
                  )}
                  disabled={duration <= 0 || mediaLoading}
                  onClick={() => commitSeek(position + preferences.skipSeconds)}
                >
                  +{preferences.skipSeconds}s
                </button>
              </div>
              <button
                type="button"
                className="video-player__icon-button"
                onClick={() => {
                  if (muted || volume === 0) {
                    setMuted(false);
                    if (volume === 0) setVolume(0.5);
                  } else {
                    setMuted(true);
                  }
                }}
                aria-label={muted || volume === 0 ? t("Unmute") : t("Mute")}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="video-player__volume-icon"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3.5 9v6H8l5 4V5L8 9H3.5Z" />
                  {!muted && volume > 0 && (
                    <path d="M16 9.2a4.2 4.2 0 0 1 0 5.6" />
                  )}
                  {!muted && volume >= 0.5 && (
                    <path d="M18.7 6.6a8 8 0 0 1 0 10.8" />
                  )}
                  {(muted || volume === 0) && (
                    <path
                      className="video-player__volume-mute-mark"
                      d="m16.2 9.2 5.1 5.6m0-5.6-5.1 5.6"
                    />
                  )}
                </svg>
              </button>
              <input
                className="video-player__volume"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={(event) => {
                  setVolume(Number(event.target.value));
                  setMuted(false);
                }}
                aria-label={t("Volume")}
              />
              <div className="video-player__menu-anchor">
                <button
                  type="button"
                  className="video-player__text-button video-player__speed"
                  aria-label={t("Playback speed")}
                  aria-description={playbackRate.toLocaleString(t.locale) + "×"}
                  title={t("Playback speed")}
                  aria-expanded={menu === "speed"}
                  onClick={() => setMenu(menu === "speed" ? null : "speed")}
                >
                  {playbackRate.toLocaleString(t.locale)}×
                </button>
                {menu === "speed" && (
                  <div
                    className="video-player__menu video-player__speed-menu"
                    role="group"
                    aria-label={t("Playback speed")}
                  >
                    <strong>{t("Playback speed")}</strong>
                    {[0.5, 1, 1.5, 2].map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        aria-pressed={rate === playbackRate}
                        className={rate === playbackRate ? "is-selected" : ""}
                        onClick={() => {
                          setPlaybackRate(rate);
                          dismissMenu();
                        }}
                      >
                        {rate.toLocaleString(t.locale)}×
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="video-player__menu-anchor">
                <button
                  type="button"
                  className="video-player__text-button"
                  onClick={() => setMenu(menu === "audio" ? null : "audio")}
                  aria-expanded={menu === "audio"}
                >
                  {t("Audio")}
                </button>
                {menu === "audio" && (
                  <div
                    className="video-player__menu"
                    role="group"
                    aria-label={t("Audio tracks")}
                  >
                    <strong>{t("Audio tracks")}</strong>
                    {info.audioTracks.length === 0 && (
                      <span>{t("No audio tracks")}</span>
                    )}
                    {info.audioTracks.map((track, index) => (
                      <button
                        type="button"
                        key={track.streamIndex}
                        className={
                          selectedAudio === track.streamIndex
                            ? "is-selected"
                            : ""
                        }
                        onClick={() => {
                          const mediaTime = videoRef.current?.currentTime;
                          invalidateSubtitleChoice();
                          invalidateSearch();
                          setLookupState("idle");
                          restartAt(
                            mediaTime !== undefined &&
                              Number.isFinite(mediaTime)
                              ? sourceStart + mediaTime
                              : position,
                            track.streamIndex,
                          );
                          if (!grant.titleLanguages?.subtitles) {
                            const preferred = preferredSubtitle(
                              info,
                              preferences,
                              track,
                            );
                            if (preferred !== selectedSubtitle) {
                              invalidateSubtitleRequests();
                              setSelectedSubtitle(preferred);
                            }
                            void lookupSubtitles(track.streamIndex);
                          }
                          setMenu(null);
                        }}
                      >
                        <span>
                          {track.title ??
                            track.language?.toUpperCase() ??
                            t("Track {0}", index + 1)}
                        </span>
                        <small>
                          {channelLabel(t, track.channels, track.channelLayout)}{" "}
                          · {track.codec.toUpperCase()}
                        </small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="video-player__menu-anchor">
                <button
                  type="button"
                  className={`video-player__text-button video-player__subtitle-toggle${subtitleLoading || processing ? " is-loading" : ""}`}
                  onClick={() => {
                    setMenu(menu === "subtitles" ? null : "subtitles");
                  }}
                  aria-expanded={menu === "subtitles"}
                  aria-busy={
                    searching || subtitleLoading || processing || translatingNow
                  }
                  title={
                    activeOrigin
                      ? t(subtitleOrigins[activeOrigin].label)
                      : undefined
                  }
                  aria-describedby={
                    captionError ? "video-player-subtitle-error" : undefined
                  }
                >
                  {translating ? (
                    <SubtitleBolt active={translatingNow} />
                  ) : activeOrigin === "local" ? (
                    <Icon name={subtitleOrigins[activeOrigin].icon} size={16} />
                  ) : generating ||
                    hasGenerated ||
                    transcriptionOffer === "ready" ? (
                    <>
                      <SubtitleBolt audio active={processing} />
                      {processing && generated.translated && (
                        <SubtitleBolt active />
                      )}
                    </>
                  ) : null}
                  <span className={noSubtitles ? "is-unavailable" : undefined}>
                    {translationIncomplete && translating?.storage
                      ? t("Translating…")
                      : processing || translationIncomplete
                        ? t("Transcribing...")
                        : t("Subtitles")}
                    {processing && transcriptionProgress
                      ? " · " + transcriptionProgress
                      : ""}
                  </span>
                  {captionError && (
                    <span
                      className="video-player__subtitle-warning"
                      aria-hidden="true"
                    >
                      !
                    </span>
                  )}
                </button>
                {menu === "subtitles" && (
                  <div
                    className="video-player__menu video-player__subtitle-menu"
                    role="group"
                    aria-label={t("Subtitle tracks")}
                  >
                    <SubtitleMenuHeader
                      value={{ subtitleColor, subtitleSizePercent }}
                      onChange={setCaptionStyle}
                    >
                      {(manualAvailable ||
                        lookupState !== "idle" ||
                        grant.automaticSubtitleLookup ||
                        externalSubtitleTracks.length > 0) && (
                        <button
                          type="button"
                          className="video-player__lookup"
                          disabled={searching || !manualAvailable}
                          aria-busy={searching}
                          title={lookupLabel}
                          onClick={() => void lookupSubtitles("manual")}
                        >
                          <SearchLens active={searching} missed={missed} />
                          <span className="sr-only" aria-live="polite">
                            {lookupLabel}
                          </span>
                        </button>
                      )}
                    </SubtitleMenuHeader>
                    <button
                      type="button"
                      className={
                        selectedSubtitle === "off" ? "is-selected" : ""
                      }
                      onClick={() => {
                        selectSubtitle("off");
                      }}
                    >
                      {t("Off")}
                    </button>
                    {(hasGenerated ||
                      generating ||
                      transcriptionOffer === "ready") && (
                      <button
                        type="button"
                        className={generating ? "is-selected" : ""}
                        aria-pressed={generating}
                        onClick={() => {
                          if (processing) {
                            selectSubtitle("off");
                            return;
                          }
                          setSubtitleError("");
                          startGeneration(hasSaved ? "saved" : undefined);
                          selectSubtitle(generatedTrack);
                        }}
                      >
                        <span>
                          {processing
                            ? t("Cancel transcription")
                            : hasGenerated
                              ? t("Generated subtitles")
                              : t("Generate subtitles")}
                        </span>
                        <SubtitleOrigin
                          source="generated"
                          active={processing}
                        />
                        <small>
                          {processing
                            ? t(
                                "Transcribing audio {0}",
                                transcriptionProgress ?? "…",
                              )
                            : generated?.unsaved
                              ? t(
                                  "Could not save · Available for this session only",
                                )
                              : hasSaved
                                ? t("Saved on server · Selected audio")
                                : t(
                                    "Runs locally and saves subtitles on the server for this audio track",
                                  )}
                        </small>
                      </button>
                    )}
                    {hasGenerated &&
                      !processing &&
                      transcriptionOffer === "ready" && (
                        <button
                          type="button"
                          onClick={() => {
                            setSubtitleError("");
                            startGeneration("regenerate");
                            selectSubtitle(generatedTrack);
                          }}
                        >
                          <span
                            className="video-player__subtitle-origin"
                            data-source="generated"
                          >
                            <SubtitleBolt audio active={false} />{" "}
                            {t("Regenerate subtitles")}
                          </span>
                          <small>
                            {t(
                              "Replaces the saved copy only after a successful transcription.",
                            )}
                          </small>
                        </button>
                      )}
                    {transcriptionOffer === "setup" && (
                      <span>
                        <Icon name="info" size={16} />{" "}
                        {t(
                          "To generate subtitles from audio, enable Whisper audio transcription in Administration → Agent.",
                        )}
                      </span>
                    )}
                    {plan && aiTrack && (
                      <button
                        type="button"
                        className={translating ? "is-selected" : ""}
                        aria-pressed={!!translating}
                        onClick={() => selectSubtitle(aiTrack)}
                      >
                        <span>
                          {plan.from.toUpperCase()} → {plan.to.toUpperCase()}
                        </span>
                        <SubtitleOrigin
                          source="translated"
                          active={translatingNow}
                        />
                        {hasTranslation ? (
                          <small>{t("Saved SRT")}</small>
                        ) : translationProgress?.status === "unsaved" ? (
                          <small>
                            {t(
                              "Could not save subtitles. Translation will continue as you watch.",
                            )}
                          </small>
                        ) : completeTranslation && info.durationSeconds ? (
                          <small>
                            {t("Translating the whole video")} ·{" "}
                            {Math.min(
                              99,
                              Math.floor(
                                (100 *
                                  (translationProgress?.starts.size ?? 0)) /
                                  Math.ceil(
                                    (info.durationSeconds * 1000) / windowMs,
                                  ),
                              ),
                            )}
                            %
                          </small>
                        ) : null}
                        {plan.agent && !hasTranslation && (
                          <small>
                            {plan.agent}{" "}
                            {t("· Sends text to the agent. Charges may apply.")}
                          </small>
                        )}
                      </button>
                    )}
                    {info.subtitleTracks.map((track, index) => (
                      <button
                        type="button"
                        key={track.streamIndex}
                        className={
                          selectedSubtitle === `embedded:${track.streamIndex}`
                            ? "is-selected"
                            : ""
                        }
                        onClick={() => {
                          selectSubtitle(`embedded:${track.streamIndex}`);
                        }}
                      >
                        {track.title ??
                          track.language?.toUpperCase() ??
                          t("Track {0}", index + 1)}
                        <SubtitleOrigin source="embedded" />
                      </button>
                    ))}
                    {externalSubtitleTracks.map((track) => (
                      <button
                        type="button"
                        key={track.fileId}
                        className={
                          selectedSubtitle === `external:${track.fileId}`
                            ? "is-selected"
                            : ""
                        }
                        onClick={() => {
                          selectSubtitle(`external:${track.fileId}`);
                        }}
                      >
                        {track.filename}
                        {track.forced ? " · " + t("Forced") : ""}
                        <span className="video-player__match-row">
                          <SubtitleOrigin source="external" />
                          <SubtitleMatch score={track.matchScore} />
                        </span>
                      </button>
                    ))}
                    {localSubtitles.map((track) => (
                      <button
                        type="button"
                        key={track.id}
                        className={
                          selectedSubtitle === `local:${track.id}`
                            ? "is-selected"
                            : ""
                        }
                        onClick={() => {
                          selectSubtitle(`local:${track.id}`);
                        }}
                      >
                        {track.name}
                        <SubtitleOrigin source="local" />
                      </button>
                    ))}
                    <button
                      type="button"
                      className="video-player__add-subtitle"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Icon name="plus" size={16} /> {t("Load subtitle file")}
                    </button>
                  </div>
                )}
              </div>
              <input
                ref={fileInputRef}
                className="sr-only"
                type="file"
                accept=".srt,.vtt,.ass,.ssa,text/vtt"
                aria-label={t("Choose subtitle file")}
                onChange={(event) => {
                  void addSubtitleFile(event.currentTarget.files?.[0]);
                  event.currentTarget.value = "";
                }}
              />
              <button
                type="button"
                className="video-player__icon-button"
                onClick={() => {
                  if (document.fullscreenElement)
                    void document.exitFullscreen();
                  else void rootRef.current?.requestFullscreen();
                }}
                aria-label={t("Toggle full screen")}
              >
                <Icon name="fullscreen" size={22} />
              </button>
            </div>
            <p className="video-player__hint">
              {t("Space / Alt+Space: play or pause · Mouse wheel: volume")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
