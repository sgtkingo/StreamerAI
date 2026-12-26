import { type Translate, useTranslation } from "../i18n";
import { useEffect, useState } from "react";
import type { CatalogTitle, PlaybackPreferences } from "@streamer-ai/contracts";
import type { EpisodeSelection } from "@streamer-ai/contracts";
import {
  titleLanguageBadges,
  titleLanguageLabel,
} from "../title-language-label";
import { SourceOriginStack, titleSourceProviderIds } from "./SourceIcon";
import { Icon } from "./Icon";
import { DownloadButton, DownloadGlyph } from "./DownloadButton";
import { useDownloadManager } from "./DownloadManager";
import { hasDownloadableSource } from "./download-capability";
import { formatEpisodeCode, sameEpisode } from "./episode-sequence";
import type { PlaybackCheckState } from "./usePlaybackChecks";

let cardHoverAudioContext: AudioContext | null = null;
let lastCardHoverTickAt = 0;

export function playCardHoverTick() {
  if (
    typeof window === "undefined" ||
    typeof window.AudioContext !== "function"
  )
    return;
  const now = performance.now();
  if (now - lastCardHoverTickAt < 100) return;
  lastCardHoverTickAt = now;

  try {
    cardHoverAudioContext ??= new window.AudioContext();
    const context = cardHoverAudioContext;
    const play = () => {
      const startAt = context.currentTime;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(1350, startAt);
      oscillator.frequency.exponentialRampToValueAtTime(760, startAt + 0.035);
      gain.gain.setValueAtTime(0.025, startAt);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.045);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(startAt);
      oscillator.stop(startAt + 0.05);
    };
    if (context.state === "suspended") {
      void context
        .resume()
        .then(play)
        .catch(() => undefined);
    } else {
      play();
    }
  } catch {
    // Hover sound is decorative and may be unavailable in restricted browsers.
  }
}

interface TitleCardProps {
  item: CatalogTitle;
  preferences: PlaybackPreferences;
  reason?: string;
  episode?: EpisodeSelection;
  episodeTitle?: string;
  episodeSynopsis?: string;
  hero?: boolean;
  onPlay: (
    item: CatalogTitle,
    episode?: EpisodeSelection,
    sourceId?: string,
  ) => void;
  onOpen?: (item: CatalogTitle, episode?: EpisodeSelection) => void;
  onDownloadSeries?: (item: CatalogTitle) => void;
  onPriority?: (item: CatalogTitle) => Promise<"low" | "high">;
  onAdd: (item: CatalogTitle) => void;
  onRemove?: (item: CatalogTitle) => void;
  playbackEnabled?: boolean;
  pendingAction?: "play" | "add" | "remove";
  playbackCheck?: PlaybackCheckState;
}

function ratingPercent(item: CatalogTitle): number | null {
  const rating = item.ratings[0];
  return rating ? Math.round((rating.value / rating.scale) * 100) : null;
}

function ratingLabel(t: Translate, item: CatalogTitle): string {
  const rating = item.ratings[0];
  const percent = ratingPercent(item);
  if (!rating || percent === null) return t("Rating pending");
  return `${rating.source} ${percent}%`;
}

function availabilityLabel(t: Translate, item: CatalogTitle): string {
  if (item.availability === "available")
    return item.formats[0]?.label ?? t("Playable");
  if (item.availability === "partial" && item.seriesCoverage) {
    return t(
      "{0}/{1} episodes",
      item.seriesCoverage.episodesAvailable,
      item.seriesCoverage.episodesTotal,
    );
  }
  if (item.availability === "unknown") return t("Availability needs recheck");
  return t("Not found on {0}", item.availabilityProvider ?? t("media source"));
}

