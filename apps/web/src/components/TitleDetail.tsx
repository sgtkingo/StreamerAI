import { useTranslation } from "../i18n";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
} from "react";
import type {
  CatalogTitle,
  EpisodeSelection,
  TitleSource,
  TitleDetail as Detail,
  PreferredSourceSelection,
} from "@streamer-ai/contracts";
import type { OfflineDownload, StreamerApi } from "../api/client";
import { safeErrorMessage } from "../api/client";
import { lockBodyScroll } from "../body-scroll-lock";
import { sourceLabel } from "../source-label";
import { SourceIcon, sourceName } from "./SourceIcon";
import {
  isLocalSource,
  sourceMenuChoices,
  sourceDisplayFormat,
} from "./source-menu";
import { useToasts } from "./ToastProvider";
import { Icon } from "./Icon";
import { playCardHoverTick } from "./TitleCard";
import { formatEpisodeCode, sameEpisode } from "./episode-sequence";
import { ComposingDots } from "./ComposingLabel";
import { DownloadButton } from "./DownloadButton";
import { useDownloadManager } from "./DownloadManager";
import { isDownloadableSource } from "./download-capability";
import { useSourceFeedback } from "./SourceFeedback";
import { TitleLanguageSettings } from "./TitleLanguageSettings";

interface Props {
  api: StreamerApi;
  profileId: string;
  title: CatalogTitle;
  initialEpisode?: EpisodeSelection;
  seriesDownloadRequestId?: number;
  playbackEnabled: boolean;
  suspended?: boolean;
  progressSave?: Promise<void>;
  onClose: () => void;
  onOpenRelated: (title: CatalogTitle) => void;
  onPlay: (
    title: CatalogTitle,
    episode?: EpisodeSelection,
    episodeTitle?: string,
    sourceId?: string,
  ) => Promise<string | void>;
  onAdded: () => void;
  onPriorityChanged?: () => void;
}

const seriesDownloadLocks = new Map<string, Promise<void>>();

const sourceSelectionKey = (episode?: EpisodeSelection) =>
  episode ? `${episode.seasonNumber}:${episode.episodeNumber}` : "movie";

