import { useTranslation } from "../i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CatalogTitle,
  EpisodeSelection,
  DiscoveryResponse,
  HomeFeed,
  PlaybackPreferences,
} from "@streamer-ai/contracts";
import type { PlaybackGrant, StreamerApi } from "../api/client";
import { safeErrorMessage } from "../api/client";
import {
  groupDiscoveryResults,
  mergeDiscoveryResults,
} from "../discovery-merge";
import { useToasts } from "./ToastProvider";
import { Icon } from "./Icon";
import { TitleCard } from "./TitleCard";
import { usePlaybackChecks } from "./usePlaybackChecks";
import { WinterSearchIce } from "../theme/WinterSearchIce";
import { useUpdateDraft } from "./updateDraft";
import { VoiceSearch } from "./VoiceSearch";
import {
  DiscoveryQuestion,
  type PendingQuestion,
  type SearchChoice,
} from "./DiscoveryQuestion";

interface HomePageProps {
  api: StreamerApi;
  profileId: string;
  locale: string;
  playbackPreferences: PlaybackPreferences;
  optimizeThemePerformance: boolean;
  version?: number;
  onLibraryChanged: () => void;
  onPlaybackReady: (
    item: CatalogTitle,
    grant: PlaybackGrant,
    episode?: EpisodeSelection,
  ) => void;
  onOpenTitle: (item: CatalogTitle, episode?: EpisodeSelection) => void;
  onDownloadSeries: (item: CatalogTitle) => void;
}

const searchMessages = [
  "Thinking so hard…",
  "Looking for a good fit…",
  "Checking the details…",
  "Putting your shortlist together…",
];

type DiscoveryUiResponse = DiscoveryResponse;

interface PendingAction {
  titleId: string;
  kind: "play" | "add";
}

interface ConversationTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
}