function SeriesCoverageGlyph({
  available,
  total,
}: {
  available: number;
  total: number;
}) {
  const t = useTranslation();
  const missing = Math.max(0, total - available);
  const missingRatio = total > 0 ? missing / total : 0;
  const state =
    total === 0
      ? "some"
      : missing === 0
        ? "complete"
        : missingRatio > 0.5
          ? "many"
          : "some";

  return (
    <svg
      className={`series-coverage__glyph series-coverage__glyph--${state}`}
      viewBox="0 0 24 16"
      role="img"
      aria-label={
        total === 0
          ? t("Episode coverage loading")
          : missing === 0
            ? t("All episodes found")
            : t("{0} of {1} episodes missing", missing, total)
      }
      focusable="false"
    >
      <rect
        className="series-coverage__frame series-coverage__frame--one"
        x="1"
        y="1"
        width="13"
        height="11"
        rx="1.5"
      />
      <rect
        className="series-coverage__frame series-coverage__frame--two"
        x="5"
        y="3"
        width="13"
        height="11"
        rx="1.5"
      />
      <rect
        className="series-coverage__frame series-coverage__frame--three"
        x="9"
        y="5"
        width="13"
        height="10"
        rx="1.5"
      />
    </svg>
  );
}

export function titleHasPlayableVariant(item: CatalogTitle): boolean {
  if (item.formats.length === 0) return false;
  if (item.availability === "available") return true;
  return (
    item.kind === "series" &&
    item.availability === "partial" &&
    item.seriesCoverage !== null &&
    item.seriesCoverage.episodesAvailable > 0 &&
    item.seriesCoverage.nextEpisodeLabel !== null
  );
}