function AiSourceButton({
  busy,
  disabled,
  onClick,
}: {
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const t = useTranslation();
  const gradient = useId();
  return (
    <button
      type="button"
      className="title-detail__ai-source"
      aria-label={t("Let AI choose a source")}
      title={t("Let AI choose a source")}
      aria-busy={busy}
      disabled={disabled || busy}
      onClick={onClick}
    >
      <svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
            <stop stopColor="#59caff" />
            <stop offset="1" stopColor="#ff69cb" />
          </linearGradient>
        </defs>
        <path fill={`url(#${gradient})`} d="M13.5 1 3 14h7l-1 9L21 9h-8z" />
      </svg>
      {busy && <span className="sr-only">{t("Choosing a source…")}</span>}
    </button>
  );
}

type SeriesDownloadProgress = {
  requestId: number;
  status:
    | "preparing"
    | "choosing-folder"
    | "downloading"
    | "complete"
    | "partial"
    | "failed"
    | "cancelled";
  total: number;
  completed: number;
  currentEpisode?: EpisodeSelection;
  failed: number;
  message?: string;
};

function PlayActionContent({ label }: { label: string }) {
  return (
    <>
      <span className="play-action__icon" aria-hidden="true">
        <Icon name="play" size={15} />
      </span>
      <span className="play-action__label">{label}</span>
    </>
  );
}

function SourceOptionContent({
  source,
  origin,
  label,
  aiReason,
}: {
  source: TitleSource;
  origin?: TitleSource;
  label: string;
  aiReason?: string;
}) {
  const t = useTranslation();
  const provider = sourceName(source.providerId, t);
  const votes = origin?.qualityVotes ?? source.qualityVotes;
  const voteProvider = origin?.qualityVotes
    ? sourceName(origin.providerId, t)
    : provider;
  return (
    <>
      <span className="title-detail__source-option-main">
        <SourceIcon providerId={source.providerId} />
        <span>
          <span>
            {label}
            {aiReason && (
              <span
                className="title-detail__ai-info"
                tabIndex={0}
                aria-label={t("AI pick explanation: {0}", aiReason)}
              >
                {" "}
                <Icon name="info" size={15} />
                <span role="tooltip">{aiReason}</span>
              </span>
            )}
          </span>
          <small>
            {provider}
            {origin && <> · {sourceName(origin.providerId, t)}</>}
            {votes && (
              <>
                {" · "}
                <span
                  className="title-detail__source-option-votes"
                  role="img"
                  aria-label={t(
                    "{0} votes: likes {1}, dislikes {2}",
                    voteProvider,
                    votes.positive,
                    votes.negative,
                  )}
                  title={t("Votes on {0}", voteProvider)}
                >
                  <span className="title-detail__provider-votes-up">
                    ↑ {votes.positive}
                  </span>{" "}
                  <span className="title-detail__provider-votes-down">
                    ↓ {votes.negative}
                  </span>
                </span>
              </>
            )}
          </small>
          <small className="title-detail__source-option-filename">
            {source.releaseName}
          </small>
        </span>
      </span>
      <small className="title-detail__source-option-quality">
        {sourceLabel(sourceDisplayFormat(source, origin))}
      </small>
    </>
  );
}

export function TitleDetail({
  api,
  profileId,
  title,
  initialEpisode,
  seriesDownloadRequestId = 0,
  playbackEnabled,
  suspended = false,
  progressSave,
  onClose,
  onOpenRelated,
  onPlay,
  onAdded,
  onPriorityChanged,
}: Props) {
  const t = useTranslation();
  const sourceFeedback = useSourceFeedback(api, profileId, title.id);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const { showToast } = useToasts();
  const downloadManager = useDownloadManager();
  const [selectedSeason, setSelectedSeason] = useState<number | null>(
    initialEpisode?.seasonNumber ?? null,
  );
  const [selectedEpisode, setSelectedEpisode] =
    useState<EpisodeSelection | null>(initialEpisode ?? null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [titlePriority, setTitlePriority] = useState(title.priority ?? "low");
  const [priorityBusy, setPriorityBusy] = useState(false);
  const [downloadRoots, setDownloadRoots] = useState<
    { id: string; path: string }[]
  >([]);
  const [downloadRootsLoaded, setDownloadRootsLoaded] = useState(false);
  const [offlineJobs, setOfflineJobs] = useState<OfflineDownload[]>([]);
  const [offlineJobsLoaded, setOfflineJobsLoaded] = useState(false);
  const [seriesDownloadProgress, setSeriesDownloadProgress] =
    useState<SeriesDownloadProgress | null>(null);
  const [localSeriesDownloadRequestId, setLocalSeriesDownloadRequestId] =
    useState(0);
  const localSeriesDownloadRequestCounter = useRef(0);
  const [preferredSourceId, setPreferredSourceId] = useState<string | null>(
    null,
  );
  const [sourceSelections, setSourceSelections] = useState<
    Record<string, PreferredSourceSelection>
  >({});
  const [aiPicking, setAiPicking] = useState<string | null>(null);
  const manualSelectionVersions = useRef<Record<string, number>>({});
  const sourceScope = `${profileId}:${title.id}`;
  const sourceScopeRef = useRef(sourceScope);
  sourceScopeRef.current = sourceScope;
  useEffect(() => {
    setSourceSelections({});
    setAiPicking(null);
    manualSelectionVersions.current = {};
  }, [sourceScope]);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const onAddedRef = useRef(onAdded);
  onAddedRef.current = onAdded;
  const [confirmDelete, setConfirmDelete] = useState<{
    downloadId: string;
    label: string;
  } | null>(null);
  const [chooseRoot, setChooseRoot] = useState<
    | {
        sourceId: string;
        rootId: string;
        label: string;
        batchRequestId?: never;
      }
    | {
        sourceId?: never;
        rootId: string;
        label: string;
        batchRequestId: number;
      }
    | null
  >(null);
  const downloadDialogOpenRef = useRef(false);
  downloadDialogOpenRef.current = confirmDelete !== null || chooseRoot !== null;
  const refreshedOfflineJobs = useRef(new Set<string>());
  const reportedOfflineFailures = useRef(new Set<string>());
  const startedOfflineJobs = useRef(new Set<string>());
  const handledSeriesDownloadRequests = useRef(new Set<number>());
  const [openSourceFor, setOpenSourceFor] = useState<string | null>(null);
  const [forceSearch, setForceSearch] = useState<
    { status: "searching" } | { status: "done"; message?: string } | null
  >(null);
  const [episodeSearches, setEpisodeSearches] = useState<
    Record<
      string,
      | { status: "searching" }
      | { status: "done"; sources: TitleSource[] }
      | { status: "error"; message: string }
    >
  >({});
  const openSourceForRef = useRef(openSourceFor);
  openSourceForRef.current = openSourceFor;
  const selectedEpisodeRef = useRef(selectedEpisode);
  selectedEpisodeRef.current = selectedEpisode;
  const initialSeasonNumber = initialEpisode?.seasonNumber;
  const initialEpisodeNumber = initialEpisode?.episodeNumber;
  const activeSeriesDownloadRequestId = Math.max(
    seriesDownloadRequestId,
    localSeriesDownloadRequestId,
  );
  const requestWholeSeriesDownload = () => {
    if (downloadManager) {
      downloadManager.activateBatch(detail?.title ?? title);
      return;
    }
    const requestId =
      Math.max(
        seriesDownloadRequestId,
        localSeriesDownloadRequestId,
        localSeriesDownloadRequestCounter.current,
      ) + 1;
    localSeriesDownloadRequestCounter.current = requestId;
    setLocalSeriesDownloadRequestId(requestId);
  };
  useEffect(() => {
    if (downloadManager) setOfflineJobs(downloadManager.jobs);
  }, [downloadManager]);

  useEffect(() => {
    if (error) showToast(error, "error");
  }, [error, showToast]);
  useEffect(() => {
    let active = true;
    void api
      .getDownloadDestinations()
      .then((config) => {
        if (!active) return;
        setDownloadRoots(config.roots);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setDownloadRootsLoaded(true);
      });
    void api
      .getOfflineDownloads(profileId)
      .then((response) => {
        if (active) {
          setOfflineJobs(response.items);
          setOfflineJobsLoaded(true);
        }
      })
      .catch(() => {
        if (active) setOfflineJobsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [api, profileId]);
  useEffect(() => {
    let active = true;
    const selectionKey = sourceSelectionKey(selectedEpisode ?? undefined);
    const selectionVersion = manualSelectionVersions.current[selectionKey] ?? 0;
    setPreferredSourceId(null);
    void api
      .getPreferredSource?.(profileId, title.id, selectedEpisode ?? undefined)
      .then((value) => {
        if (
          active &&
          selectionVersion ===
            (manualSelectionVersions.current[selectionKey] ?? 0)
        ) {
          setPreferredSourceId(value.sourceId);
          setSourceSelections((current) => ({
            ...current,
            [sourceSelectionKey(selectedEpisode ?? undefined)]: value,
          }));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, profileId, title.id, selectedEpisode]);
  useEffect(() => {
    if (!openSourceFor || openSourceFor === "movie" || !api.getPreferredSource)
      return;
    const [seasonNumber, episodeNumber] = openSourceFor.split(":").map(Number);
    if (!Number.isInteger(seasonNumber) || !Number.isInteger(episodeNumber))
      return;
    let active = true;
    const version = manualSelectionVersions.current[openSourceFor] ?? 0;
    void api
      .getPreferredSource(profileId, title.id, {
        seasonNumber: seasonNumber!,
        episodeNumber: episodeNumber!,
      })
      .then((value) => {
        if (
          active &&
          version === (manualSelectionVersions.current[openSourceFor] ?? 0)
        )
          setSourceSelections((current) => ({
            ...current,
            [openSourceFor]: value,
          }));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, profileId, title.id, openSourceFor]);
  useEffect(() => {
    if (!offlineJobs.some((job) => job.state === "downloading")) return;
    const timer = window.setTimeout(() => {
      void api
        .getOfflineDownloads(profileId)
        .then((response) => setOfflineJobs(response.items))
        .catch(() => undefined);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [api, offlineJobs, profileId]);
  useEffect(() => {
    const newlyIndexed = offlineJobs.filter(
      (job) =>
        job.titleId === title.id &&
        job.state === "complete" &&
        !refreshedOfflineJobs.current.has(job.id),
    );
    if (newlyIndexed.length === 0) return;
    for (const job of newlyIndexed) refreshedOfflineJobs.current.add(job.id);
    void api
      .getTitleDetail(profileId, title.id)
      .then((updated) => {
        setDetail(updated);
        onAdded();
        void api
          .getPreferredSource?.(
            profileId,
            title.id,
            selectedEpisode ?? undefined,
          )
          .then((value) => setPreferredSourceId(value.sourceId))
          .catch(() => undefined);
      })
      .catch(() => undefined);
  }, [api, offlineJobs, onAdded, profileId, title.id, selectedEpisode]);
  useEffect(() => {
    for (const job of offlineJobs) {
      if (
        job.state !== "failed" ||
        !startedOfflineJobs.current.has(job.id) ||
        reportedOfflineFailures.current.has(job.id)
      )
        continue;
      reportedOfflineFailures.current.add(job.id);
      showToast(job.error ?? t("Offline download failed."), "error");
    }
  }, [t, offlineJobs, showToast]);
  const [playbackOutcomes, setPlaybackOutcomes] = useState<
    Record<string, "ready" | "failed">
  >({});
  const closeRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const navigationFocusRef = useRef<"back" | "episode" | "seasons" | null>(
    null,
  );
  const navigationEpisodeRef = useRef<string | null>(null);
  const scrollTopRef = useRef(0);
  const lastPlayedEpisodeRef = useRef<string | null>(null);
  const wasSuspendedRef = useRef(false);

  useEffect(() => {
    let active = true;
    setDetail(null);
    setError("");
    setPlaybackOutcomes({});
    setSelectedSeason(initialSeasonNumber ?? null);
    setSelectedEpisode(
      initialSeasonNumber !== undefined && initialEpisodeNumber !== undefined
        ? {
            seasonNumber: initialSeasonNumber,
            episodeNumber: initialEpisodeNumber,
          }
        : null,
    );
    setOpenSourceFor(null);
    setForceSearch(null);
    setEpisodeSearches({});
    const load = async () => {
      try {
        const result =
          title.kind === "series"
            ? await api.getTitleDetail(profileId, title.id, false, true)
            : await api.getTitleDetail(profileId, title.id);
        if (active) setDetail(result);
      } catch (loadError) {
        if (active) setError(safeErrorMessage(loadError));
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [
    api,
    profileId,
    title.id,
    title.kind,
    initialSeasonNumber,
    initialEpisodeNumber,
  ]);

  useEffect(() => {
    const status = detail?.series?.status;
    if (status !== "searching") return;
    let active = true;
    const timer = window.setInterval(() => {
      void api
        .getTitleDetail(profileId, title.id)
        .then((result) => {
          if (active) setDetail(result);
        })
        .catch(() => {
          if (active) setError(t("Episode search is temporarily unavailable."));
        });
    }, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [t, api, detail?.series?.status, profileId, title.id]);

  useEffect(() => {
    if (detail?.series) onAddedRef.current();
  }, [detail?.series]);

  useEffect(() => {
    if (forceSearch?.status) onAddedRef.current();
  }, [forceSearch?.status]);

  useEffect(() => {
    if (suspended) {
      wasSuspendedRef.current = true;
      return;
    }
    if (!wasSuspendedRef.current) return;
    wasSuspendedRef.current = false;
    let active = true;
    // The dialog can reappear while the player is still saving its final position.
    void Promise.resolve(progressSave)
      .then(() =>
        active ? api.getTitleDetail(profileId, title.id) : undefined,
      )
      .then((result) => {
        if (active && result) setDetail(result);
      })
      .catch(() => {
        if (active) setError(t("Details could not be refreshed."));
      });
    return () => {
      active = false;
    };
  }, [t, api, profileId, progressSave, suspended, title.id]);

  useEffect(() => {
    if (suspended) return;
    const previous = document.activeElement as HTMLElement | null;
    const releaseScrollLock = lockBodyScroll();
    const episodeButton = lastPlayedEpisodeRef.current
      ? dialogRef.current?.querySelector<HTMLButtonElement>(
          `button[data-episode="${lastPlayedEpisodeRef.current}"]`,
        )
      : null;
    (episodeButton ?? closeRef.current)?.focus({ preventScroll: true });
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (downloadDialogOpenRef.current) {
          setConfirmDelete(null);
          if (chooseRoot?.batchRequestId !== undefined) {
            setSeriesDownloadProgress((progress) =>
              progress?.requestId === chooseRoot.batchRequestId
                ? { ...progress, status: "cancelled" }
                : progress,
            );
          }
          setChooseRoot(null);
        } else if (openSourceForRef.current !== null) setOpenSourceFor(null);
        else if (selectedEpisodeRef.current !== null) {
          const episode = selectedEpisodeRef.current;
          navigationFocusRef.current = "episode";
          navigationEpisodeRef.current = `${episode.seasonNumber}:${episode.episodeNumber}`;
          setSelectedSeason(episode.seasonNumber);
          setSelectedEpisode(null);
        } else onClose();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const buttons = [
        ...dialogRef.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), select:not([disabled])",
        ),
      ];
      if (!buttons.length) return;
      if (event.shiftKey && document.activeElement === buttons[0]) {
        event.preventDefault();
        buttons[buttons.length - 1]?.focus();
      } else if (
        !event.shiftKey &&
        document.activeElement === buttons[buttons.length - 1]
      ) {
        event.preventDefault();
        buttons[0]?.focus();
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("keydown", keydown);
      releaseScrollLock();
      previous?.focus();
    };
  }, [chooseRoot, onClose, suspended]);

  useLayoutEffect(() => {
    if (!suspended && dialogRef.current) {
      dialogRef.current.scrollTop = scrollTopRef.current;
    }
  }, [suspended]);

  useLayoutEffect(() => {
    if (suspended || !dialogRef.current) return;
    const target = navigationFocusRef.current;
    const button =
      target === "back"
        ? backRef.current
        : target === "episode" && navigationEpisodeRef.current
          ? dialogRef.current.querySelector<HTMLButtonElement>(
              `button[data-episode-details="${navigationEpisodeRef.current}"]`,
            )
          : target === "seasons"
            ? dialogRef.current.querySelector<HTMLButtonElement>(
                ".title-detail__seasons button.is-active",
              )
            : null;
    if (button) {
      button.focus({ preventScroll: true });
      navigationFocusRef.current = null;
    }
  }, [selectedEpisode, selectedSeason, detail?.series, suspended]);

  const current = detail?.title ?? title;
  useEffect(() => {
    setTitlePriority(current.priority ?? "low");
  }, [current.id, current.priority]);
  const seasons = [...(detail?.series?.seasons ?? [])].sort(
    (a, b) =>
      (a.seasonNumber === 0 ? 1 : 0) - (b.seasonNumber === 0 ? 1 : 0) ||
      a.seasonNumber - b.seasonNumber,
  );
  const shownSeason =
    seasons.find(
      (season) =>
        season.seasonNumber ===
        (selectedSeason ?? current.resumeEpisode?.seasonNumber),
    ) ?? seasons[0];
  const bulkView = downloadManager?.batchFor(current);
  const bulkProgress = downloadManager
    ? bulkView?.entry && {
        ...bulkView.entry,
        completed: bulkView.entry.processed,
        message: bulkView.entry.error,
      }
    : seriesDownloadProgress;
  const seasonView = shownSeason
    ? downloadManager?.batchFor(current, shownSeason.seasonNumber)
    : undefined;
  const episodeCode = selectedEpisode
    ? formatEpisodeCode(selectedEpisode)
    : null;
  const episodeDetail = selectedEpisode
    ? seasons
        .find((season) => season.seasonNumber === selectedEpisode.seasonNumber)
        ?.episodes.find(
          (episode) => episode.episodeNumber === selectedEpisode.episodeNumber,
        )
    : null;
  const orderSources = (sources: TitleSource[], episode?: EpisodeSelection) => {
    const selected = sourceSelections[sourceSelectionKey(episode)]?.sourceId;
    return selected
      ? [...sources].sort(
          (a, b) => Number(b.id === selected) - Number(a.id === selected),
        )
      : sources;
  };
  const sourcesFor = (episode?: EpisodeSelection) =>
    orderSources(
      [
        ...new Map(
          [
            ...(current.sources ?? []),
            ...(
              downloadManager?.details[current.id]?.title.sources ?? []
            ).filter(
              (source) =>
                !["local-files", "downloaded"].includes(source.providerId),
            ),
          ].map((source) => [source.id, source]),
        ).values(),
      ].filter((source) =>
        episode
          ? source.seasonNumber === episode.seasonNumber &&
            source.episodeNumber === episode.episodeNumber
          : source.seasonNumber === null && source.episodeNumber === null,
      ),
      episode,
    );
  const sourceChoicesFor = (
    episode: EpisodeSelection,
    searched: TitleSource[],
  ) => {
    const sources = new Map(
      sourcesFor(episode).map((source) => [source.id, source]),
    );
    for (const source of searched) {
      const previous = sources.get(source.id);
      sources.set(
        source.id,
        previous
          ? {
              ...previous,
              qualityVotes: source.qualityVotes ?? previous.qualityVotes,
            }
          : source,
      );
    }
    return orderSources([...sources.values()], episode);
  };
  const pickWithAi = async (
    sources: TitleSource[],
    episode?: EpisodeSelection,
  ) => {
    if (!api.pickSourceWithAi || aiPicking) return;
    const key = sourceSelectionKey(episode);
    const scope = sourceScope;
    const version = (manualSelectionVersions.current[key] ?? 0) + 1;
    manualSelectionVersions.current[key] = version;
    setAiPicking(key);
    try {
      const result = await api.pickSourceWithAi(
        profileId,
        current.id,
        sources,
        episode,
      );
      if (
        sourceScopeRef.current !== scope ||
        manualSelectionVersions.current[key] !== version
      )
        return;
      if (
        result.applied &&
        result.sourceId &&
        sources.some((source) => source.id === result.sourceId)
      ) {
        setSourceSelections((selections) => ({
          ...selections,
          [key]: {
            sourceId: result.sourceId,
            aiPick: { sourceId: result.sourceId!, reason: result.reason },
          },
        }));
        setPreferredSourceId(result.sourceId);
      } else if (result.sourceId === null) showToast(result.reason, "info");
    } catch (reason) {
      if (
        sourceScopeRef.current === scope &&
        manualSelectionVersions.current[key] === version
      )
        showToast(safeErrorMessage(reason), "error");
    } finally {
      if (sourceScopeRef.current === scope) setAiPicking(null);
    }
  };
  const aiSourceButton = (
    sources: TitleSource[],
    episode?: EpisodeSelection,
  ) => (
    <AiSourceButton
      busy={aiPicking === sourceSelectionKey(episode)}
      disabled={
        !api.pickSourceWithAi || Boolean(aiPicking) || sources.length === 0
      }
      onClick={() => void pickWithAi(sources, episode)}
    />
  );
  const downloadableSourcesFor = (episode?: EpisodeSelection) =>
    sourcesFor(episode).filter(isDownloadableSource);
  const downloadJobsFor = (
    episode?: EpisodeSelection,
    explicitSource?: TitleSource,
  ) => {
    const sources = explicitSource ? [explicitSource] : sourcesFor(episode);
    const sourceIds = new Set(sources.map((source) => source.id));
    const localJobs = new Set(
      detail?.downloadLinks
        ?.filter((link) => sourceIds.has(link.localSourceId))
        .map((link) => link.downloadId),
    );
    return offlineJobs.filter(
      (job) =>
        job.titleId === current.id &&
        (sourceIds.has(job.sourceId) || localJobs.has(job.id)),
    );
  };
  const downloadStateFor = (
    episode?: EpisodeSelection,
    source?: TitleSource,
  ) => {
    const jobs = downloadJobsFor(episode, source);
    const active = jobs.find((job) => job.state === "downloading");
    const saved = jobs.findLast((job) => job.state === "complete");
    const availableOffline = !source && sourcesFor(episode).some(isLocalSource);
    return {
      active,
      saved,
      state: active
        ? ("downloading" as const)
        : saved || availableOffline
          ? ("complete" as const)
          : ("idle" as const),
      progress:
        active?.totalBytes && active.totalBytes > 0
          ? Math.round((active.bytes / active.totalBytes) * 100)
          : null,
    };
  };
  const launchDownload = async (sourceId: string, rootId: string) => {
    setDownloadBusy(true);
    try {
      const job = await api.startOfflineDownload(
        profileId,
        current.id,
        sourceId,
        rootId,
      );
      startedOfflineJobs.current.add(job.id);
      setOfflineJobs((jobs) => [...jobs, job]);
      void downloadManager?.refresh();
    } catch (reason) {
      showToast(safeErrorMessage(reason), "error");
    } finally {
      setDownloadBusy(false);
    }
  };
  const runSeriesDownloadBatch = useCallback(
    async (requestId: number, rootId: string) => {
      if (!detail?.series || current.kind !== "series") return;
      const episodes = detail.series.seasons
        .filter((season) => season.seasonNumber > 0)
        .flatMap((season) => season.episodes)
        .filter((episode) => episode.availability === "available")
        .sort(
          (a, b) =>
            a.seasonNumber - b.seasonNumber ||
            a.episodeNumber - b.episodeNumber,
        );
      if (episodes.length === 0) {
        const message = t("There are no available episodes to download.");
        setSeriesDownloadProgress({
          requestId,
          status: "failed",
          total: 0,
          completed: 0,
          failed: 0,
          message,
        });
        showToast(message, "error");
        return;
      }
      if (downloadRoots.length === 0) {
        const message = t(
          "Choose a destination in Administration → Storage & Downloads first.",
        );
        setSeriesDownloadProgress({
          requestId,
          status: "failed",
          total: episodes.length,
          completed: 0,
          failed: 0,
          message,
        });
        showToast(message, "error");
        return;
      }

      const lockKey = `${profileId}:${current.id}`;
      const previousBatch = seriesDownloadLocks.get(lockKey);
      let releaseBatch: () => void = () => {};
      const batchLock = new Promise<void>((resolve) => {
        releaseBatch = () => resolve();
      });
      seriesDownloadLocks.set(lockKey, batchLock);
      if (previousBatch) {
        setSeriesDownloadProgress({
          requestId,
          status: "preparing",
          total: episodes.length,
          completed: 0,
          failed: 0,
        });
      }
      if (previousBatch) await previousBatch;

      setSeriesDownloadProgress({
        requestId,
        status: "downloading",
        total: episodes.length,
        completed: 0,
        failed: 0,
      });
      setDownloadBusy(true);
      let workingDetail = detail;
      let knownJobs = [...offlineJobs];
      let completed = 0;
      let failed = 0;
      const refreshProgress = (episode?: EpisodeSelection) =>
        setSeriesDownloadProgress({
          requestId,
          status: "downloading",
          total: episodes.length,
          completed,
          currentEpisode: episode,
          failed,
        });

      try {
        if (previousBatch) {
          const refreshed = await api.getOfflineDownloads(profileId);
          knownJobs = refreshed.items;
          setOfflineJobs(refreshed.items);
        }
        for (const episode of episodes) {
          refreshProgress(episode);
          const selection = {
            seasonNumber: episode.seasonNumber,
            episodeNumber: episode.episodeNumber,
          };
          const localCopy = (workingDetail.title.sources ?? []).some(
            (source) =>
              ["local-files", "downloaded"].includes(source.providerId) &&
              source.seasonNumber === selection.seasonNumber &&
              source.episodeNumber === selection.episodeNumber,
          );
          if (localCopy) {
            completed += 1;
            refreshProgress();
            continue;
          }

          let sources = (workingDetail.title.sources ?? []).filter(
            (source) =>
              isDownloadableSource(source) &&
              source.seasonNumber === selection.seasonNumber &&
              source.episodeNumber === selection.episodeNumber,
          );
          if (sources.length === 0) {
            try {
              const search = await api.forceEpisodeSearch(
                profileId,
                current.id,
                selection,
              );
              workingDetail = search.detail;
              setDetail(search.detail);
              sources = search.sources.filter(isDownloadableSource);
            } catch {
              failed += 1;
              completed += 1;
              refreshProgress();
              continue;
            }
          }
          if (sources.length === 0) {
            failed += 1;
            completed += 1;
            refreshProgress();
            continue;
          }

          const episodeJobs = (sourceId: string) =>
            knownJobs.filter(
              (job) => job.titleId === current.id && job.sourceId === sourceId,
            );
          const source =
            sources.find((candidate) =>
              episodeJobs(candidate.id).some((job) => job.state === "complete"),
            ) ??
            sources.find((candidate) =>
              episodeJobs(candidate.id).some(
                (job) => job.state === "downloading",
              ),
            ) ??
            sources[0]!;
          let job = episodeJobs(source.id).find(
            (candidate) => candidate.state === "complete",
          );
          if (job) {
            completed += 1;
            onAddedRef.current();
            refreshProgress();
            continue;
          }
          job = episodeJobs(source.id).find(
            (candidate) => candidate.state === "downloading",
          );
          if (!job) {
            try {
              job = await api.startOfflineDownload(
                profileId,
                current.id,
                source.id,
                rootId,
              );
              startedOfflineJobs.current.add(job.id);
              knownJobs = [...knownJobs, job];
              setOfflineJobs(knownJobs);
            } catch {
              failed += 1;
              completed += 1;
              refreshProgress();
              continue;
            }
          }

          while (job.state === "downloading") {
            await new Promise((resolve) => window.setTimeout(resolve, 1200));
            try {
              const response = await api.getOfflineDownloads(profileId);
              knownJobs = response.items;
              setOfflineJobs(response.items);
              job = response.items.find(
                (candidate) => candidate.id === job!.id,
              ) ?? {
                ...job,
                state: "failed",
                error: t("Download job disappeared before it finished."),
              };
            } catch {
              job = {
                ...job,
                state: "failed",
                error: t("Download progress could not be checked."),
              };
            }
          }
          if (job.state === "complete") {
            completed += 1;
            onAddedRef.current();
          } else {
            failed += 1;
            completed += 1;
          }
          refreshProgress();
        }
        const status =
          failed === 0 ? "complete" : completed > failed ? "partial" : "failed";
        const message =
          failed === 0
            ? t(
                "All {0} available episodes are saved offline.",
                episodes.length,
              )
            : t(
                "{0} of {1} episodes were saved; {2} could not be downloaded.",
                completed - failed,
                episodes.length,
                failed,
              );
        setSeriesDownloadProgress({
          requestId,
          status,
          total: episodes.length,
          completed: episodes.length,
          failed,
          message,
        });
        showToast(message, failed === 0 ? "success" : "error");
      } catch (reason) {
        const message = safeErrorMessage(reason);
        setSeriesDownloadProgress({
          requestId,
          status: completed > failed ? "partial" : "failed",
          total: episodes.length,
          completed,
          failed: Math.max(failed, episodes.length - completed),
          message,
        });
        showToast(message, "error");
      } finally {
        setDownloadBusy(false);
        releaseBatch();
        if (seriesDownloadLocks.get(lockKey) === batchLock)
          seriesDownloadLocks.delete(lockKey);
      }
    },
    [
      t,
      api,
      current.id,
      current.kind,
      detail,
      downloadRoots.length,
      offlineJobs,
      profileId,
      showToast,
    ],
  );
  useEffect(() => {
    if (
      downloadManager ||
      activeSeriesDownloadRequestId <= 0 ||
      handledSeriesDownloadRequests.current.has(
        activeSeriesDownloadRequestId,
      ) ||
      !detail ||
      !downloadRootsLoaded ||
      !offlineJobsLoaded
    )
      return;
    const series = detail.series;
    const episodes =
      series?.seasons
        .filter((season) => season.seasonNumber > 0)
        .flatMap((season) => season.episodes) ?? [];
    if (
      series?.status === "searching" ||
      episodes.some((episode) => episode.availability === "searching")
    ) {
      setSeriesDownloadProgress({
        requestId: activeSeriesDownloadRequestId,
        status: "preparing",
        total: episodes.filter(
          (episode) => episode.availability === "available",
        ).length,
        completed: 0,
        failed: 0,
      });
      return;
    }
    handledSeriesDownloadRequests.current.add(activeSeriesDownloadRequestId);
    const availableCount = episodes.filter(
      (episode) => episode.availability === "available",
    ).length;
    if (availableCount === 0) {
      const message = t("There are no available episodes to download.");
      setSeriesDownloadProgress({
        requestId: activeSeriesDownloadRequestId,
        status: "failed",
        total: 0,
        completed: 0,
        failed: 0,
        message,
      });
      showToast(message, "error");
      return;
    }
    if (downloadRoots.length === 0) {
      const message = t(
        "Choose a destination in Administration → Storage & Downloads first.",
      );
      setSeriesDownloadProgress({
        requestId: activeSeriesDownloadRequestId,
        status: "failed",
        total: availableCount,
        completed: 0,
        failed: 0,
        message,
      });
      showToast(message, "error");
      return;
    }
    if (downloadRoots.length > 1) {
      setSeriesDownloadProgress({
        requestId: activeSeriesDownloadRequestId,
        status: "choosing-folder",
        total: availableCount,
        completed: 0,
        failed: 0,
      });
      setChooseRoot({
        batchRequestId: activeSeriesDownloadRequestId,
        rootId: downloadRoots[0]!.id,
        label: t("all available episodes of {0}", current.title),
      });
      return;
    }
    void runSeriesDownloadBatch(
      activeSeriesDownloadRequestId,
      downloadRoots[0]!.id,
    );
  }, [
    t,
    current.title,
    detail,
    downloadRoots,
    downloadRootsLoaded,
    offlineJobsLoaded,
    downloadManager,
    runSeriesDownloadBatch,
    activeSeriesDownloadRequestId,
    showToast,
  ]);
  const download = async (
    episode?: EpisodeSelection,
    explicitSource?: TitleSource,
  ) => {
    if (downloadBusy) return;
    const state = downloadStateFor(episode, explicitSource);
    if (state.active) {
      try {
        if (downloadManager) await downloadManager.stopSource(state.active.id);
        else await api.cancelOfflineDownload(profileId, state.active.id);
        void downloadManager?.refresh();
      } catch (reason) {
        showToast(safeErrorMessage(reason), "error");
      }
      return;
    }
    if (state.saved) {
      setConfirmDelete({
        downloadId: state.saved.id,
        label: episode
          ? `${current.title} S${String(episode.seasonNumber).padStart(2, "0")}E${String(episode.episodeNumber).padStart(2, "0")}`
          : current.title,
      });
      return;
    }
    if (downloadRoots.length === 0) {
      showToast(
        t(
          "Choose a destination in Administration → Storage & Downloads first.",
        ),
        "error",
      );
      return;
    }
    let source: TitleSource | undefined =
      explicitSource ?? downloadableSourcesFor(episode)[0];
    if (!source) {
      setDownloadBusy(true);
      try {
        if (episode) {
          const result = await api.forceEpisodeSearch(
            profileId,
            current.id,
            episode,
          );
          setDetail(result.detail);
          source = result.sources.find(isDownloadableSource);
        } else {
          const result = await api.forceTitleSearch(profileId, current.id);
          setDetail(result.detail);
          source = result.detail.title.sources?.find(isDownloadableSource);
        }
      } catch (reason) {
        showToast(safeErrorMessage(reason), "error");
        return;
      } finally {
        setDownloadBusy(false);
      }
    }
    if (!source) {
      showToast(
        t("No downloadable source is available for this title."),
        "error",
      );
      return;
    }
    const rootId = downloadRoots[0]!.id;
    if (downloadRoots.length > 1) {
      setChooseRoot({
        sourceId: source.id,
        rootId,
        label: episode
          ? `${current.title} S${String(episode.seasonNumber).padStart(2, "0")}E${String(episode.episodeNumber).padStart(2, "0")}`
          : current.title,
      });
      return;
    }
    await launchDownload(source.id, rootId);
  };
  const deleteOfflineCopy = async (downloadId: string) => {
    setDownloadBusy(true);
    try {
      const remove = api.deleteOfflineDownload ?? api.cancelOfflineDownload;
      await remove(profileId, downloadId);
      const deleted = detail?.downloadLinks?.find(
        (link) => link.downloadId === downloadId,
      );
      if (deleted) {
        const keep = (source: TitleSource) =>
          source.id !== deleted.localSourceId;
        setDetail(
          (previous) =>
            previous && {
              ...previous,
              title: {
                ...previous.title,
                sources: previous.title.sources?.filter(keep),
              },
              downloadLinks: previous.downloadLinks?.filter(
                (link) => link.downloadId !== downloadId,
              ),
            },
        );
        setEpisodeSearches((previous) =>
          Object.fromEntries(
            Object.entries(previous).map(([key, result]) => [
              key,
              result.status === "done"
                ? { ...result, sources: result.sources.filter(keep) }
                : result,
            ]),
          ),
        );
      }
      setOfflineJobs((jobs) => jobs.filter((job) => job.id !== downloadId));
      if (downloadManager) setOfflineJobs(await downloadManager.refresh());
      onAdded();
      try {
        const updated = await api.getTitleDetail(profileId, title.id);
        setDetail(updated);
        const preferred = await api.getPreferredSource?.(
          profileId,
          title.id,
          selectedEpisode ?? undefined,
        );
        if (preferred) setPreferredSourceId(preferred.sourceId);
      } catch {
        // The file is already removed; the next detail refresh will update the view.
      }
    } catch (reason) {
      showToast(safeErrorMessage(reason), "error");
    } finally {
      setDownloadBusy(false);
    }
  };
  const selectedEpisodeKey = selectedEpisode
    ? `${selectedEpisode.seasonNumber}:${selectedEpisode.episodeNumber}`
    : null;
  const selectedEpisodeSearch = selectedEpisodeKey
    ? episodeSearches[selectedEpisodeKey]
    : undefined;
  const selectedHasLocalCopy =
    selectedEpisode !== null &&
    sourcesFor(selectedEpisode).some((source) =>
      ["local-files", "downloaded"].includes(source.providerId),
    );
  const episodePlayable =
    selectedHasLocalCopy ||
    (selectedEpisodeKey !== null &&
      playbackOutcomes[selectedEpisodeKey] === "ready") ||
    (selectedEpisodeKey !== null &&
      playbackOutcomes[selectedEpisodeKey] !== "failed" &&
      (episodeDetail?.availability === "available" ||
        (selectedEpisode !== null && sourcesFor(selectedEpisode).length > 0)));
  const moviePlayable =
    playbackOutcomes.movie === "ready" ||
    (playbackOutcomes.movie !== "failed" &&
      current.availability === "available");
  const openEpisode = (episode: EpisodeSelection) => {
    navigationFocusRef.current = "back";
    setSelectedSeason(episode.seasonNumber);
    setSelectedEpisode(episode);
    setOpenSourceFor(null);
    if (dialogRef.current) dialogRef.current.scrollTop = 0;
  };
  const showSeries = (seasonNumber: number | null) => {
    navigationFocusRef.current = seasonNumber === null ? "seasons" : "episode";
    navigationEpisodeRef.current = selectedEpisodeKey;
    setSelectedSeason(seasonNumber);
    setSelectedEpisode(null);
    setOpenSourceFor(null);
    if (dialogRef.current) dialogRef.current.scrollTop = 0;
  };
  const play = async (
    episode?: EpisodeSelection,
    episodeTitle?: string,
    sourceId?: string,
  ) => {
    scrollTopRef.current = dialogRef.current?.scrollTop ?? 0;
    lastPlayedEpisodeRef.current = episode
      ? `${episode.seasonNumber}:${episode.episodeNumber}`
      : null;
    const key = episode
      ? `${episode.seasonNumber}:${episode.episodeNumber}`
      : "movie";
    if (sourceId) {
      manualSelectionVersions.current[key] =
        (manualSelectionVersions.current[key] ?? 0) + 1;
    }
    setPlaying(key);
    setError("");
    try {
      const actualSource = sourceId
        ? await onPlay(current, episode, episodeTitle, sourceId)
        : await onPlay(current, episode, episodeTitle);
      const playedSource = actualSource ?? sourceId;
      if (playedSource) {
        setSourceSelections((selections) => {
          const previous = selections[key];
          return {
            ...selections,
            [key]: {
              sourceId: playedSource,
              ...(previous?.aiPick?.sourceId === playedSource
                ? { aiPick: previous.aiPick }
                : {}),
            },
          };
        });
        setPreferredSourceId(playedSource);
      }
      setPlaybackOutcomes((outcomes) => ({ ...outcomes, [key]: "ready" }));
    } catch (playError) {
      setPlaybackOutcomes((outcomes) => ({ ...outcomes, [key]: "failed" }));
      setError(safeErrorMessage(playError));
    } finally {
      setPlaying(null);
    }
  };
  const add = async () => {
    setAdding(true);
    setError("");
    try {
      await api.addToLibrary(profileId, current.id);
      setDetail((value) =>
        value
          ? { ...value, title: { ...value.title, inLibrary: true } }
          : value,
      );
      onAdded();
    } catch (addError) {
      setError(safeErrorMessage(addError));
    } finally {
      setAdding(false);
    }
  };
  const togglePriority = async () => {
    setPriorityBusy(true);
    try {
      const result = await api.toggleTitlePriority(profileId, current.id);
      setTitlePriority(result.priority);
      setDetail((value) =>
        value
          ? { ...value, title: { ...value.title, priority: result.priority } }
          : value,
      );
      onPriorityChanged?.();
    } catch {
      showToast(t("Could not update title priority."), "error");
    } finally {
      setPriorityBusy(false);
    }
  };
  const searchAgain = async () => {
    if (forceSearch?.status === "searching") return;
    if (openSourceFor === "force") {
      setOpenSourceFor(null);
      return;
    }
    setOpenSourceFor("force");
    setForceSearch({ status: "searching" });
    try {
      const result = await api.forceTitleSearch(profileId, current.id);
      setDetail(result.detail);
      setForceSearch({
        status: "done",
        message:
          result.foundSources > 0
            ? undefined
            : t("No new playable sources found. You can search again later."),
      });
      if (result.foundSources > 0)
        setPlaybackOutcomes((outcomes) => ({ ...outcomes, movie: "ready" }));
    } catch (searchError) {
      const message = safeErrorMessage(searchError);
      setForceSearch({ status: "done", message });
      setError(message);
    }
  };
  const searchEpisode = async (episode: EpisodeSelection) => {
    const key = `${episode.seasonNumber}:${episode.episodeNumber}`;
    if (episodeSearches[key]?.status === "searching") return;
    if (openSourceFor === key) {
      setOpenSourceFor(null);
      return;
    }
    setOpenSourceFor(key);
    setEpisodeSearches((searches) => ({
      ...searches,
      [key]: { status: "searching" },
    }));
    try {
      const result = await api.forceEpisodeSearch(
        profileId,
        current.id,
        episode,
      );
      setDetail(result.detail);
      setEpisodeSearches((searches) => ({
        ...searches,
        [key]: { status: "done", sources: result.sources },
      }));
    } catch (searchError) {
      const message = safeErrorMessage(searchError);
      setEpisodeSearches((searches) => ({
        ...searches,
        [key]: { status: "error", message },
      }));
      setError(message);
    }
  };

  const sourceMenu = (episode?: EpisodeSelection, episodeTitle?: string) => {
    const key = sourceSelectionKey(episode);
    const search = episode ? episodeSearches[key] : forceSearch;
    const ranked =
      search?.status !== "done"
        ? []
        : episode && "sources" in search
          ? sourceChoicesFor(episode, search.sources)
          : sourcesFor();
    const rows = sourceMenuChoices(ranked, detail);
    const selection = sourceSelections[key];
    const preferred = selection?.sourceId ?? preferredSourceId;
    const rowFor = (id: string | null | undefined) =>
      id
        ? rows.find(
            (row) =>
              row.source.id === id ||
              row.origin?.id === id ||
              row.aliases?.includes(id),
          )
        : undefined;
    const preferredRow = rowFor(preferred);
    const recommendedRow = rowFor(ranked[0]?.id);
    const status =
      search?.status === "searching"
        ? episode
          ? t("Checking this episode…")
          : t("Checking this title again…")
        : search && "message" in search && search.message
          ? t(search.message)
          : !episode
            ? t(
                "Found {0} playable {1}.",
                rows.length,
                t.unit(rows.length, "source"),
              )
            : rows.length
              ? t("Choose a playable source.")
              : t("No playable sources found for this episode.");
    return (
      <>
        {aiSourceButton(
          rows.map((row) => row.source),
          episode,
        )}
        <small role="status">{status}</small>
        {rows.map((row, index) => {
          const { source, origin, downloadId } = row;
          const aiReason =
            row === preferredRow && selection?.aiPick?.sourceId === preferred
              ? selection?.aiPick?.reason
              : undefined;
          const label = aiReason
            ? t("AI pick")
            : row === preferredRow
              ? t("Preferred")
              : row === recommendedRow
                ? t("Recommended")
                : t("Source {0}", index + 1);
          const state = isDownloadableSource(source)
            ? downloadStateFor(episode, source)
            : null;
          return (
            <div className="title-detail__source-row" key={source.id}>
              <button
                type="button"
                className={aiReason ? "title-detail__ai-pick" : undefined}
                title={source.releaseName}
                onClick={() => {
                  setOpenSourceFor(null);
                  void play(episode, episodeTitle, source.id);
                }}
              >
                <SourceOptionContent
                  source={source}
                  origin={origin}
                  label={label}
                  aiReason={aiReason}
                />
              </button>
              {sourceFeedback(source)}
              {downloadId ? (
                <DownloadButton
                  compact
                  state="complete"
                  deletable
                  progress={null}
                  label={source.releaseName}
                  disabled={downloadBusy}
                  onClick={() =>
                    setConfirmDelete({ downloadId, label: source.releaseName })
                  }
                />
              ) : state && (!state.saved || state.active) ? (
                <DownloadButton
                  compact
                  showCompleteCheck={false}
                  state={state.state}
                  progress={state.progress}
                  label={source.releaseName}
                  disabled={downloadBusy}
                  onClick={() => void download(episode, source)}
                />
              ) : null}
            </div>
          );
        })}
      </>
    );
  };

  if (suspended) return null;

  const priorityButton = (
    <button
      className={`title-card__priority title-detail__priority${titlePriority === "high" ? " is-high" : ""}`}
      type="button"
      aria-label={`${titlePriority === "high" ? t("Remove high priority from") : t("Set high priority for")} ${current.title}`}
      aria-pressed={titlePriority === "high"}
      title={
        titlePriority === "high"
          ? t("Favorite. Click to remove.")
          : t("Add to favorite")
      }
      disabled={priorityBusy}
      onClick={() => void togglePriority()}
    >
      <Icon name="star" size={22} />
    </button>
  );

  return (
    <div
      className="title-detail-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="title-detail"
        role="dialog"
        aria-modal="true"
        aria-label={t(
          "Details for {0}{1}",
          title.title,
          episodeCode ? ` ${episodeCode}` : "",
        )}
      >
        <div
          className="title-detail__hero"
          style={
            current.backdropUrl
              ? {
                  backgroundImage: `radial-gradient(ellipse at 100% 0%, #000 0%, rgb(0 0 0 / 88%) 10%, rgb(0 0 0 / 60%) 28%, rgb(0 0 0 / 30%) 52%, rgb(0 0 0 / 9%) 78%, transparent 100%), linear-gradient(90deg, #09090b 20%, transparent), url(${current.backdropUrl})`,
                }
              : { backgroundColor: current.accentColor }
          }
        >
          <div className="title-detail__tools">
            <button
              ref={closeRef}
              className="title-detail__close close-icon-button"
              type="button"
              onClick={onClose}
              aria-label={t("Close details")}
            >
              <Icon name="close" size={21} />
            </button>
            {detail && playbackEnabled && (
              <TitleLanguageSettings
                key={sourceScope}
                series={current.kind === "series"}
                saved={detail.titleLanguages}
                save={async (languages) => {
                  const saved = await api.setTitleLanguages(
                    profileId,
                    title.id,
                    languages,
                  );
                  if (sourceScopeRef.current === sourceScope) {
                    setPreferredSourceId(null);
                    setSourceSelections({});
                    setPlaybackOutcomes({});
                    setDetail(
                      (value) => value && { ...value, titleLanguages: saved },
                    );
                  }
                  return saved;
                }}
              />
            )}
          </div>
          {selectedEpisode && (
            <button
              ref={backRef}
              className="title-detail__back"
              type="button"
              onClick={() => showSeries(selectedEpisode.seasonNumber)}
              aria-label={t("Back to season {0}", selectedEpisode.seasonNumber)}
            >
              <Icon name="back" size={16} /> {t("Season")}{" "}
              {selectedEpisode.seasonNumber}
            </button>
          )}
          <p className="eyebrow">
            {selectedEpisode
              ? `${current.title} · ${episodeCode}`
              : current.kind === "series"
                ? t("Series")
                : t("Movie")}
            {!selectedEpisode && current.year ? ` · ${current.year}` : ""}
          </p>
          <h2>
            {selectedEpisode
              ? (episodeDetail?.title ??
                t("Episode {0}", selectedEpisode.episodeNumber))
              : current.title}
          </h2>
          {!selectedEpisode && current.genres.length > 0 && (
            <ul className="title-detail__genres" aria-label={t("Genres")}>
              {current.genres.map((genre) => (
                <li key={genre}>{genre}</li>
              ))}
            </ul>
          )}
          <p>
            {selectedEpisode
              ? episodeDetail?.synopsis ||
                (detail
                  ? t("Episode description is not available.")
                  : t("Loading episode details…"))
              : current.synopsis}
          </p>
          {bulkProgress &&
            bulkProgress.status !== "stopped" &&
            bulkProgress.status !== "cancelled" && (
              <div
                className={`title-detail__series-download title-detail__series-download--${bulkProgress.status}`}
                role="status"
                aria-live="polite"
              >
                <span>
                  {bulkProgress.status === "preparing"
                    ? t("Preparing to download available episodes…")
                    : bulkProgress.status === "confirming"
                      ? t("Confirm the series download to continue.")
                      : bulkProgress.status === "choosing-folder"
                        ? t("Choose a folder for the series download.")
                        : bulkProgress.status === "downloading"
                          ? t(
                              "Downloading {0} · {1} of {2}",
                              bulkProgress.currentEpisode
                                ? `S${String(bulkProgress.currentEpisode.seasonNumber).padStart(2, "0")}E${String(bulkProgress.currentEpisode.episodeNumber).padStart(2, "0")}`
                                : "episodes",
                              bulkProgress.completed,
                              bulkProgress.total,
                            )
                          : bulkProgress.status === "stopping"
                            ? t("Stopping download…")
                            : (bulkProgress.message ??
                              (bulkProgress.status === "complete"
                                ? t("Available episodes saved.")
                                : t("Some episodes could not be saved.")))}
                </span>
                {(bulkProgress.status === "downloading" ||
                  bulkProgress.status === "stopping") && (
                  <span
                    className="title-detail__series-download-progress"
                    aria-hidden="true"
                  >
                    <span
                      style={{
                        width: `${bulkView?.progress ?? (bulkProgress.total > 0 ? (bulkProgress.completed / bulkProgress.total) * 100 : 0)}%`,
                      }}
                    />
                  </span>
                )}
              </div>
            )}
          {!selectedEpisode && (
            <div className="title-detail__ratings">
              {current.ratings.map((rating) => (
                <span key={rating.source}>
                  {rating.source}{" "}
                  {Math.round((rating.value / rating.scale) * 100)}%
                </span>
              ))}
            </div>
          )}
          <div className="title-detail__actions">
            {selectedEpisode && playbackEnabled && (
              <button
                className={`button button--primary button--compact button--play-action${episodePlayable ? "" : " button--play-unverified"}`}
                type="button"
                data-episode={selectedEpisodeKey ?? undefined}
                disabled={playing !== null}
                onClick={() => void play(selectedEpisode, episodeDetail?.title)}
              >
                {playing === selectedEpisodeKey ? (
                  t("Starting…")
                ) : (
                  <PlayActionContent
                    label={
                      sameEpisode(current.resumeEpisode, selectedEpisode)
                        ? t("Continue")
                        : t("Play episode")
                    }
                  />
                )}
              </button>
            )}
            {selectedEpisode && (
              <>
                <button
                  className={`title-detail__force-search${selectedEpisodeSearch?.status === "searching" ? " is-searching" : ""}`}
                  type="button"
                  aria-label={t("Search sources for {0}", episodeCode)}
                  aria-expanded={openSourceFor === selectedEpisodeKey}
                  aria-busy={selectedEpisodeSearch?.status === "searching"}
                  disabled={
                    !playbackEnabled ||
                    selectedEpisodeSearch?.status === "searching"
                  }
                  onClick={() => void searchEpisode(selectedEpisode)}
                >
                  <span aria-hidden="true">⋮</span>
                </button>
                <button
                  className="button button--secondary button--compact"
                  type="button"
                  onClick={() => showSeries(null)}
                >
                  {t("More episodes")}
                </button>
              </>
            )}
            {current.kind === "movie" && playbackEnabled && (
              <button
                className={`button button--primary button--compact button--play-action${moviePlayable ? "" : " button--play-unverified"}`}
                type="button"
                disabled={playing !== null}
                onClick={() => void play()}
              >
                {playing === "movie" ? (
                  t("Starting…")
                ) : (
                  <PlayActionContent
                    label={
                      moviePlayable &&
                      current.progressPercent !== null &&
                      current.progressPercent >= 2 &&
                      current.progressPercent < 95
                        ? t("Continue")
                        : t("Play")
                    }
                  />
                )}
              </button>
            )}
            {current.kind === "movie" && (
              <button
                className={`title-detail__force-search${forceSearch?.status === "searching" ? " is-searching" : ""}`}
                type="button"
                aria-label={t("Search again for {0}", current.title)}
                aria-expanded={openSourceFor === "force"}
                aria-busy={forceSearch?.status === "searching"}
                title={t("Force a new search for playable sources")}
                disabled={
                  !playbackEnabled || forceSearch?.status === "searching"
                }
                onClick={() => void searchAgain()}
              >
                <span aria-hidden="true">⋮</span>
              </button>
            )}
            {current.kind === "movie" && openSourceFor === "force" && (
              <div
                className="title-detail__source-menu"
                role="group"
                aria-label={t("Search results")}
              >
                <button
                  className="title-detail__source-menu-dismiss"
                  type="button"
                  aria-label={t("Close search results")}
                  onClick={() => setOpenSourceFor(null)}
                >
                  <Icon name="close" size={21} />
                </button>
                <strong>{t("Search for playable sources")}</strong>
                {sourceMenu()}
              </div>
            )}
            {!current.inLibrary && (
              <button
                className="button button--secondary"
                type="button"
                disabled={adding}
                onClick={() => void add()}
              >
                <Icon name={adding ? "loading" : "plus"} size={16} />
                {adding ? t("Adding…") : t("Add to Library")}
              </button>
            )}
            {current.inLibrary && (
              <span className="in-library">
                <Icon name="check" size={14} /> {t("In Library")}
              </span>
            )}
          </div>
          {current.kind === "series" && !selectedEpisode ? (
            <div className="title-detail__hero-download">
              {priorityButton}
              <DownloadButton
                multiFile
                state={bulkView?.state ?? "idle"}
                progress={bulkView?.progress ?? null}
                preparing={bulkView?.entry?.status === "preparing"}
                pending={bulkView?.entry?.status === "stopping"}
                deletable={bulkView?.action === "delete"}
                retry={bulkView?.action === "retry"}
                stopLabel={t("Stop")}
                label={t("all available episodes of {0}", current.title)}
                onClick={requestWholeSeriesDownload}
              />
            </div>
          ) : (current.kind === "movie" || selectedEpisode) &&
            playbackEnabled ? (
            <div className="title-detail__hero-download">
              {priorityButton}
              <DownloadButton
                state={downloadStateFor(selectedEpisode ?? undefined).state}
                deletable={Boolean(
                  downloadStateFor(selectedEpisode ?? undefined).saved,
                )}
                progress={
                  downloadStateFor(selectedEpisode ?? undefined).progress
                }
                label={
                  selectedEpisode
                    ? `${current.title} ${episodeCode}`
                    : current.title
                }
                disabled={downloadBusy}
                onClick={() => void download(selectedEpisode ?? undefined)}
              />
            </div>
          ) : null}
        </div>
        {current.kind === "series" && selectedEpisode && (
          <div className="title-detail__body title-detail__episode-details">
            <h3>{t("Episode details")}</h3>
            <p className="title-detail__episode-identity">
              {t("Season")} {selectedEpisode.seasonNumber} {t("· Episode")}{" "}
              {selectedEpisode.episodeNumber}
              {episodeDetail?.airDate ? ` · ${episodeDetail.airDate}` : ""}
            </p>
            {openSourceFor === selectedEpisodeKey && (
              <div
                className="title-detail__source-menu"
                role="group"
                aria-label={t("Search results for {0}", episodeCode)}
              >
                <button
                  className="title-detail__source-menu-dismiss"
                  type="button"
                  aria-label={t("Close search results")}
                  onClick={() => setOpenSourceFor(null)}
                >
                  <Icon name="close" size={21} />
                </button>
                <strong>
                  {episodeCode} {t("sources")}
                </strong>
                {sourceMenu(selectedEpisode, episodeDetail?.title)}
              </div>
            )}
          </div>
        )}
        {current.kind === "series" && !selectedEpisode && (
          <div className="title-detail__body">
            <div className="title-detail__heading">
              <h3>{t("Seasons & episodes")}</h3>
              {shownSeason && downloadManager && (
                <div className="title-detail__season-download">
                  <span>
                    {t("Season")} {shownSeason.seasonNumber}
                  </span>
                  <DownloadButton
                    compact
                    multiFile
                    multiFileCount={2}
                    state={seasonView?.state ?? "idle"}
                    progress={seasonView?.progress ?? null}
                    preparing={seasonView?.entry?.status === "preparing"}
                    pending={seasonView?.entry?.status === "stopping"}
                    deletable={seasonView?.action === "delete"}
                    retry={seasonView?.action === "retry"}
                    stopLabel={t("Stop")}
                    label={t(
                      "Season {0} of {1}",
                      shownSeason.seasonNumber,
                      current.title,
                    )}
                    onClick={() =>
                      downloadManager.activateBatch(
                        current,
                        shownSeason.seasonNumber,
                      )
                    }
                  />
                </div>
              )}
              {detail?.series?.status !== "complete" &&
                detail?.series?.status !== "searching" && (
                  <button
                    className="button button--secondary button--compact title-detail__find-episodes"
                    type="button"
                    disabled={!playbackEnabled}
                    onClick={() => {
                      setError("");
                      void api
                        .getTitleDetail(profileId, title.id, true)
                        .then(setDetail)
                        .catch(() =>
                          setError(t("Episode search could not restart.")),
                        );
                    }}
                  >
                    {t("Try to find more episodes")}
                  </button>
                )}
            </div>
            {!detail && !error && <p>{t("Loading episode guide…")}</p>}
            {detail?.series === null && (
              <p>{t("Episode guide is not available in preview mode.")}</p>
            )}
            {detail?.series?.status === "failed" && (
              <p className="title-detail__retry-message">
                {t(
                  "Some episodes could not be checked. Ready episodes are still playable.",
                )}
              </p>
            )}
            {seasons.length > 0 && (
              <>
                <div
                  className="title-detail__seasons"
                  aria-label={t("Seasons")}
                >
                  {seasons.map((season) => (
                    <button
                      key={season.seasonNumber}
                      className={`${shownSeason?.seasonNumber === season.seasonNumber ? "is-active" : ""}${season.seasonNumber === 0 ? " is-special" : season.episodes.length === 0 || season.episodes.some((episode) => episode.availability !== "available") ? " is-incomplete" : ""}`}
                      title={
                        season.seasonNumber === 0
                          ? t("Optional bonus episodes")
                          : season.episodes.length === 0 ||
                              season.episodes.some(
                                (episode) =>
                                  episode.availability !== "available",
                              )
                            ? t("Some episodes are not available yet")
                            : undefined
                      }
                      type="button"
                      onClick={() => setSelectedSeason(season.seasonNumber)}
                    >
                      {season.seasonNumber === 0
                        ? t("Season 0 · Specials")
                        : t("Season {0}", season.seasonNumber)}
                    </button>
                  ))}
                </div>
                <ol className="title-detail__episodes">
                  {shownSeason?.episodes.map((episode) => {
                    const selection = {
                      seasonNumber: episode.seasonNumber,
                      episodeNumber: episode.episodeNumber,
                    };
                    const key = `${episode.seasonNumber}:${episode.episodeNumber}`;
                    const search = episodeSearches[key];
                    const outcome = playbackOutcomes[key];
                    const hasLocalCopy = sourcesFor(selection).some((source) =>
                      ["local-files", "downloaded"].includes(source.providerId),
                    );
                    const availability =
                      hasLocalCopy || outcome === "ready"
                        ? "available"
                        : outcome === "failed"
                          ? "unavailable"
                          : episode.availability;
                    return (
                      <li
                        key={episode.episodeNumber}
                        className={`title-detail__episode title-detail__episode--${availability}`}
                      >
                        <div>
                          <strong>
                            {episode.episodeNumber}. {episode.title}
                          </strong>
                          {episode.airDate && <small>{episode.airDate}</small>}
                        </div>
                        <span>
                          {availability === "searching" ? (
                            <ComposingDots />
                          ) : availability === "available" ? (
                            t("Ready")
                          ) : availability === "unknown" ? (
                            t("Not checked")
                          ) : (
                            t("Unavailable")
                          )}
                        </span>
                        <div className="title-detail__episode-actions">
                          <button
                            data-episode-details={key}
                            className="button button--secondary button--compact title-detail__episode-details-button"
                            type="button"
                            onClick={() => openEpisode(selection)}
                            aria-label={t(
                              "Details for {0} S{1}E{2}",
                              current.title,
                              String(episode.seasonNumber).padStart(2, "0"),
                              String(episode.episodeNumber).padStart(2, "0"),
                            )}
                          >
                            {t("Details")}
                          </button>
                          {playbackEnabled && (
                            <button
                              className={`button button--primary button--compact button--play-action${availability === "available" ? "" : " button--play-unverified"}`}
                              type="button"
                              data-episode={`${episode.seasonNumber}:${episode.episodeNumber}`}
                              disabled={playing !== null}
                              onClick={() =>
                                void play(
                                  {
                                    seasonNumber: episode.seasonNumber,
                                    episodeNumber: episode.episodeNumber,
                                  },
                                  episode.title,
                                )
                              }
                            >
                              {playing ===
                              `${episode.seasonNumber}:${episode.episodeNumber}` ? (
                                t("Starting…")
                              ) : sameEpisode(
                                  current.resumeEpisode,
                                  selection,
                                ) ? (
                                <PlayActionContent label={t("Continue")} />
                              ) : (
                                <PlayActionContent label={t("Play")} />
                              )}
                            </button>
                          )}
                          {availability === "available" && playbackEnabled && (
                            <DownloadButton
                              compact
                              state={downloadStateFor(selection).state}
                              deletable={Boolean(
                                downloadStateFor(selection).saved,
                              )}
                              progress={downloadStateFor(selection).progress}
                              label={`${current.title} S${String(episode.seasonNumber).padStart(2, "0")}E${String(episode.episodeNumber).padStart(2, "0")}`}
                              disabled={downloadBusy}
                              onClick={() => void download(selection)}
                            />
                          )}
                          <button
                            className={`title-detail__force-search title-detail__episode-search${search?.status === "searching" ? " is-searching" : ""}`}
                            type="button"
                            aria-label={t(
                              "Search sources for episode {0}",
                              episode.episodeNumber,
                            )}
                            aria-expanded={openSourceFor === key}
                            aria-busy={search?.status === "searching"}
                            title={t("Force a new search for this episode")}
                            disabled={
                              !playbackEnabled || search?.status === "searching"
                            }
                            onClick={() => void searchEpisode(selection)}
                          >
                            <span aria-hidden="true">⋮</span>
                          </button>
                        </div>
                        {openSourceFor === key && (
                          <div
                            className="title-detail__source-menu"
                            role="group"
                            aria-label={t(
                              "Search results for episode {0}",
                              episode.episodeNumber,
                            )}
                          >
                            <button
                              className="title-detail__source-menu-dismiss"
                              type="button"
                              aria-label={t("Close search results")}
                              onClick={() => setOpenSourceFor(null)}
                            >
                              <Icon name="close" size={21} />
                            </button>
                            <strong>
                              {t("Episode")} {episode.episodeNumber}{" "}
                              {t("sources")}
                            </strong>
                            {sourceMenu(selection, episode.title)}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
          </div>
        )}
        {!selectedEpisode && (
          <div className="title-detail__body title-detail__body--related">
            <h3>{t("More to watch")}</h3>
            <p>
              {current.kind === "series"
                ? t("Similar series and connected stories from your catalogue.")
                : t(
                    "Related films and saga entries already validated in your local catalogue.",
                  )}
            </p>
            {detail?.related.length === 0 && (
              <p>
                {t("More recommendations will appear as you discover titles.")}
              </p>
            )}
            {(detail?.related.length ?? 0) > 0 && (
              <div className="title-detail__related">
                {detail?.related.map((related) => (
                  <button
                    type="button"
                    key={related.id}
                    onClick={() => onOpenRelated(related)}
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") playCardHoverTick();
                    }}
                    onFocus={playCardHoverTick}
                  >
                    {related.posterUrl && (
                      <img src={related.posterUrl} alt="" />
                    )}
                    <span>
                      {related.title}
                      {related.year ? ` (${related.year})` : ""}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {confirmDelete && (
          <div
            className="title-detail__download-confirm"
            role="dialog"
            aria-modal="true"
            aria-label={t("Delete offline copy")}
          >
            <strong>{t("Delete offline copy?")}</strong>
            <p>
              {t("This permanently deletes the downloaded file for")}{" "}
              {confirmDelete.label} {t("from download storage.")}
            </p>
            <div>
              <button type="button" onClick={() => setConfirmDelete(null)}>
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={downloadBusy}
                onClick={() => {
                  const choice = confirmDelete;
                  setConfirmDelete(null);
                  void deleteOfflineCopy(choice.downloadId);
                }}
              >
                {t("Delete file")}
              </button>
            </div>
          </div>
        )}
        {chooseRoot && (
          <div
            className="title-detail__download-confirm"
            role="dialog"
            aria-modal="true"
            aria-label={t("Choose download folder")}
          >
            <strong>
              {t("Save")} {chooseRoot.label} {t("offline")}
            </strong>
            <label>
              {t("Folder")}
              <select
                value={chooseRoot.rootId}
                onChange={(event) =>
                  setChooseRoot((choice) =>
                    choice ? { ...choice, rootId: event.target.value } : null,
                  )
                }
              >
                {downloadRoots.map((root) => (
                  <option key={root.id} value={root.id}>
                    {root.path}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <button
                type="button"
                onClick={() => {
                  const choice = chooseRoot;
                  setChooseRoot(null);
                  if (choice.batchRequestId !== undefined) {
                    setSeriesDownloadProgress((progress) =>
                      progress?.requestId === choice.batchRequestId
                        ? { ...progress, status: "cancelled" }
                        : progress,
                    );
                  }
                }}
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="button button--primary"
                onClick={() => {
                  const choice = chooseRoot;
                  setChooseRoot(null);
                  if (choice.batchRequestId !== undefined) {
                    void runSeriesDownloadBatch(
                      choice.batchRequestId,
                      choice.rootId,
                    );
                  } else {
                    void launchDownload(choice.sourceId, choice.rootId);
                  }
                }}
              >
                {chooseRoot.batchRequestId !== undefined
                  ? t("Download series")
                  : t("Start download")}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