export function HomePage({
  api,
  profileId,
  locale,
  playbackPreferences,
  optimizeThemePerformance,
  version,
  onLibraryChanged,
  onPlaybackReady,
  onOpenTitle,
  onDownloadSeries,
}: HomePageProps) {
  const t = useTranslation();
  const [feed, setFeed] = useState<HomeFeed | null>(null);
  const [query, setQuery] = useState("");
  const [chatDraft, setChatDraft] = useState("");
  const [chatPendingMessage, setChatPendingMessage] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [chatSearching, setChatSearching] = useState(false);
  const [isChatStopping, setIsChatStopping] = useState(false);
  const [chatError, setChatError] = useState("");
  const [chatNotice, setChatNotice] = useState("");
  const [result, setResult] = useState<DiscoveryUiResponse | null>(null);
  const [resultQuery, setResultQuery] = useState("");
  const [primaryQuery, setPrimaryQuery] = useState("");
  const [resultPhase, setResultPhase] = useState<"quick" | "deep" | null>(null);
  const [visibleCandidateCount, setVisibleCandidateCount] = useState(3);
  const [isSearching, setIsSearching] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [pendingQuestion, setPendingQuestion] =
    useState<PendingQuestion | null>(null);
  const [isStopping, setIsStopping] = useState(false);
  const [showSearchOrb, setShowSearchOrb] = useState(false);
  const [searchStopped, setSearchStopped] = useState(false);
  const [isWakingAgent, setIsWakingAgent] = useState(false);
  const [searchMessageIndex, setSearchMessageIndex] = useState(0);
  const [isLoadingFeed, setIsLoadingFeed] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null,
  );
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  useUpdateDraft(
    `discovery:${profileId}`,
    { query, chatDraft, chatOpen },
    Boolean(query || chatDraft),
    (value) => {
      if (!value || typeof value !== "object") return;
      const draft = value as {
        query?: unknown;
        chatDraft?: unknown;
        chatOpen?: unknown;
      };
      if (typeof draft.query === "string") setQuery(draft.query);
      if (typeof draft.chatDraft === "string") setChatDraft(draft.chatDraft);
      setChatOpen(draft.chatOpen === true);
    },
  );
  const { showToast } = useToasts();
  const requestCounter = useRef(0);
  const orbStartedAt = useRef(0);
  const searchSerial = useRef(0);
  const activeSearch = useRef<AbortController | null>(null);
  const activeFast = useRef<AbortController | null>(null);
  const fastSerial = useRef(0);
  const dualSearchingRef = useRef(false);
  const activeSearchKey = useRef<string | null>(null);
  const activeChat = useRef<AbortController | null>(null);
  const activeChatKey = useRef<string | null>(null);
  const chatSerial = useRef(0);
  const chatLogRef = useRef<HTMLOListElement>(null);
  const searchComposerRef = useRef<HTMLElement>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);
  const scrollToNextResult = useRef(false);
  const lastScrolledHash = useRef("");
  const playbackChecks = usePlaybackChecks();

  const loadHome = useCallback(async () => {
    try {
      setFeed(await api.getHome(profileId));
      setError("");
    } catch (loadError) {
      setError(safeErrorMessage(loadError));
    } finally {
      setIsLoadingFeed(false);
    }
  }, [api, profileId]);

  const togglePriority = useCallback(
    async (item: CatalogTitle) => {
      const { priority } = await api.toggleTitlePriority(profileId, item.id);
      const startsSeriesSearch =
        priority === "high" &&
        item.kind === "series" &&
        item.seriesCoverage?.complete !== true &&
        item.metadataProvider !== "local-files" &&
        (feed?.mode === "live" || result?.mode === "live");
      let updatedTitle: CatalogTitle = { ...item, priority };
      if (priority === "low") updatedTitle.seriesSearchActive = false;
      if (startsSeriesSearch) {
        const detail = await api
          .getTitleDetail(profileId, item.id)
          .catch(() => undefined);
        updatedTitle = {
          ...(detail?.title ?? updatedTitle),
          priority,
          seriesSearchActive: true,
        };
      }

      setFeed((current) =>
        current
          ? {
              ...current,
              sections: current.sections.map((section) => ({
                ...section,
                items: section.items.map((candidate) =>
                  candidate.id === item.id ? updatedTitle : candidate,
                ),
              })),
            }
          : current,
      );
      setResult((current) => {
        if (!current) return current;
        const updateTitle = (candidate: CatalogTitle) =>
          candidate.id === item.id ? updatedTitle : candidate;
        return {
          ...current,
          bestMatch: current.bestMatch
            ? {
                ...current.bestMatch,
                title: updateTitle(current.bestMatch.title),
              }
            : null,
          available: current.available.map((entry) => ({
            ...entry,
            title: updateTitle(entry.title),
          })),
          unavailable: current.unavailable.map((entry) => ({
            ...entry,
            title: updateTitle(entry.title),
          })),
          unverified: current.unverified.map((entry) => ({
            ...entry,
            title: updateTitle(entry.title),
          })),
        };
      });
      return priority;
    },
    [api, feed?.mode, profileId, result?.mode],
  );

  useEffect(() => {
    void loadHome();
  }, [loadHome, version]);

  useEffect(() => {
    const titles = [
      ...(feed?.sections.flatMap((section) => section.items) ?? []),
      ...(result?.bestMatch ? [result.bestMatch.title] : []),
      ...(result?.available.map((item) => item.title) ?? []),
      ...(result?.unavailable.map((item) => item.title) ?? []),
      ...(result?.unverified.map((item) => item.title) ?? []),
    ];
    const activeIds = [
      ...new Set(
        titles
          .filter((item) => item.kind === "series" && item.seriesSearchActive)
          .map((item) => item.id),
      ),
    ];
    if (activeIds.length === 0) return;
    let active = true;
    let pending = false;
    const poll = async () => {
      if (pending) return;
      pending = true;
      try {
        const details = await Promise.allSettled(
          activeIds.map((id) => api.getTitleDetail(profileId, id)),
        );
        if (!active) return;
        const updated = new Map<string, CatalogTitle>();
        for (const detail of details) {
          if (detail.status === "fulfilled")
            updated.set(detail.value.title.id, detail.value.title);
        }
        if (updated.size > 0) {
          setResult((current) => {
            if (!current) return current;
            let changed = false;
            const titleFor = (title: CatalogTitle) => {
              const next = updated.get(title.id);
              if (!next || JSON.stringify(next) === JSON.stringify(title))
                return title;
              changed = true;
              return next;
            };
            const next = {
              ...current,
              bestMatch: current.bestMatch
                ? {
                    ...current.bestMatch,
                    title: titleFor(current.bestMatch.title),
                  }
                : null,
              available: current.available.map((item) => ({
                ...item,
                title: titleFor(item.title),
              })),
              unavailable: current.unavailable.map((item) => ({
                ...item,
                title: titleFor(item.title),
              })),
              unverified: current.unverified.map((item) => ({
                ...item,
                title: titleFor(item.title),
              })),
            };
            return changed ? next : current;
          });
        }
        void loadHome();
      } finally {
        pending = false;
      }
    };
    const timer = window.setInterval(() => void poll(), 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [api, feed, loadHome, profileId, result]);

  useEffect(() => {
    if (!feed) return;
    if (!window.location.hash) {
      lastScrolledHash.current = "";
      return;
    }
    if (lastScrolledHash.current === window.location.hash) return;
    lastScrolledHash.current = window.location.hash;
    const target = document.getElementById(
      decodeURIComponent(window.location.hash.slice(1)),
    );
    target?.scrollIntoView({ block: "start" });
  }, [feed]);

  useEffect(() => {
    if (!result) return;
    const count = discoveryTitles(result).length;
    setAnnouncement(
      t("{0} validated {1} ready.", count, t.unit(count, "title")),
    );
    if (scrollToNextResult.current && result.mode === "live" && count > 0) {
      scrollToNextResult.current = false;
      resultsHeadingRef.current?.focus({ preventScroll: true });
      resultsHeadingRef.current?.scrollIntoView?.({
        behavior: "smooth",
        block: "start",
      });
    }
  }, [t, result]);

  useEffect(() => {
    if (chatOpen && chatLogRef.current) {
      chatLogRef.current.scrollTop = chatLogRef.current.scrollHeight;
    }
  }, [chatOpen, turns, chatSearching]);

  useEffect(() => {
    if (error) {
      showToast(error, "error");
    }
  }, [error, showToast]);

  useEffect(() => {
    if (notice) {
      showToast(notice, "success");
    }
  }, [notice, showToast]);

  useEffect(() => {
    if (!isSearching || isStopping || planning) return;
    searchComposerRef.current?.scrollIntoView?.({
      behavior: "smooth",
      block: "start",
    });
    const interval = window.setInterval(() => {
      setSearchMessageIndex((index) => (index + 1) % searchMessages.length);
    }, 3_000);
    return () => window.clearInterval(interval);
  }, [isSearching, isStopping, planning]);

  useEffect(() => {
    if (!showSearchOrb || isSearching || isStopping) return;
    const remaining = Math.max(0, 560 - (Date.now() - orbStartedAt.current));
    const timeout = window.setTimeout(() => setShowSearchOrb(false), remaining);
    return () => window.clearTimeout(timeout);
  }, [showSearchOrb, isSearching, isStopping]);

  useEffect(() => {
    if (!isSearching || !isWakingAgent) return;
    let pending = false;
    const interval = window.setInterval(async () => {
      if (pending) return;
      pending = true;
      try {
        const status = await api.getInferenceResidency(
          activeSearch.current?.signal,
          false,
          profileId,
        );
        if (
          status.state === "loaded" &&
          activeSearch.current?.signal.aborted === false
        ) {
          setIsWakingAgent(false);
          setAnnouncement(t("The agent is ready and finding your matches."));
        }
      } catch {
        // Keep the wake-up notice until discovery ends if the probe is unavailable.
      } finally {
        pending = false;
      }
    }, 2_000);
    return () => window.clearInterval(interval);
  }, [t, api, isSearching, isWakingAgent, profileId]);

  useEffect(
    () => () => {
      searchSerial.current += 1;
      fastSerial.current += 1;
      activeFast.current?.abort();
      if (activeSearchKey.current) {
        void api
          .cancelDiscovery(profileId, activeSearchKey.current)
          .catch(() => undefined);
      }
      activeSearch.current?.abort();
      chatSerial.current += 1;
      if (activeChatKey.current) {
        void api
          .cancelDiscovery(profileId, activeChatKey.current)
          .catch(() => undefined);
      }
      activeChat.current?.abort();
    },
    [api, profileId],
  );

  const stopSearch = async () => {
    if (isStopping) return;
    searchSerial.current += 1;
    const key = activeSearchKey.current;
    if (planning) {
      activeSearch.current?.abort();
      activeSearch.current = null;
      setPendingQuestion(null);
      setPlanning(false);
      setPrimaryQuery("");
      setIsSearching(false);
      setAnnouncement("");
      searchComposerRef.current?.querySelector("textarea")?.focus();
      return;
    }
    setIsStopping(true);
    setIsWakingAgent(false);
    setAnnouncement(t("Stopping search…"));
    activeSearch.current?.abort();
    try {
      if (key) await api.cancelDiscovery(profileId, key);
      setSearchStopped(true);
      setAnnouncement(
        dualSearchingRef.current
          ? t("Deep search stopped. Quick matches remain.")
          : t("Search stopped."),
      );
    } catch {
      setSearchStopped(false);
      setError(
        t("Could not confirm that the search stopped. Please try again."),
      );
      setAnnouncement(t("Search stop could not be confirmed."));
    } finally {
      activeSearch.current = null;
      activeSearchKey.current = null;
      setIsSearching(false);
      setIsStopping(false);
      setIsWakingAgent(false);
    }
  };

  const stopChatSearch = async () => {
    if (!chatSearching || isChatStopping || !activeChat.current) return;
    const serial = ++chatSerial.current;
    const key = activeChatKey.current;
    const pendingMessage = chatPendingMessage;
    setIsChatStopping(true);
    activeChat.current.abort();
    try {
      if (key) await api.cancelDiscovery(profileId, key);
      if (serial !== chatSerial.current) return;
      setChatNotice(t("Search stopped. You can revise and resend your reply."));
      setAnnouncement(t("Reply search stopped."));
    } catch {
      if (serial !== chatSerial.current) return;
      setChatError(
        t("Could not confirm that the search stopped. Please try again."),
      );
      setAnnouncement(t("Reply search stop could not be confirmed."));
    } finally {
      if (serial === chatSerial.current) {
        activeChat.current = null;
        activeChatKey.current = null;
        setChatPendingMessage("");
        setChatDraft((current) => current || pendingMessage);
        setChatSearching(false);
        setIsChatStopping(false);
      }
    }
  };

  const submit = async (
    event: React.FormEvent | null,
    messageOverride?: string,
  ) => {
    event?.preventDefault();
    const message = (messageOverride ?? query).trim();
    if (message.length < 2 || isSearching || isStopping || activeSearch.current)
      return;
    const controller = new AbortController();
    const serial = ++searchSerial.current;
    const idempotencyKey = `${Date.now()}-${++requestCounter.current}`;
    const turnId = requestCounter.current;
    const fastTicket = ++fastSerial.current;
    activeFast.current?.abort();
    activeFast.current = null;
    dualSearchingRef.current = false;
    chatSerial.current += 1;
    if (activeChatKey.current) {
      void api
        .cancelDiscovery(profileId, activeChatKey.current)
        .catch(() => undefined);
    }
    activeChat.current?.abort();
    activeChat.current = null;
    activeChatKey.current = null;
    setChatSearching(false);
    setIsChatStopping(false);
    setChatOpen(false);
    setChatDraft("");
    setChatPendingMessage("");
    setChatError("");
    setChatNotice("");
    setResult(null);
    scrollToNextResult.current = false;
    setResultQuery(message);
    setPrimaryQuery(message);
    setResultPhase(null);
    setVisibleCandidateCount(3);
    setTurns([]);
    setShowSearchOrb(false);
    setSearchStopped(false);
    activeSearch.current = controller;
    activeSearchKey.current = null;
    setIsSearching(true);
    setIsStopping(false);
    setIsWakingAgent(false);
    setSearchMessageIndex(0);
    setError("");
    setNotice("");
    let choice: SearchChoice | undefined;
    if (feed?.mode === "live" && api.planDiscovery) {
      setQuery(message);
      setPlanning(true);
      setAnnouncement("");
      const { signal } = controller;
      try {
        const plan = await api.planDiscovery(
          { profileId, message, idempotencyKey },
          AbortSignal.any([signal, AbortSignal.timeout(6000)]),
        );
        if (signal.aborted || serial !== searchSerial.current) return;
        if (plan.question) {
          choice = await new Promise<SearchChoice>((resolve) => {
            const cancel = () => resolve({});
            signal.addEventListener("abort", cancel, { once: true });
            setPendingQuestion({
              plan,
              answer: (value) => {
                signal.removeEventListener("abort", cancel);
                resolve(value);
              },
            });
          });
        } else if (plan.searchDepth) choice = { searchDepth: plan.searchDepth };
      } catch {
        // Older servers and unavailable planners keep the normal search path.
      }
      if (signal.aborted || serial !== searchSerial.current) return;
      setPendingQuestion(null);
      setPlanning(false);
    }
    orbStartedAt.current = Date.now();
    setShowSearchOrb(true);
    activeSearchKey.current = idempotencyKey;
    setAnnouncement(t("StreamerAI is finding and validating titles."));
    // The wake-up indicator is optional. A slow probe must not delay the search.
    if (feed?.mode === "live") {
      void api
        .getInferenceResidency(controller.signal, true, profileId)
        .then((status) => {
          if (
            activeSearch.current === controller &&
            !controller.signal.aborted &&
            status.state === "unloaded"
          ) {
            setIsWakingAgent(true);
            setAnnouncement("");
          }
        })
        .catch(() => undefined);
    }
    const discoverFast = api.discoverFast;
    // A literal Fast result must never outrank an explicit format or a
    // requested shortlist. Run the coordinated search once for these answers.
    if (feed?.mode === "live" && discoverFast && !choice) {
      dualSearchingRef.current = true;
      const fastController = new AbortController();
      activeFast.current = fastController;
      const sessionId =
        globalThis.crypto?.randomUUID?.() ??
        `search-${Date.now()}-${turnId}-${Math.random().toString(36).slice(2, 10)}`;
      const request = { profileId, message, sessionId, idempotencyKey };
      let quickResult: DiscoveryResponse | null = null;
      let deepResult: DiscoveryResponse | null = null;
      let quickDone = false;
      let deepDone = false;
      let published = false;
      const publish = () => {
        const next =
          quickResult && deepResult
            ? mergeDiscoveryResults(quickResult, deepResult, message)
            : (deepResult ?? quickResult);
        if (!next) return;
        if (!published) scrollToNextResult.current = true;
        published = true;
        setResult(next);
        setResultPhase(deepResult ? "deep" : "quick");
        setTurns([
          { id: `${sessionId}-user-${turnId}`, role: "user", text: message },
          {
            id: `${sessionId}-assistant-${turnId}`,
            role: "assistant",
            text: next.reply,
          },
        ]);
        setQuery("");
      };
      void discoverFast(request, fastController.signal)
        .then((response) => {
          if (
            fastTicket !== fastSerial.current ||
            fastController.signal.aborted
          )
            return;
          quickResult = response;
          publish();
          setAnnouncement(
            controller.signal.aborted
              ? t("Quick suggestions are ready; deep search was stopped.")
              : t("Quick suggestions are ready; deep search continues."),
          );
        })
        .catch((fastError: unknown) => {
          if (
            fastTicket !== fastSerial.current ||
            fastController.signal.aborted
          )
            return;
          if ((deepDone || controller.signal.aborted) && !deepResult)
            setError(safeErrorMessage(fastError));
          else
            setAnnouncement(
              t("Quick search did not return; deep search continues."),
            );
        })
        .finally(() => {
          if (fastTicket !== fastSerial.current) return;
          quickDone = true;
          activeFast.current = null;
        });
      void api
        .discover({ ...request, createSession: true }, controller.signal)
        .then((response) => {
          if (serial !== searchSerial.current || controller.signal.aborted)
            return;
          deepResult = response;
          publish();
          setAnnouncement(
            t("Deep search finished; results have been enriched."),
          );
        })
        .catch((deepError: unknown) => {
          if (serial !== searchSerial.current || controller.signal.aborted)
            return;
          if (quickDone && !quickResult) setError(safeErrorMessage(deepError));
          else
            setAnnouncement(
              t("Deep search could not finish; quick matches remain."),
            );
        })
        .finally(() => {
          if (serial !== searchSerial.current) return;
          deepDone = true;
          activeSearch.current = null;
          activeSearchKey.current = null;
          setIsSearching(false);
          setIsWakingAgent(false);
        });
      return;
    }
    try {
      const response = await api.discover(
        {
          profileId,
          message,
          idempotencyKey,
          ...choice,
        },
        controller.signal,
      );
      setIsWakingAgent(false);
      if (serial !== searchSerial.current || controller.signal.aborted) return;
      scrollToNextResult.current = true;
      setResult(response as DiscoveryUiResponse);
      setResultPhase("deep");
      setTurns([
        {
          id: `${response.sessionId}-user-${requestCounter.current}`,
          role: "user",
          text: message,
        },
        {
          id: `${response.sessionId}-assistant-${requestCounter.current}`,
          role: "assistant",
          text: response.reply,
        },
      ]);
      setQuery("");
    } catch (searchError) {
      if (serial === searchSerial.current && !controller.signal.aborted) {
        setError(safeErrorMessage(searchError));
      }
    } finally {
      if (serial === searchSerial.current) {
        activeSearch.current = null;
        activeSearchKey.current = null;
        setIsSearching(false);
        setIsWakingAgent(false);
      }
    }
  };

  const submitChat = async (event: React.FormEvent, fromQuickReply = false) => {
    event.preventDefault();
    const message = chatDraft.trim();
    if (
      isSearching ||
      isStopping ||
      showSearchOrb ||
      isChatStopping ||
      activeChat.current ||
      message.length < 2
    )
      return;
    if (
      !result ||
      result.mode !== "live" ||
      (result.stage !== "completed" && result.stage !== "needs-input")
    ) {
      await submit(event, message);
      return;
    }
    const controller = new AbortController();
    const serial = ++chatSerial.current;
    const idempotencyKey = `${Date.now()}-${++requestCounter.current}`;
    // A late initial Fast response must never overwrite a refined shortlist.
    fastSerial.current += 1;
    activeFast.current?.abort();
    activeFast.current = null;
    activeChat.current = controller;
    activeChatKey.current = idempotencyKey;
    setChatSearching(true);
    setChatPendingMessage(message);
    setChatDraft("");
    setChatError("");
    setChatNotice("");
    try {
      const response = await api.discover(
        {
          profileId,
          message,
          sessionId: result.sessionId,
          visibleTitleIds: [
            ...(displayGroups?.bestMatch
              ? [displayGroups.bestMatch.title.id]
              : []),
            ...visibleCandidates.map((item) => item.title.id),
          ].slice(0, 100),
          idempotencyKey,
        },
        controller.signal,
      );
      if (serial !== chatSerial.current || controller.signal.aborted) return;
      scrollToNextResult.current = !fromQuickReply;
      setResult(response);
      setResultQuery(message);
      setResultPhase("deep");
      setVisibleCandidateCount(3);
      setTurns((current) => [
        ...current,
        {
          id: `${response.sessionId}-user-${requestCounter.current}`,
          role: "user",
          text: message,
        },
        {
          id: `${response.sessionId}-assistant-${requestCounter.current}`,
          role: "assistant",
          text: response.reply,
        },
      ]);
      setChatPendingMessage("");
    } catch (chatFailure) {
      if (serial === chatSerial.current && !controller.signal.aborted) {
        setChatError(safeErrorMessage(chatFailure));
        setChatPendingMessage("");
        setChatDraft((current) => current || message);
      }
    } finally {
      if (serial === chatSerial.current) {
        activeChat.current = null;
        activeChatKey.current = null;
        setChatSearching(false);
      }
    }
  };

  const add = async (item: CatalogTitle) => {
    if (pendingAction) return;
    setPendingAction({ titleId: item.id, kind: "add" });
    setError("");
    setNotice("");
    try {
      await api.addToLibrary(profileId, item.id);
      setNotice(t("{0} was added to your Library.", item.title));
      onLibraryChanged();
      await loadHome();
      setResult((current) =>
        current ? markInLibrary(current, item.id) : current,
      );
    } catch (actionError) {
      setError(safeErrorMessage(actionError));
    } finally {
      setPendingAction(null);
    }
  };

  const play = async (
    item: CatalogTitle,
    episode?: EpisodeSelection,
    sourceId?: string,
  ) => {
    if (pendingAction) return;
    setPendingAction({ titleId: item.id, kind: "play" });
    setError("");
    try {
      const response = sourceId
        ? await api.preparePlayback(profileId, item.id, episode, sourceId)
        : await api.preparePlayback(profileId, item.id, episode);
      playbackChecks.markReady(item, episode);
      onPlaybackReady(item, response.playback, episode);
    } catch (actionError) {
      if (sourceId) setError(safeErrorMessage(actionError));
      else
        playbackChecks.markFailed(item, safeErrorMessage(actionError), episode);
    } finally {
      setPendingAction(null);
    }
  };

  const pendingFor = (item: CatalogTitle) =>
    pendingAction?.titleId === item.id ? pendingAction.kind : undefined;

  const resultMode = result?.mode ?? "preview";
  const displayGroups = result
    ? groupDiscoveryResults(
        result,
        (item) => playbackChecks.stateFor(item.title, item.episode)?.status,
        resultQuery,
      )
    : null;
  const availableResults = displayGroups?.available ?? [];
  const unavailableResults = displayGroups?.unavailable ?? [];
  const checkingResults = displayGroups?.checking ?? [];
  const candidates = [
    ...availableResults,
    ...checkingResults,
    ...unavailableResults,
  ];
  const visibleCandidates = candidates.slice(0, visibleCandidateCount);
  const showSleepTrail =
    showSearchOrb && isSearching && isWakingAgent && !isStopping;
  const wakeMessage =
    locale === "cs"
      ? "Ouč, agent usnul. Musím ho vzbudit, počkej chvíli…"
      : t("Ouch, the agent dozed off. Waking it up—hang tight…");
  const chatQuestion =
    locale === "cs"
      ? "Je to podle tvých představ?"
      : locale === "de"
        ? "Ist das, was du dir vorgestellt hast?"
        : t("Is this what you had in mind?");
  const chatSummary =
    result?.reply ||
    (searchStopped
      ? t("Search stopped. Try another request.")
      : error
        ? t("I couldn't finish that search. Try another request.")
        : chatQuestion);

  return (
    <main id="home" className="home-page">
      <section
        className="discovery-composer"
        ref={searchComposerRef}
        aria-labelledby="discovery-heading"
      >
        <p className="eyebrow">{t("Conversational discovery")}</p>
        <h1 id="discovery-heading">{t("What are you in the mood for?")}</h1>
        <p>
          {t(
            "Describe a feeling, actor, era or the people you are watching with.",
          )}
        </p>
        <form className="composer-form" onSubmit={submit}>
          {!optimizeThemePerformance && (
            <>
              <WinterSearchIce />
              <canvas className="theme-search-splash" aria-hidden="true" />
            </>
          )}
          <label className="sr-only" htmlFor="discovery-query">
            {t("Ask StreamerAI for a movie or series")}
          </label>
          <textarea
            id="discovery-query"
            rows={1}
            value={query}
            readOnly={planning}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (!isSearching && !isStopping)
                  event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder={t("Try “an autumn movie with Sandra Bullock”")}
          />
          <div className="composer-actions">
            <VoiceSearch
              api={api}
              profileId={profileId}
              disabled={isSearching || isStopping}
              onTranscript={(text) => {
                setQuery(text);
                void submit(null, text);
              }}
            />
            <button
              className={`composer-submit${isSearching ? " is-searching" : ""}${isStopping ? " is-stopping" : ""}`}
              type={isSearching ? "button" : "submit"}
              onClick={isSearching ? stopSearch : undefined}
              disabled={isStopping || (!isSearching && query.trim().length < 2)}
              aria-label={
                isStopping
                  ? t("Stopping search")
                  : isSearching
                    ? t("Stop search")
                    : t("Find something")
              }
            >
              <span
                className="composer-submit__label"
                aria-hidden={isSearching}
              >
                <span className="composer-submit__enter" aria-hidden="true">
                  <Icon name="enter" size={22} />
                </span>
              </span>
              <span className="composer-submit__stop" aria-hidden="true" />
              <span className="composer-submit__gleam" aria-hidden="true" />
            </button>
          </div>
        </form>
        {pendingQuestion ? (
          <DiscoveryQuestion
            pending={pendingQuestion}
            locale={locale}
            onEdit={() => void stopSearch()}
          />
        ) : (
          !planning && (
            <div className="prompt-examples" aria-label={t("Example searches")}>
              {[
                t("A clever mystery for tonight"),
                t("A warm 90s comedy"),
                t("A complete sci-fi series"),
              ].map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setQuery(example)}
                >
                  {example}
                </button>
              ))}
            </div>
          )
        )}
      </section>

      {isSearching && !pendingQuestion && (
        <>
          <section
            className="pipeline"
            aria-live="polite"
            aria-label={t("Discovery progress")}
          >
            <span className="pipeline__dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="pipeline__message">
              {planning
                ? locale === "cs"
                  ? "Zjišťuji, co hledáš…"
                  : locale === "de"
                    ? "Ich prüfe deine Anfrage…"
                    : t("Checking what you’re looking for…")
                : isStopping
                  ? t("Stopping search…")
                  : isWakingAgent
                    ? t("Waking up StreamerAI…")
                    : t(searchMessages[searchMessageIndex]!)}
            </span>
          </section>
          {isWakingAgent && (
            <p className="agent-wake-notice" role="status">
              <span className="agent-wake-notice__spark" aria-hidden="true">
                ✦
              </span>
              {wakeMessage}
            </p>
          )}
        </>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      {result && !isSearching && !chatSearching && displayGroups?.bestMatch && (
        <p className="best-suggestion-intro">
          {t("Best suggestion for")} <span>“{primaryQuery}”</span>
        </p>
      )}
      {(result || (isSearching && !planning)) && (
        <section
          className="discovery-results"
          aria-labelledby="results-heading"
        >
          <div className="section-heading">
            <div>
              <p className="eyebrow">
                {!result
                  ? t("Searching for your matches")
                  : resultPhase === "quick"
                    ? isSearching
                      ? t("Quick suggestions · deep search running")
                      : t("Quick suggestions")
                    : t("StreamerAI answer")}
              </p>
              <h2 id="results-heading" ref={resultsHeadingRef} tabIndex={-1}>
                {result?.stage === "needs-input"
                  ? t("A question before I recommend")
                  : t("A considered shortlist")}
              </h2>
            </div>
            {result?.reply && <p>{result.reply}</p>}
          </div>
          {result?.warnings.map((warning) => (
            <p className="preview-notice" key={warning}>
              <Icon name="warning" />
              {warning}
            </p>
          ))}
          {displayGroups?.bestMatch && (
            <TitleCard
              item={displayGroups.bestMatch.title}
              episode={displayGroups.bestMatch.episode}
              episodeTitle={displayGroups.bestMatch.episodeTitle}
              episodeSynopsis={displayGroups.bestMatch.episodeSynopsis}
              preferences={playbackPreferences}
              onOpen={onOpenTitle}
              onDownloadSeries={onDownloadSeries}
              reason={displayGroups.bestMatch.reason}
              hero
              onPlay={play}
              onPriority={togglePriority}
              playbackCheck={playbackChecks.stateFor(
                displayGroups.bestMatch.title,
                displayGroups.bestMatch.episode,
              )}
              onAdd={add}
              playbackEnabled={resultMode === "live"}
              pendingAction={pendingFor(displayGroups.bestMatch.title)}
            />
          )}
          {!displayGroups?.bestMatch && isSearching && (
            <div className="shortlist-placeholder" role="status">
              <div className="shortlist-placeholder__art" aria-hidden="true" />
              <div
                className="shortlist-placeholder__content"
                aria-hidden="true"
              >
                <span className="shortlist-placeholder__line shortlist-placeholder__line--eyebrow" />
                <span className="shortlist-placeholder__line shortlist-placeholder__line--title" />
                <span className="shortlist-placeholder__line shortlist-placeholder__line--title-short" />
                <span className="shortlist-placeholder__line shortlist-placeholder__line--description" />
                <span className="shortlist-placeholder__line shortlist-placeholder__line--description-short" />
                <span className="shortlist-placeholder__line shortlist-placeholder__line--button" />
              </div>
              <span className="sr-only">{t("Finding your best match…")}</span>
            </div>
          )}
          {visibleCandidates.length > 0 && (
            <div
              className="shortlist-alternatives"
              role="group"
              aria-label={t("More matches")}
            >
              {visibleCandidates.map(
                ({ title, reason, episode, episodeTitle, episodeSynopsis }) => (
                  <TitleCard
                    key={title.id}
                    item={title}
                    episode={episode}
                    episodeTitle={episodeTitle}
                    episodeSynopsis={episodeSynopsis}
                    preferences={playbackPreferences}
                    onOpen={onOpenTitle}
                    onDownloadSeries={onDownloadSeries}
                    reason={reason}
                    onPlay={play}
                    onPriority={togglePriority}
                    playbackCheck={playbackChecks.stateFor(title, episode)}
                    onAdd={add}
                    playbackEnabled={resultMode === "live"}
                    pendingAction={pendingFor(title)}
                  />
                ),
              )}
            </div>
          )}
          {result && candidates.length > visibleCandidateCount && (
            <div className="shortlist-more">
              <button
                className="button button--secondary"
                type="button"
                onClick={() => setVisibleCandidateCount((count) => count + 3)}
              >
                {t("Show More")}
              </button>
            </div>
          )}
          {result &&
            !isSearching &&
            !chatSearching &&
            candidates.length <= visibleCandidateCount &&
            result.stage === "completed" && (
              <p className="shortlist-end">
                {t("Sorry, there are no more suggestions for this search.")}
              </p>
            )}
        </section>
      )}

      {feed?.mode === "preview" && (
        <p className="preview-notice">
          <Icon name="info" />
          {t(
            "Preview data is active. Live metadata, ratings and availability replace it after provider setup.",
          )}
        </p>
      )}
      {isLoadingFeed && (
        <p className="empty-inline" role="status">
          <Icon name="loading" />
          {t("Loading your Home sections…")}
        </p>
      )}
      <div className="home-sections">
        {feed?.sections.map((section) => (
          <section
            id={section.id}
            className="home-section"
            key={section.id}
            aria-labelledby={`${section.id}-heading`}
          >
            <div className="section-heading section-heading--row">
              <div>
                <p className="eyebrow">{t(section.subtitle)}</p>
                <h2 id={`${section.id}-heading`}>{t(section.title)}</h2>
              </div>
              <span className={`freshness freshness--${section.freshness}`}>
                {section.freshness}
              </span>
            </div>
            {section.items.length > 0 ? (
              <div className="title-row">
                {section.items.map((item) => (
                  <TitleCard
                    key={item.id}
                    item={item}
                    preferences={playbackPreferences}
                    onOpen={onOpenTitle}
                    onDownloadSeries={onDownloadSeries}
                    onPlay={play}
                    onPriority={togglePriority}
                    playbackCheck={playbackChecks.stateFor(item)}
                    onAdd={add}
                    playbackEnabled={feed.mode === "live"}
                    pendingAction={pendingFor(item)}
                  />
                ))}
              </div>
            ) : (
              <p className="empty-inline">
                <Icon name="clock" />
                {t(
                  "Nothing here yet. Start a title and it will appear automatically.",
                )}
              </p>
            )}
          </section>
        ))}
      </div>
      {primaryQuery && !planning && (
        <aside
          className={`discovery-chat${chatOpen && !showSearchOrb ? " is-open" : ""}${showSearchOrb || (chatSearching && !chatOpen) ? " is-orb" : ""}`}
          aria-label={t("StreamerAI chat")}
        >
          {chatOpen && !showSearchOrb ? (
            <div className="discovery-chat__panel" id="discovery-chat-panel">
              <div className="discovery-chat__header">
                <div>
                  <span className="discovery-chat__eyebrow">
                    {t("CURRENT SEARCH")}
                  </span>
                  <h2>{t("Chat with StreamerAI")}</h2>
                </div>
                <button
                  type="button"
                  className="discovery-chat__close close-icon-button"
                  aria-label={t("Close chat")}
                  onClick={() => setChatOpen(false)}
                >
                  <Icon name="close" size={22} />
                </button>
              </div>
              <ol
                className="discovery-chat__messages"
                ref={chatLogRef}
                aria-label={t("Discovery conversation")}
              >
                {turns.length === 0 && (
                  <li className="conversation-turn conversation-turn--user">
                    <span>{t("You")}</span>
                    <p>{primaryQuery}</p>
                  </li>
                )}
                {turns.map((turn) => (
                  <li
                    key={turn.id}
                    className={`conversation-turn conversation-turn--${turn.role}`}
                  >
                    <span>
                      {turn.role === "user" ? t("You") : "StreamerAI"}
                    </span>
                    <p>{turn.text}</p>
                  </li>
                ))}
                {!result && (
                  <li className="conversation-turn conversation-turn--assistant">
                    <span>StreamerAI</span>
                    <p>{chatSummary}</p>
                  </li>
                )}
                {chatSearching && (
                  <>
                    <li className="conversation-turn conversation-turn--user">
                      <span>{t("You")}</span>
                      <p>{chatPendingMessage}</p>
                    </li>
                    <li
                      className="conversation-turn conversation-turn--assistant"
                      role="status"
                    >
                      <span>StreamerAI</span>
                      <p className="discovery-chat__typing">
                        <span
                          className="discovery-chat__mark discovery-chat__mark--inline is-searching"
                          aria-hidden="true"
                        >
                          <span className="discovery-chat__mark-star">✦</span>
                          <span className="discovery-chat__orbit">
                            <i />
                            <i />
                            <i />
                            <i />
                          </span>
                        </span>
                        {t("Rethinking your picks")}
                        <span
                          className="discovery-chat__typing-dots"
                          aria-hidden="true"
                        >
                          …
                        </span>
                      </p>
                    </li>
                  </>
                )}
              </ol>
              {chatError && (
                <p className="discovery-chat__error" role="alert">
                  {chatError}
                </p>
              )}
              {chatNotice && (
                <p className="discovery-chat__notice" role="status">
                  {chatNotice}
                </p>
              )}
              <form className="discovery-chat__form" onSubmit={submitChat}>
                <label className="sr-only" htmlFor="discovery-chat-input">
                  {t("Reply to StreamerAI")}
                </label>
                <textarea
                  id="discovery-chat-input"
                  rows={2}
                  value={chatDraft}
                  onChange={(event) => setChatDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      if (!chatSearching)
                        event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder={t("Tell me what to change…")}
                />
                <button
                  type={chatSearching ? "button" : "submit"}
                  className={chatSearching ? "is-stop" : undefined}
                  aria-label={
                    chatSearching ? t("Stop reply search") : undefined
                  }
                  onClick={
                    chatSearching ? () => void stopChatSearch() : undefined
                  }
                  disabled={
                    chatSearching ? isChatStopping : chatDraft.trim().length < 2
                  }
                >
                  {chatSearching
                    ? isChatStopping
                      ? t("Stopping…")
                      : t("Stop")
                    : t("Send")}
                </button>
              </form>
            </div>
          ) : (
            <div
              className={`discovery-chat__collapsed${showSearchOrb || chatSearching ? " is-searching" : ""}`}
            >
              <button
                type="button"
                className="discovery-chat__bubble"
                aria-expanded={showSearchOrb ? undefined : false}
                aria-label={
                  showSearchOrb || chatSearching
                    ? t("StreamerAI is searching")
                    : undefined
                }
                disabled={showSearchOrb}
                onClick={() => setChatOpen(true)}
              >
                <span
                  className={`discovery-chat__mark${showSleepTrail ? " is-dozing" : chatSearching || showSearchOrb ? " is-searching" : ""}`}
                  aria-hidden="true"
                >
                  <span className="discovery-chat__mark-star">✦</span>
                  {showSleepTrail && (
                    <span className="discovery-chat__sleep">
                      <span>z</span>
                      <span>z</span>
                      <span>z</span>
                    </span>
                  )}
                  <span className="discovery-chat__orbit">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
                <span
                  className="discovery-chat__bubble-copy"
                  aria-hidden={showSearchOrb || chatSearching}
                >
                  <strong>StreamerAI</strong>
                  <small>
                    {chatSearching ? t("Rethinking your picks…") : chatSummary}
                  </small>
                </span>
                <span
                  className="discovery-chat__bubble-arrow"
                  aria-hidden={showSearchOrb || chatSearching}
                >
                  <Icon name="arrow" size={22} />
                </span>
              </button>
              <form
                className="discovery-chat__quick-reply"
                onSubmit={(event) => void submitChat(event, true)}
              >
                {!showSearchOrb && (
                  <div className="discovery-chat__quick-field">
                    <label
                      className="sr-only"
                      htmlFor="discovery-chat-quick-input"
                    >
                      {t("Quick reply to StreamerAI")}
                    </label>
                    <input
                      id="discovery-chat-quick-input"
                      type="text"
                      value={chatDraft}
                      onChange={(event) => setChatDraft(event.target.value)}
                      placeholder={
                        result
                          ? t("What would you change?")
                          : t("Try another search")
                      }
                    />
                    <button
                      type="submit"
                      aria-label={t("Send quick reply")}
                      disabled={chatSearching || chatDraft.trim().length < 2}
                    >
                      ↑
                    </button>
                  </div>
                )}
                {chatError && (
                  <p className="discovery-chat__error" role="alert">
                    {chatError}
                  </p>
                )}
              </form>
              {showSearchOrb && (
                <span className="sr-only" role="status">
                  {t("StreamerAI is finding your matches.")}
                </span>
              )}
            </div>
          )}
        </aside>
      )}
    </main>
  );
}

function markInLibrary(
  result: DiscoveryUiResponse,
  titleId: string,
): DiscoveryUiResponse {
  const update = <T extends { title: CatalogTitle }>(item: T): T =>
    item.title.id === titleId
      ? { ...item, title: { ...item.title, inLibrary: true } }
      : item;
  return {
    ...result,
    bestMatch: result.bestMatch ? update(result.bestMatch) : null,
    available: result.available.map(update),
    unavailable: result.unavailable.map(update),
    unverified: result.unverified.map(update),
  };
}

function discoveryTitles(result: DiscoveryUiResponse): CatalogTitle[] {
  const titles = [
    ...(result.bestMatch ? [result.bestMatch.title] : []),
    ...result.available.map((item) => item.title),
    ...result.unavailable.map((item) => item.title),
    ...result.unverified.map((item) => item.title),
  ];
  return [...new Map(titles.map((title) => [title.id, title])).values()];
}