export function TitleCard({
  item,
  preferences,
  reason,
  episode,
  episodeTitle,
  episodeSynopsis,
  hero = false,
  onPlay,
  onOpen,
  onDownloadSeries,
  onPriority,
  onAdd,
  onRemove,
  playbackEnabled = true,
  pendingAction,
  playbackCheck,
}: TitleCardProps) {
  const t = useTranslation();
  const downloadManager = useDownloadManager();
  const batch =
    item.kind === "series" ? downloadManager?.batchFor(item) : undefined;
  const movieDownload =
    item.kind === "movie" ? downloadManager?.movieFor(item) : undefined;
  const playable = titleHasPlayableVariant(item);
  const episodeForPlayback =
    item.kind === "series"
      ? (episode ?? item.resumeEpisode ?? { seasonNumber: 1, episodeNumber: 1 })
      : undefined;
  const cachedPlayable = episodeForPlayback
    ? (item.sources?.some(
        (source) =>
          source.seasonNumber === episodeForPlayback.seasonNumber &&
          source.episodeNumber === episodeForPlayback.episodeNumber,
      ) ??
      (item.availability === "available" &&
        item.seriesCoverage?.complete === true))
    : item.availability === "available" || item.availability === "partial";
  const checkStatus =
    playbackCheck?.status ?? (cachedPlayable ? "ready" : "unknown");
  const [priority, setPriority] = useState(item.priority ?? "low");
  const [priorityBusy, setPriorityBusy] = useState(false);
  const [priorityError, setPriorityError] = useState(false);
  useEffect(() => setPriority(item.priority ?? "low"), [item.priority]);
  const seriesSearchActive = item.seriesSearchActive;
  const checkedLanguages =
    playbackCheck?.status === "ready" &&
    playbackCheck.audioLanguages &&
    playbackCheck.subtitleLanguages
      ? {
          audioLanguages: playbackCheck.audioLanguages,
          subtitleLanguages: playbackCheck.subtitleLanguages,
        }
      : undefined;
  const languageLabel =
    !playbackEnabled || checkStatus === "ready"
      ? titleLanguageLabel(item, preferences, checkedLanguages, true, t)
      : null;
  const languageBadges =
    !playbackEnabled || checkStatus === "ready"
      ? titleLanguageBadges(item, preferences, checkedLanguages, true, t)
      : null;
  const resumeEpisode =
    episodeForPlayback && sameEpisode(item.resumeEpisode, episodeForPlayback)
      ? episodeForPlayback
      : null;
  const continueMovie =
    item.kind === "movie" &&
    checkStatus === "ready" &&
    item.progressPercent !== null &&
    item.progressPercent >= 2 &&
    item.progressPercent < 95;
  const playAction = (
    <>
      <span className="play-action__icon" aria-hidden="true">
        <Icon name="play" size={15} />
      </span>
      <span className="play-action__label">
        {resumeEpisode
          ? t("Continue {0}", formatEpisodeCode(resumeEpisode))
          : continueMovie
            ? t("Continue")
            : t("Play")}
      </span>
    </>
  );
  const episodeCode = episode ? formatEpisodeCode(episode) : null;
  const displayTitle = episodeCode
    ? episodeTitle || t("Episode {0}", episodeCode)
    : item.title;
  const openDetails = () => {
    if (episode) onOpen?.(item, episode);
    else onOpen?.(item);
  };
  const alternateSources = (item.sources ?? []).filter((source) =>
    episodeForPlayback
      ? source.seasonNumber === episodeForPlayback.seasonNumber &&
        source.episodeNumber === episodeForPlayback.episodeNumber
      : source.seasonNumber === null && source.episodeNumber === null,
  );
  const sourceProviderIds = titleSourceProviderIds(item, episode);
  const visibleSources = episode ? alternateSources : (item.sources ?? []);
  const downloadable = hasDownloadableSource(item, visibleSources);
  const availableOffline = visibleSources.some((source) =>
    ["local-files", "downloaded"].includes(source.providerId),
  );
  const displayAvailability =
    checkStatus === "failed"
      ? "unavailable"
      : checkStatus === "ready"
        ? "available"
        : item.availability;
  const availabilityText =
    checkStatus === "failed"
      ? t("Sorry, currently unavailable")
      : item.kind === "series" && episodeCode && checkStatus === "ready"
        ? t("{0} ready", episodeCode)
        : availabilityLabel(t, item);
  const score = ratingPercent(item);
  const ratingCardClass =
    score === null
      ? ""
      : score >= 90
        ? "title-card--rating-excellent"
        : score >= 80
          ? "title-card--rating-good"
          : "";
  const ratingBadgeClass =
    score === null
      ? ""
      : score >= 90
        ? "title-card__rating--excellent"
        : score >= 80
          ? "title-card__rating--good"
          : score < 60
            ? "title-card__rating--low"
            : "";

  const classNames = [
    "title-card",
    ratingCardClass,
    onOpen ? "title-card--openable" : "",
    hero ? "title-card--hero" : "",
    displayAvailability === "unavailable" ? "title-card--unavailable" : "",
    displayAvailability === "unknown" ? "title-card--unknown" : "",
    playbackEnabled && item.kind !== "series" && checkStatus === "failed"
      ? "title-card--playback-unavailable"
      : "",
    item.kind === "series" && !episodeCode ? "title-card--series" : "",
    episodeCode ? "title-card--episode" : "",
    item.kind === "series" &&
    item.seriesCoverage?.complete !== true &&
    seriesSearchActive
      ? "title-card--searching"
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const artwork = item.posterUrl ? (
    <img src={item.posterUrl} alt="" />
  ) : (
    <>
      <span>{item.title.slice(0, 1)}</span>
      <i />
    </>
  );

  return (
    <article
      className={classNames}
      style={{ "--card-accent": item.accentColor } as React.CSSProperties}
      aria-busy={pendingAction ? "true" : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") playCardHoverTick();
      }}
      onClick={(event) => {
        if (
          !onOpen ||
          (event.target as HTMLElement).closest(
            "button, a, input, select, textarea",
          )
        )
          return;
        openDetails();
      }}
    >
      {onOpen ? (
        <button
          className="title-card__art title-card__art--button"
          type="button"
          onClick={openDetails}
          aria-label={t(
            "Details for {0}{1}",
            item.title,
            episodeCode ? ` ${episodeCode}` : "",
          )}
        >
          {artwork}
        </button>
      ) : (
        <div className="title-card__art" aria-hidden="true">
          {artwork}
        </div>
      )}
      <div className="title-card__content">
        <div className="title-card__topline">
          <div className="title-card__topline-copy">
            {hero && (
              <p className="eyebrow title-card__label">{t("Best match")}</p>
            )}
            {episodeCode && (
              <p className="title-card__episode-label">
                {item.title} · {episodeCode}
              </p>
            )}
            <div className="title-card__chips">
              <span>
                {episodeCode
                  ? t("Episode")
                  : item.kind === "series"
                    ? t("Series")
                    : t("Movie")}
                {!episodeCode && item.year ? ` · ${item.year}` : ""}
              </span>
              {!episodeCode && (
                <span
                  className={`title-card__rating ${ratingBadgeClass}`}
                  aria-label={
                    score !== null && score < 60
                      ? t("{0}, low rating", ratingLabel(t, item))
                      : undefined
                  }
                >
                  {ratingLabel(t, item)}
                  {score !== null && score < 60 && (
                    <b
                      className="title-card__rating-warning"
                      aria-hidden="true"
                    >
                      !
                    </b>
                  )}
                </span>
              )}
              {item.matchPercent !== null && (
                <span>
                  {t("Match")} {item.matchPercent}%
                </span>
              )}
              {/* Keep source selection in the detail view; tiles only show the source count. */}
              {alternateSources.length > 1 && (
                <span>
                  {alternateSources.length} {t("sources")}
                </span>
              )}
            </div>
          </div>
          <div className="title-card__indicators">
            {(downloadable || availableOffline) && (
              <span
                className={`title-card__downloadable${availableOffline ? " is-downloaded" : ""}`}
                role="img"
                aria-label={
                  availableOffline ? t("Available offline") : t("Downloadable")
                }
                title={
                  availableOffline
                    ? t("Available offline")
                    : t("Available to save offline")
                }
              >
                <DownloadGlyph />
              </span>
            )}
            <SourceOriginStack providerIds={sourceProviderIds} />
          </div>
        </div>
        <h3>
          {onOpen ? (
            <button
              className="title-card__title-button"
              type="button"
              onClick={openDetails}
              aria-label={t(
                "Details for {0}{1}",
                item.title,
                episodeCode ? ` ${episodeCode}` : "",
              )}
            >
              {displayTitle}
            </button>
          ) : (
            displayTitle
          )}
        </h3>
        {reason && !episodeCode && (
          <p className="title-card__reason">{reason}</p>
        )}
        {(episodeCode ? episodeSynopsis : hero ? item.synopsis : null) && (
          <p className="title-card__synopsis">
            {episodeCode ? episodeSynopsis : item.synopsis}
          </p>
        )}
        <p className="title-card__availability">
          <span
            className={`availability-dot availability-dot--${playbackEnabled && item.kind !== "series" && checkStatus === "failed" ? "playback-failed" : playbackEnabled && checkStatus === "ready" ? "available" : displayAvailability}`}
            aria-hidden="true"
          />
          {availabilityText}
        </p>
        {languageLabel && (
          <p
            className="title-card__languages"
            aria-label={t(
              "Audio languages: {0}{1}",
              languageBadges?.map((badge) => badge.label).join(", ") ??
                languageLabel.text,
              languageLabel.warning
                ? t("; no preferred audio or subtitles")
                : "",
            )}
          >
            {languageBadges?.map((badge) => (
              <span
                className={`title-card__language-badge title-card__language-badge--${badge.priority}${badge.warning ? " title-card__language-badge--warning" : ""}`}
                key={badge.label}
              >
                {badge.label}
              </span>
            ))}
          </p>
        )}
        {playbackEnabled &&
          item.kind !== "series" &&
          checkStatus === "failed" && (
            <p className="title-card__playback-error" role="status">
              <Icon name="warning" size={14} />{" "}
              {playbackCheck?.status === "failed"
                ? t(playbackCheck.message)
                : t("Sorry, this title is currently unavailable.")}
            </p>
          )}
        {!episodeCode &&
          item.kind === "series" &&
          (item.seriesCoverage || seriesSearchActive) && (
            <p className="series-coverage">
              {item.seriesCoverage && (
                <>
                  {item.seriesCoverage.seasonsAvailable}/
                  {item.seriesCoverage.seasonsTotal} {t("seasons ·")}{" "}
                  {item.seriesCoverage.episodesAvailable}/
                  {item.seriesCoverage.episodesTotal} {t("episodes")}
                </>
              )}
              <span className="series-coverage__status">
                <SeriesCoverageGlyph
                  available={item.seriesCoverage?.episodesAvailable ?? 0}
                  total={item.seriesCoverage?.episodesTotal ?? 0}
                />
              </span>
            </p>
          )}
        {item.progressPercent !== null && (!episode || resumeEpisode) && (
          <div
            className="progress-track"
            aria-label={t("{0}% watched", Math.round(item.progressPercent))}
          >
            <span style={{ width: `${item.progressPercent}%` }} />
          </div>
        )}
        <div className="title-card__actions">
          {onPriority && (
            <button
              className={`title-card__priority${priority === "high" ? " is-high" : ""}`}
              type="button"
              aria-label={`${priority === "high" ? t("Remove high priority from") : t("Set high priority for")} ${item.title}`}
              aria-pressed={priority === "high"}
              title={
                priority === "high"
                  ? t("Favorite. Click to remove.")
                  : t("Add to favorite")
              }
              disabled={priorityBusy}
              onClick={() => {
                setPriorityError(false);
                setPriorityBusy(true);
                void onPriority(item)
                  .then(setPriority)
                  .catch(() => {
                    setPriorityError(true);
                  })
                  .finally(() => setPriorityBusy(false));
              }}
            >
              <Icon name="star" size={22} />
            </button>
          )}
          {priorityError && (
            <span role="alert">{t("Could not update priority.")}</span>
          )}
          {!episodeCode && item.kind === "series" && onDownloadSeries && (
            <DownloadButton
              compact
              multiFile
              className="title-card__download-button"
              state={batch?.state ?? "idle"}
              progress={batch?.progress ?? null}
              preparing={batch?.entry?.status === "preparing"}
              pending={batch?.entry?.status === "stopping"}
              deletable={batch?.action === "delete"}
              retry={batch?.action === "retry"}
              stopLabel={t("Stop")}
              label={t("all available episodes of {0}", item.title)}
              onClick={() => onDownloadSeries(item)}
            />
          )}
          {!episodeCode &&
            item.kind === "movie" &&
            downloadManager &&
            movieDownload && (
              <DownloadButton
                compact
                className="title-card__download-button"
                state={movieDownload.state}
                progress={movieDownload.progress}
                pending={Boolean(
                  movieDownload.entry?.currentJobId &&
                  downloadManager.stoppingJobIds.includes(
                    movieDownload.entry.currentJobId,
                  ),
                )}
                deletable={movieDownload.action === "delete"}
                retry={movieDownload.action === "retry"}
                label={item.title}
                stopLabel={t("Stop")}
                onClick={() => downloadManager.activateMovie(item)}
              />
            )}
          {onOpen && (
            <button
              className="button button--secondary button--compact"
              type="button"
              onClick={openDetails}
            >
              {t("Details")}
            </button>
          )}
          {episodeCode && onOpen && (
            <button
              className="button button--secondary button--compact"
              type="button"
              onClick={() => onOpen(item)}
            >
              {t("More episodes")}
            </button>
          )}
          {playbackEnabled && (
            <button
              className={`button button--primary button--compact button--play-action${checkStatus === "ready" ? "" : " button--play-unverified"}${pendingAction === "play" ? " button--checking" : ""}`}
              type="button"
              onFocus={() => {
                if (checkStatus === "ready") playCardHoverTick();
              }}
              onClick={() =>
                episodeForPlayback
                  ? onPlay(item, episodeForPlayback)
                  : onPlay(item)
              }
              disabled={pendingAction !== undefined}
            >
              {pendingAction === "play" ? t("Starting…") : playAction}
            </button>
          )}
          {playable && !playbackEnabled && item.kind !== "series" && (
            <button
              className="button button--secondary button--compact"
              type="button"
              disabled
              title={t("Connect a streaming source to enable playback")}
            >
              {t("Streaming source required")}
            </button>
          )}
          {item.inLibrary ? (
            onRemove ? (
              <button
                className="button button--secondary button--compact"
                type="button"
                onClick={() => onRemove(item)}
                disabled={pendingAction !== undefined}
              >
                <Icon
                  name={pendingAction === "remove" ? "loading" : "trash"}
                  size={15}
                />
                {pendingAction === "remove" ? t("Removing…") : t("Remove")}
              </button>
            ) : (
              <span className="in-library">
                <Icon name="check" size={14} /> {t("In Library")}
              </span>
            )
          ) : (
            <button
              className="button button--secondary button--compact"
              type="button"
              onClick={() => onAdd(item)}
              disabled={pendingAction !== undefined}
            >
              <Icon
                name={pendingAction === "add" ? "loading" : "plus"}
                size={15}
              />
              {pendingAction === "add" ? t("Adding…") : t("Add to Library")}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
