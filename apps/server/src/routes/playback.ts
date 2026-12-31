import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { usableExternalSubtitle } from "@streamer-ai/contracts";
import { SavedTranslation } from "../services/saved-translations.js";
import type { SavedTranscriptions } from "../services/saved-transcriptions.js";
import type { SubtitleTranscriber } from "../services/subtitle-transcription.js";
import type { SubtitleTranslationHarness } from "../services/subtitle-translation.js";
import type { FastifyInstance, FastifyReply } from "fastify";
import { fileURLToPath } from "node:url";
import type {
  ExternalSubtitleTrack,
  MediaLanguage,
  SubtitleWindow,
  SubtitleCue,
  TranscriptionEvent,
} from "@streamer-ai/contracts";
import { PlaybackMediaError } from "../services/playback-media-engine.js";
import {
  SubtitleService,
  SubtitleServiceError,
} from "../services/subtitle-service.js";
import type {
  PlaybackMediaEngine,
  PlaybackMediaInfo,
} from "../services/playback-media-engine.js";
import type {
  PlaybackTicketRecord,
  PlaybackTicketStore,
} from "../services/playback-ticket-store.js";
import { validatePlaybackSourceUrl } from "../services/playback-ticket-store.js";
import type { StreamerCore } from "../services/streamer-core.js";
import type { MultiSourceExternalSubtitleService } from "../services/multi-source-subtitle-service.js";
import {
  legacyMediaPlayback,
  type ExternalSubtitleSource,
  type MediaPlaybackLookup,
} from "../integrations/media-playback.js";
export type { ExternalSubtitleSource } from "../integrations/media-playback.js";

function safeFailure(error: unknown) {
  return error instanceof PlaybackMediaError
    ? { failureCode: error.failureCode, exitCode: error.exitCode }
    : { failureCode: "UNEXPECTED_MEDIA_FAILURE" };
}

type Progress = Extract<TranscriptionEvent, { type: "progress" }>;
function transcriptKey(index: number, events: Progress[]) {
  return (
    "transcribed:" +
    index +
    ":" +
    createHash("sha256").update(JSON.stringify(events)).digest("hex")
  );
}
function timedCues(event: Progress) {
  return event.cues.map((cue) => ({
    startMs: Math.round(cue.start * 1000),
    endMs: Math.round(cue.end * 1000),
    text: cue.text,
  }));
}

export function registerPlaybackRoutes(
  app: FastifyInstance,
  ticketStore: PlaybackTicketStore,
  core: StreamerCore,
  mediaEngine: PlaybackMediaEngine,
  refreshSource: (ticket: PlaybackTicketRecord) => Promise<string>,
  playback?: MediaPlaybackLookup | ExternalSubtitleSource,
  multiSourceSubtitles?: MultiSourceExternalSubtitleService,
  translator?: SubtitleTranslationHarness,
  transcriber?: SubtitleTranscriber,
  transcripts?: SavedTranscriptions,
  translationDirectory?: string,
): void {
  const playbackFor =
    typeof playback === "function" ? playback : legacyMediaPlayback(playback);
  const mediaInfo = new Map<string, Promise<PlaybackMediaInfo>>();
  const thumbnails = new Map<string, Buffer>();
  const thumbnailJobs = new Map<string, Promise<Buffer>>();
  const subtitleService = new SubtitleService();
  const externalTracks = new Map<string, Promise<ExternalSubtitleTrack[]>>();
  const externalAbort = new Map<string, AbortController>();
  let activeMedia: { grantId: string; stop: () => void } | null = null;
  let transcriptionOffer:
    | {
        grantId: string;
        audio: PlaybackMediaInfo["audioTracks"];
        saved: Set<number>;
        info: PlaybackMediaInfo;
      }
    | undefined;
  let transcriptSource:
    | { grantId: string; id: string; cues: SubtitleCue[]; durationMs: number }
    | undefined;
  let activeTranscription: AbortController | undefined;
  let translationGrant: string | undefined;
  const translations = new Map<string, SavedTranslation>();
  app.addHook("preClose", async () => {
    activeTranscription?.abort();
    await transcriber?.close();
  });
  const unsubscribeRevocation = ticketStore.onRevoke?.(() => {
    transcriptionOffer = undefined;
    transcriptSource = undefined;
    translations.clear();
    activeTranscription?.abort();
    translator?.reset();
    activeMedia?.stop();
    activeMedia = null;
    for (const controller of externalAbort.values()) controller.abort();
  });
  const sources = new Map<string, { url: string; validUntil: number }>();
  const sourceFor = async (
    ticket: PlaybackTicketRecord,
    forceRefresh = false,
  ) => {
    const cached = sources.get(ticket.grantId);
    if (!forceRefresh && cached && cached.validUntil > Date.now())
      return cached.url;
    const url = validatePlaybackSourceUrl(
      cached !== undefined || forceRefresh
        ? await refreshSource(ticket)
        : ticket.directUrl,
      ticket.providerId,
    );
    const engineSource =
      (ticket.providerId === "local-files" ||
        ticket.providerId === "downloaded") &&
      url.startsWith("file:")
        ? fileURLToPath(url)
        : url;
    sources.clear();
    // Third-party adapters may issue URLs with very short lifetimes. Their
    // refresh method is called on each subsequent media request.
    sources.set(ticket.grantId, {
      url: engineSource,
      validUntil:
        Date.now() + (playbackFor(ticket.providerId)?.sourceCacheMs ?? 0),
    });
    return engineSource;
  };
  app.addHook("onClose", async () => {
    unsubscribeRevocation?.();
    activeMedia?.stop();
    for (const controller of externalAbort.values()) controller.abort();
    translator?.reset();
    subtitleService.close();
  });
  const externalFor = (
    ticket: PlaybackTicketRecord,
    desired?: MediaLanguage,
  ) => {
    const externalSubtitleSource = playbackFor(
      ticket.providerId,
    )?.siblingSubtitles;
    if (
      !multiSourceSubtitles &&
      (!ticket.sourceFilename || !externalSubtitleSource)
    )
      return Promise.resolve([]);
    const cached = externalTracks.get(ticket.grantId);
    if (cached) return cached;
    for (const controller of externalAbort.values()) controller.abort();
    externalAbort.clear();
    externalTracks.clear();
    const controller = new AbortController();
    const job = (
      multiSourceSubtitles
        ? multiSourceSubtitles.discover(ticket, controller.signal, desired)
        : externalSubtitleSource!.discover(
            ticket.variantId,
            ticket.sourceFilename!,
            controller.signal,
            ticket.profileId,
          )
    ).catch(() => {
      externalTracks.delete(ticket.grantId);
      externalAbort.delete(ticket.grantId);
      app.log.warn(
        { code: "PLAYBACK_EXTERNAL_SUBTITLE_DISCOVERY_FAILED" },
        "External subtitle discovery unavailable",
      );
      return [] as ExternalSubtitleTrack[];
    });
    externalAbort.set(ticket.grantId, controller);
    externalTracks.set(ticket.grantId, job);
    return job;
  };
  const subtitleMediaIdentity = (ticket: PlaybackTicketRecord) =>
    `${ticket.providerId}:${ticket.variantId}:${ticket.sourceSizeBytes ?? "unknown"}:${ticket.grantId}`;
  const infoFor = (grantId: string, sourceUrl: string) => {
    const cached = mediaInfo.get(grantId);
    if (cached) return cached;
    mediaInfo.clear();
    const promise = mediaEngine.probe(sourceUrl).catch((error: unknown) => {
      mediaInfo.delete(grantId);
      throw error;
    });
    mediaInfo.set(grantId, promise);
    return promise;
  };
  const errorResponse = {
    error: {
      code: "PLAYBACK_MEDIA_UNAVAILABLE",
      message: "The video could not be prepared for playback.",
    },
  };
  const expiredResponse = {
    error: {
      code: "PLAYBACK_GRANT_EXPIRED",
      message: "The playback grant is missing or expired.",
    },
  };
  const paramsSchema = {
    type: "object",
    required: ["grantId"],
    additionalProperties: false,
    properties: {
      grantId: {
        type: "string",
        minLength: 1,
        maxLength: 160,
        pattern: "^[A-Za-z0-9_-]+$",
      },
    },
  } as const;

  app.get(
    "/api/v1/playback/grants/:grantId/manifest",
    {
      schema: {
        params: paramsSchema,
        querystring: {
          type: "object",
          properties: {
            audioStreamIndex: { type: "integer", minimum: 0 },
            subtitles: { type: "string", enum: ["manual"] },
          },
        },
      },
    },
    async (request, reply) => {
      const { grantId } = request.params as { grantId: string };
      const { audioStreamIndex, subtitles } = request.query as {
        audioStreamIndex?: number;
        subtitles?: "manual";
      };
      const ticket = ticketStore.get(grantId);
      if (!ticket) return reply.code(404).send(expiredResponse);
      let phase = "source";
      try {
        let probe =
          subtitles || audioStreamIndex !== undefined
            ? mediaInfo.get(grantId)
            : undefined;
        if (!probe) {
          const sourceUrl = await sourceFor(ticket);
          probe = infoFor(grantId, sourceUrl);
        }
        phase = "probe";
        const info = await probe;
        if (!ticketStore.get(grantId))
          return reply.code(404).send(expiredResponse);
        if (
          audioStreamIndex !== undefined &&
          !info.audioTracks.some(
            (track) => track.streamIndex === audioStreamIndex,
          )
        )
          return reply.code(400).send({
            error: {
              code: "INVALID_AUDIO_TRACK",
              message: "Unknown audio stream.",
            },
          });
        phase = "discovery";
        const manifest: PlaybackMediaInfo = {
          ...info,
          seekable: ticket.supportsHttpRange ?? info.seekable ?? null,
          sourceSizeBytes: ticket.sourceSizeBytes ?? null,
          sourceVersion: playbackFor(ticket.providerId)?.variantIsSourceVersion
            ? ticket.variantId
            : null,
        };
        const preferences = multiSourceSubtitles?.subtitlePreferences(
          ticket,
          manifest,
          audioStreamIndex,
        );
        const desired = preferences?.desired;
        const manualLookup = subtitles === "manual";
        const lookup =
          manualLookup || multiSourceSubtitles?.automatic() !== false;
        const existing = lookup ? await externalFor(ticket, desired) : [];
        const discovery = !lookup
          ? {
              externalSubtitleTracks: existing,
              subtitleLookup: "audio-and-manual" as const,
            }
          : multiSourceSubtitles
            ? await multiSourceSubtitles.findMissing(
                ticket,
                existing,
                desired,
                manualLookup,
                externalAbort.get(grantId)?.signal,
              )
            : { externalSubtitleTracks: existing };
        if (!ticketStore.get(grantId))
          return reply.code(404).send(expiredResponse);
        request.log.info(
          {
            code: "PLAYBACK_MANIFEST_READY",
            audioTrackCount: info.audioTracks.length,
            subtitleTrackCount: info.subtitleTracks.length,
            externalSubtitleTrackCount: discovery.externalSubtitleTracks.length,
          },
          "Playback media inspected",
        );
        const result = { ...manifest, ...discovery };
        const setup = transcriber?.status();
        const saved = new Set(
          await transcripts?.available(ticket, info.audioTracks),
        );
        if (!ticketStore.get(grantId))
          return reply.code(404).send(expiredResponse);
        if (transcriptionOffer?.grantId !== grantId)
          activeTranscription?.abort();
        const missing =
          setup?.supported &&
          info.audioTracks.length > 0 &&
          !info.hasNonTextSubtitles &&
          info.subtitleTracks.length === 0 &&
          discovery.externalSubtitleTracks.length === 0;
        const offeredAudio =
          missing && setup?.ready
            ? info.audioTracks
            : info.audioTracks.filter((track) => saved.has(track.streamIndex));
        transcriptionOffer = offeredAudio.length
          ? { grantId, audio: offeredAudio, saved, info: result }
          : undefined;
        const target = desired ?? preferences?.manualTarget;
        const durationMs = Math.ceil((info.durationSeconds ?? 0) * 1000);
        const persist =
          !!translationDirectory && durationMs > 0 && durationMs <= 86_400_000;
        const audio = offeredAudio.find(
          (track) =>
            track.streamIndex === preferences?.audioIndex &&
            saved.has(track.streamIndex),
        );
        let transcriptId: string | undefined;
        if (
          audio &&
          target &&
          transcripts &&
          translator &&
          transcriptSource?.grantId === grantId &&
          transcriptSource.id.startsWith(`transcribed:${audio.streamIndex}:`)
        ) {
          transcriptId = transcriptSource.id;
        } else if (audio && target && transcripts && translator) {
          const events = await transcripts
            .read(ticket, audio)
            .catch(() => null);
          if (!ticketStore.get(grantId))
            return reply.code(404).send(expiredResponse);
          if (events) {
            transcriptId = transcriptKey(audio.streamIndex, events);
            const cues = events.flatMap(timedCues);
            transcriptSource = { grantId, id: transcriptId, cues, durationMs };
          }
        }
        const translation =
          translator?.offer(
            ticket,
            result,
            desired,
            preferences?.audioLanguage,
            preferences?.manualTarget,
            persist,
            transcriptId,
          ) ?? {};
        if (
          persist &&
          translationDirectory &&
          target &&
          !discovery.externalSubtitleTracks.some((track) =>
            usableExternalSubtitle(track, target),
          )
        ) {
          if (translationGrant !== grantId) {
            translations.clear();
            translationGrant = grantId;
          }
          const plan = translation.subtitleTranslation;
          let file = translations.get(target);
          if (
            !file ||
            file.transcriptId !== transcriptId ||
            (!file.saved && plan && !file.accepts(plan))
          ) {
            file = new SavedTranslation(
              translationDirectory,
              ticket,
              target,
              durationMs,
              transcriptId,
            );
            const sourceId = plan?.trackId.startsWith("external:")
              ? (multiSourceSubtitles?.translationSourceId(
                  grantId,
                  plan.trackId.slice(9),
                ) ?? plan.trackId)
              : plan?.trackId;
            await file.open(plan, sourceId);
            if (!ticketStore.get(grantId))
              return reply.code(404).send(expiredResponse);
            translations.set(target, file);
          }
          if (file.saved) {
            translation.subtitleTranslation = {
              trackId: "saved",
              storage: "saved",
              from: file.saved.from,
              to: target,
              ...(!desired ? { manualOnly: true } : {}),
            };
          } else if (plan) {
            const completedStarts = file.completedStarts();
            if (completedStarts.length)
              translation.subtitleTranslation = { ...plan, completedStarts };
          }
        }
        return reply.header("cache-control", "no-store, private").send({
          ...result,
          ...translation,
          ...(saved.size ? { savedTranscriptions: [...saved] } : {}),
          ...(missing || (saved.size && setup?.ready)
            ? { transcription: setup?.ready ? "ready" : "setup" }
            : {}),
        });
      } catch (error) {
        request.log.error(
          { code: "PLAYBACK_MANIFEST_FAILED", phase, ...safeFailure(error) },
          "Playback media inspection failed",
        );
        return reply.code(502).send(errorResponse);
      }
    },
  );

  app.get(
    "/api/v1/playback/grants/:grantId/subtitles/translated/:target",
    async (request, reply) => {
      const { grantId, target } = request.params as {
        grantId: string;
        target: string;
      };
      const saved = translations.get(target)?.saved;
      if (!saved || grantId !== translationGrant || !ticketStore.get(grantId))
        return reply.code(404).send(errorResponse);
      return reply
        .header("cache-control", "no-store, private")
        .send(saved.cues);
    },
  );

  if (transcriber) {
    app.post(
      "/api/v1/playback/grants/:grantId/subtitles/transcribe",
      {
        schema: {
          params: paramsSchema,
          body: {
            type: "object",
            additionalProperties: false,
            required: ["audioStreamIndex"],
            properties: {
              audioStreamIndex: { type: "integer", minimum: 0 },
              mode: { type: "string", enum: ["saved", "regenerate"] },
            },
          },
        },
      },
      async (request, reply) => {
        const { grantId } = request.params as { grantId: string };
        const { audioStreamIndex, mode } = request.body as {
          audioStreamIndex: number;
          mode?: "saved" | "regenerate";
        };
        const ticket = ticketStore.get(grantId);
        if (!ticket) return reply.code(404).send(expiredResponse);
        const audio =
          transcriptionOffer?.grantId === grantId
            ? transcriptionOffer.audio.find(
                (track) => track.streamIndex === audioStreamIndex,
              )
            : undefined;
        const reuse =
          mode !== "regenerate" &&
          (mode === "saved" || transcriptionOffer?.saved.has(audioStreamIndex));
        if (!audio || (reuse ? !transcripts : !transcriber.status().ready))
          return reply.code(409).send(errorResponse);
        if (activeTranscription && !activeTranscription.signal.aborted)
          return reply.code(429).send(errorResponse);
        const info = transcriptionOffer!.info;
        const target =
          !reuse &&
          multiSourceSubtitles?.subtitlePreferences(
            ticket,
            info,
            audioStreamIndex,
          )?.desired;
        const plan =
          target && translator
            ? translator.transcriptionPlan(ticket, info, target, audio)
            : undefined;
        const controller = new AbortController();
        activeTranscription = controller;
        const abort = () => controller.abort();
        reply.raw.once("close", abort);
        const chunks = async function* () {
          let timer = setTimeout(abort, 180000);
          try {
            if (reuse && transcripts) {
              const stored = await transcripts.read(ticket, audio);
              for (const event of stored) {
                if (controller.signal.aborted || !ticketStore.get(grantId))
                  return;
                yield JSON.stringify(event) + "\n";
              }
              yield '{"type":"complete"}\n';
              return;
            }
            const progress: Progress[] = [];
            const translated: SubtitleCue[] = [];
            let failed = false;
            let count = 0;
            const source = await sourceFor(ticket);
            if (controller.signal.aborted || !ticketStore.get(grantId))
              throw new Error("Playback ended");
            for await (const event of transcriber.transcribe(
              source,
              audio,
              controller.signal,
            )) {
              if (controller.signal.aborted || !ticketStore.get(grantId))
                throw new Error("Playback ended");
              clearTimeout(timer);
              timer = setTimeout(abort, 180000);
              if (event.type === "progress") {
                count += event.cues.length;
                if (count > 100_000) throw Error("Oversized transcription");
                progress.push(event);
                yield JSON.stringify(event) + "\n";
                // Whisper runs in its own process. Stream translations without
                // waiting for its next (up to two minutes of audio) result.
                if (translator && plan && !failed) {
                  const lines = timedCues(event);
                  for (let i = 0; i < lines.length; i += 16) {
                    const cues = lines.slice(i, i + 16);
                    const batch = await translator
                      .translate(
                        ticket,
                        {
                          trackId: plan.trackId,
                          startMs: cues[0]!.startMs,
                          endMs: cues.at(-1)!.endMs,
                          cues,
                        },
                        plan.to,
                        controller.signal,
                        plan.agent,
                      )
                      .catch(() => null);
                    if (controller.signal.aborted || !ticketStore.get(grantId))
                      return;
                    if (!batch) {
                      failed = true;
                      request.log.warn(
                        { code: "TRANSCRIPTION_TRANSLATION_FAILED" },
                        "Continuing with original subtitles",
                      );
                      break;
                    }
                    clearTimeout(timer);
                    timer = setTimeout(abort, 180000);
                    translated.push(...batch.cues);
                    yield JSON.stringify({
                      type: "translation",
                      texts: batch.cues.map((c) => c.text),
                    }) + "\n";
                  }
                }
                continue;
              } else if (event.type === "complete" && count && transcripts) {
                try {
                  await transcripts.save(
                    ticket,
                    audio,
                    progress,
                    controller.signal,
                  );
                  if (transcriptionOffer?.grantId === grantId) {
                    transcriptionOffer.saved.add(audioStreamIndex);
                    if (
                      transcriptSource?.id.startsWith(
                        "transcribed:" + audioStreamIndex + ":",
                      )
                    )
                      transcriptSource = undefined;
                  }
                } catch {
                  if (controller.signal.aborted) return;
                  request.log.warn(
                    { code: "TRANSCRIPTION_SAVE_FAILED" },
                    "Could not save generated subtitles",
                  );
                  yield '{"type":"complete","saved":false}\n';
                  return;
                }
                const durationMs = Math.ceil(
                  (info.durationSeconds ?? 0) * 1000,
                );
                if (
                  plan &&
                  !failed &&
                  translated.length === count &&
                  translationDirectory &&
                  durationMs > 0 &&
                  durationMs <= 86400000
                ) {
                  try {
                    const id = transcriptKey(audioStreamIndex, progress);
                    const file = new SavedTranslation(
                      translationDirectory,
                      ticket,
                      plan.to,
                      durationMs,
                      id,
                    );
                    await file.open({ ...plan, trackId: id }, id);
                    await file.publish(translated, controller.signal);
                    if (translationGrant === grantId)
                      translations.delete(plan.to);
                  } catch {
                    if (controller.signal.aborted) return;
                    request.log.warn(
                      { code: "TRANSCRIPTION_TRANSLATION_SAVE_FAILED" },
                      "Could not save translation",
                    );
                  }
                }
              }
              yield JSON.stringify(event) + "\n";
            }
          } catch {
            yield '{"type":"failed"}\n';
          } finally {
            clearTimeout(timer);
            reply.raw.off("close", abort);
            abort();
            if (activeTranscription === controller)
              activeTranscription = undefined;
          }
        };
        return reply
          .header("cache-control", "no-store, private")
          .header("x-accel-buffering", "no")
          .type("application/x-ndjson")
          .send(Readable.from(chunks()));
      },
    );
  }

  app.post(
    "/api/v1/playback/grants/:grantId/progress",
    {
      schema: {
        params: paramsSchema,
        body: {
          type: "object",
          required: ["progressPercent"],
          additionalProperties: false,
          properties: {
            progressPercent: { type: "number", minimum: 0, maximum: 100 },
            positionSeconds: { type: "number", minimum: 0 },
            durationSeconds: { type: "number", minimum: 0 },
            interruption: { type: "string", enum: ["early-end", "network"] },
          },
        },
      },
    },
    async (request, reply) => {
      const { grantId } = request.params as { grantId: string };
      const ticket = ticketStore.get(grantId);
      if (!ticket) return reply.code(404).send(expiredResponse);
      const {
        progressPercent,
        positionSeconds = 0,
        durationSeconds = 0,
        interruption,
      } = request.body as {
        progressPercent: number;
        positionSeconds?: number;
        durationSeconds?: number;
        interruption?: "early-end" | "network";
      };
      if (!ticket.started && progressPercent !== 0)
        return reply.code(409).send(errorResponse);
      if (interruption)
        request.log.warn(
          {
            code: "PLAYBACK_INTERRUPTED",
            interruption,
            positionSeconds,
            durationSeconds,
          },
          "Player reported an interrupted stream",
        );
      core.recordPlaybackProgress(
        ticket.profileId,
        ticket.titleId,
        progressPercent,
        positionSeconds,
        durationSeconds,
        typeof ticket.seasonNumber === "number" &&
          typeof ticket.episodeNumber === "number"
          ? {
              seasonNumber: ticket.seasonNumber,
              episodeNumber: ticket.episodeNumber,
            }
          : undefined,
      );
      return reply.code(204).send();
    },
  );

  app.get(
    "/api/v1/playback/grants/:grantId/media",
    {
      schema: {
        params: paramsSchema,
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            audio: { type: "string", pattern: "^[0-9]{1,3}$" },
            start: {
              type: "string",
              pattern: "^[0-9]{1,5}(?:\\.[0-9]{1,3})?$",
            },
            refresh: { type: "string", pattern: "^1$" },
          },
        },
      },
    },
    async (request, reply) => {
      const { grantId } = request.params as { grantId: string };
      const ticket = ticketStore.get(grantId);
      if (!ticket) return reply.code(404).send(expiredResponse);
      const query = request.query as {
        audio?: string;
        start?: string;
        refresh?: string;
      };
      const start = Number(query.start ?? "0");
      if (!Number.isFinite(start) || start < 0 || start > 86_400) {
        return reply.code(400).send(errorResponse);
      }
      let phase = "source";
      try {
        const sourceUrl = await sourceFor(ticket, query.refresh === "1");
        phase = "probe";
        const info = await infoFor(grantId, sourceUrl);
        if (info.durationSeconds !== null && start >= info.durationSeconds) {
          return reply.code(400).send(errorResponse);
        }
        const audio =
          query.audio === undefined
            ? (info.audioTracks[0]?.streamIndex ?? null)
            : Number(query.audio);
        if (
          audio !== null &&
          !info.audioTracks.some((track) => track.streamIndex === audio)
        ) {
          return reply.code(400).send(errorResponse);
        }
        phase = "stream";
        activeMedia?.stop();
        const media = mediaEngine.stream(sourceUrl, info, audio, start);
        activeMedia = { grantId, stop: media.stop };
        request.log.info(
          {
            code: "PLAYBACK_STREAM_STARTED",
            audioTrackSelected: audio !== null,
            resumed: start > 0,
            sourceRefreshed: query.refresh === "1",
          },
          "Playback media stream started",
        );
        void media.completion
          ?.then((outcome) => {
            const details = {
              code:
                outcome.status === "failed"
                  ? "PLAYBACK_STREAM_FAILED"
                  : "PLAYBACK_STREAM_FINISHED",
              status: outcome.status,
              exitCode: outcome.exitCode,
              bytes: outcome.bytes,
              timedOut: outcome.timedOut ?? false,
            };
            if (outcome.status === "failed") {
              request.log.error(details, "Playback media stream failed");
            } else {
              request.log.info(details, "Playback media stream finished");
            }
          })
          .catch(() => {
            request.log.warn(
              { code: "PLAYBACK_STREAM_MONITOR_FAILED" },
              "Playback stream status unavailable",
            );
          });
        reply.raw.on("close", () => {
          media.stop();
          if (activeMedia?.stop === media.stop) activeMedia = null;
        });
        if (ticketStore.markStarted(grantId)) {
          core.recordPlaybackStart(
            ticket.profileId,
            ticket.titleId,
            typeof ticket.seasonNumber === "number" &&
              typeof ticket.episodeNumber === "number"
              ? {
                  seasonNumber: ticket.seasonNumber,
                  episodeNumber: ticket.episodeNumber,
                }
              : undefined,
            {
              providerId: ticket.providerId,
              candidateId: ticket.candidateId ?? ticket.variantId,
            },
          );
        }
        return reply
          .header("content-type", "video/mp4")
          .header("cache-control", "no-store, private")
          .header("accept-ranges", "none")
          .header("x-content-type-options", "nosniff")
          .send(media.body);
      } catch (error) {
        request.log.error(
          {
            code: "PLAYBACK_STREAM_SETUP_FAILED",
            phase,
            ...safeFailure(error),
          },
          "Playback stream could not be started",
        );
        return reply.code(502).send(errorResponse);
      }
    },
  );

  app.get(
    "/api/v1/playback/grants/:grantId/thumbnail",
    {
      schema: {
        params: paramsSchema,
        querystring: {
          type: "object",
          required: ["at"],
          additionalProperties: false,
          properties: { at: { type: "string", pattern: "^[0-9]{1,5}$" } },
        },
      },
    },
    async (request, reply) => {
      const { grantId } = request.params as { grantId: string };
      const ticket = ticketStore.get(grantId);
      if (!ticket) return reply.code(404).send(expiredResponse);
      const at = Number((request.query as { at: string }).at);
      if (at > 86_400) return reply.code(400).send(errorResponse);
      let phase = "source";
      try {
        const sourceUrl = await sourceFor(ticket);
        phase = "probe";
        const info = await infoFor(grantId, sourceUrl);
        const position =
          Math.floor(
            Math.min(at, Math.max(0, (info.durationSeconds ?? at) - 0.1)) / 5,
          ) * 5;
        const key = `${grantId}:${position}`;
        let image = thumbnails.get(key);
        if (!image) {
          let job = thumbnailJobs.get(key);
          if (!job) {
            if (thumbnailJobs.size > 0) {
              return reply.code(429).send({
                error: {
                  code: "PLAYBACK_THUMBNAIL_BUSY",
                  message: "A preview image is being prepared.",
                },
              });
            }
            phase = "thumbnail";
            job = mediaEngine.thumbnail(sourceUrl, position).finally(() => {
              thumbnailJobs.delete(key);
            });
            thumbnailJobs.set(key, job);
          }
          image = await job;
          if (image.length === 0) throw new Error("Empty thumbnail.");
          if (thumbnails.size >= 24)
            thumbnails.delete(thumbnails.keys().next().value!);
          thumbnails.set(key, image);
        }
        return reply
          .header("content-type", "image/jpeg")
          .header("cache-control", "no-store, private")
          .send(image);
      } catch (error) {
        request.log.warn(
          { code: "PLAYBACK_THUMBNAIL_FAILED", phase, ...safeFailure(error) },
          "Playback preview image unavailable",
        );
        return reply.code(502).send(errorResponse);
      }
    },
  );

  const sendWindow = async (
    reply: FastifyReply,
    ticket: PlaybackTicketRecord,
    result: SubtitleWindow,
    translate: string | undefined,
    agent: string | undefined,
    signal: AbortSignal,
  ) => {
    if (translate) {
      if (!translator) return reply.code(404).send(errorResponse);
      const file =
        translationGrant === ticket.grantId
          ? translations.get(translate)
          : undefined;
      const store = file?.matches(result, translate, agent) ? file : undefined;
      const cached = store?.cached(result);
      result = await translator.translate(
        ticket,
        result,
        translate,
        signal,
        agent,
        cached,
      );
      if (!ticketStore.get(ticket.grantId))
        return reply.code(404).send(expiredResponse);
      if (store) {
        try {
          if (!cached) await store.record(result, signal);
          reply.header(
            "x-subtitle-translation",
            store.saved ? "saved" : "partial",
          );
        } catch {
          signal.throwIfAborted();
          app.log.warn(
            { code: "TRANSLATION_SAVE_FAILED" },
            "Could not save translated subtitles",
          );
          reply.header("x-subtitle-translation", "unsaved");
        }
        if (!ticketStore.get(ticket.grantId))
          return reply.code(404).send(expiredResponse);
      }
    }
    return reply.header("cache-control", "no-store, private").send(result);
  };
  const subtitleQuerySchema = {
    type: "object",
    required: ["startMs"],
    additionalProperties: false,
    properties: {
      startMs: { type: "string", pattern: "^[0-9]{1,8}$" },
      durationMs: { type: "string", pattern: "^[0-9]{1,6}$" },
      translate: { type: "string", pattern: "^[a-z]{2}$" },
      agent: { type: "string", pattern: "^[a-z0-9-]{1,64}$" },
    },
  } as const;
  const subtitleFailureResponse = (code: string, message: string) => ({
    error: { code, message },
  });
  const subtitleFailure = (
    error: unknown,
    request: { log: typeof app.log },
    phase: string,
  ) => {
    if (
      error instanceof PlaybackMediaError &&
      error.failureCode === "PROCESS_CANCELLED"
    ) {
      return {
        status: 499,
        body: subtitleFailureResponse(
          "SUBTITLE_CANCELLED",
          "Subtitle request cancelled.",
        ),
      };
    }
    const status =
      error instanceof SubtitleServiceError ? error.statusCode : 502;
    request.log.warn(
      { code: "PLAYBACK_SUBTITLE_WINDOW_FAILED", phase, ...safeFailure(error) },
      "Playback subtitle window unavailable",
    );
    return {
      status,
      body: subtitleFailureResponse(
        status === 400
          ? "SUBTITLE_WINDOW_INVALID"
          : status === 429
            ? "SUBTITLE_BUSY"
            : "SUBTITLE_UNAVAILABLE",
        status === 429
          ? "Subtitle processing is busy. Try again shortly."
          : "The selected subtitle window is unavailable.",
      ),
    };
  };

  app.get(
    "/api/v1/playback/grants/:grantId/subtitles/:streamIndex/window",
    {
      schema: {
        params: {
          type: "object",
          required: ["grantId", "streamIndex"],
          additionalProperties: false,
          properties: {
            grantId: paramsSchema.properties.grantId,
            streamIndex: { type: "string", pattern: "^[0-9]{1,3}$" },
          },
        },
        querystring: subtitleQuerySchema,
      },
    },
    async (request, reply) => {
      const { grantId, streamIndex } = request.params as {
        grantId: string;
        streamIndex: string;
      };
      const ticket = ticketStore.get(grantId);
      if (!ticket) return reply.code(404).send(expiredResponse);
      const { startMs, durationMs, translate, agent } = request.query as {
        startMs: string;
        durationMs?: string;
        translate?: string;
        agent?: string;
      };
      const controller = new AbortController();
      const onClose = () => controller.abort();
      reply.raw.on("close", onClose);
      let phase = "source";
      const startedAt = Date.now();
      const cacheHitsBefore = subtitleService.stats.cacheHits;
      try {
        const sourceUrl = await sourceFor(ticket);
        phase = "probe";
        const info = await infoFor(grantId, sourceUrl);
        const index = Number(streamIndex);
        const track = info.subtitleTracks.find(
          (item) => item.streamIndex === index,
        );
        if (!track) {
          return reply.code(404).send(errorResponse);
        }
        if (ticket.supportsHttpRange === false) {
          return reply
            .code(409)
            .send(
              subtitleFailureResponse(
                "SUBTITLE_SOURCE_NOT_SEEKABLE",
                "This source does not support subtitle seeking.",
              ),
            );
        }
        phase = "extract";
        const result = await subtitleService.getEmbeddedWindow({
          mediaIdentity: subtitleMediaIdentity(ticket),
          trackId: `embedded:${index}`,
          sourceUrl,
          streamIndex: index,
          startMs: Number(startMs),
          ...(durationMs ? { durationMs: Number(durationMs) } : {}),
          movieDurationMs:
            info.durationSeconds === null ? null : info.durationSeconds * 1000,
          extract: (url, stream, seek, length, signal, maxCues) =>
            maxCues === undefined
              ? mediaEngine.subtitle(url, stream, seek, length, signal)
              : mediaEngine.subtitle(
                  url,
                  stream,
                  seek,
                  length,
                  signal,
                  maxCues,
                ),
          ...(track.codec === "subrip" &&
          /matroska|webm/.test(info.container ?? "") &&
          mediaEngine.subtitlePacketCount
            ? {
                scanPackets: (
                  url: string,
                  stream: number,
                  seek: number,
                  end: number,
                  signal: AbortSignal,
                ) =>
                  mediaEngine.subtitlePacketCount!(
                    url,
                    stream,
                    seek,
                    end,
                    signal,
                  ),
              }
            : {}),
          signal: controller.signal,
        });
        request.log.info(
          {
            code: "PLAYBACK_SUBTITLE_WINDOW_READY",
            source: "embedded",
            durationMs: Date.now() - startedAt,
            cueCount: result.cues.length,
            cacheHit: subtitleService.stats.cacheHits > cacheHitsBefore,
            cacheBytes: subtitleService.stats.cachedBytes,
          },
          "Playback subtitle window ready",
        );
        if (translate) phase = "translate";
        return await sendWindow(
          reply,
          ticket,
          result,
          translate,
          agent,
          controller.signal,
        );
      } catch (error) {
        const failure = subtitleFailure(error, request, phase);
        return reply.code(failure.status).send(failure.body);
      } finally {
        reply.raw.off("close", onClose);
      }
    },
  );

  app.get(
    "/api/v1/playback/grants/:grantId/subtitles/generated/:id/window",
    { schema: { querystring: subtitleQuerySchema } },
    async (request, reply) => {
      const { grantId, id } = request.params as { grantId: string; id: string };
      const {
        startMs: raw,
        durationMs,
        translate,
        agent,
      } = request.query as {
        startMs: string;
        durationMs?: string;
        translate?: string;
        agent?: string;
      };
      const ticket = ticketStore.get(grantId);
      const source = transcriptSource;
      if (
        !ticket ||
        !source ||
        source.grantId !== grantId ||
        source.id !== id ||
        !translate
      )
        return reply.code(404).send(errorResponse);
      const startMs = Number(raw);
      const endMs = Math.min(startMs + 30000, source.durationMs || Infinity);
      if (
        startMs % 30000 ||
        endMs <= startMs ||
        (durationMs && Number(durationMs) !== 30000)
      )
        return reply.code(400).send(errorResponse);
      const controller = new AbortController();
      const abort = () => controller.abort();
      reply.raw.once("close", abort);
      try {
        return await sendWindow(
          reply,
          ticket,
          {
            trackId: id,
            startMs,
            endMs,
            cues: source.cues.filter(
              (c) => c.endMs > startMs && c.startMs < endMs,
            ),
          },
          translate,
          agent,
          controller.signal,
        );
      } catch (error) {
        const failure = subtitleFailure(error, request, "translate");
        return reply.code(failure.status).send(failure.body);
      } finally {
        reply.raw.off("close", abort);
      }
    },
  );

  app.get(
    "/api/v1/playback/grants/:grantId/subtitles/external/:fileId/window",
    {
      schema: {
        params: {
          type: "object",
          required: ["grantId", "fileId"],
          additionalProperties: false,
          properties: {
            grantId: paramsSchema.properties.grantId,
            fileId: {
              type: "string",
              minLength: 1,
              maxLength: 240,
              pattern: "^[A-Za-z0-9_-]+$",
            },
          },
        },
        querystring: subtitleQuerySchema,
      },
    },
    async (request, reply) => {
      const { grantId, fileId } = request.params as {
        grantId: string;
        fileId: string;
      };
      const ticket = ticketStore.get(grantId);
      const externalSubtitleSource =
        ticket && playbackFor(ticket.providerId)?.siblingSubtitles;
      if (!ticket || (!externalSubtitleSource && !multiSourceSubtitles))
        return reply.code(404).send(expiredResponse);
      const { startMs, durationMs, translate, agent } = request.query as {
        startMs: string;
        durationMs?: string;
        translate?: string;
        agent?: string;
      };
      const controller = new AbortController();
      const onClose = () => controller.abort();
      reply.raw.on("close", onClose);
      let phase = "discovery";
      const startedAt = Date.now();
      const cacheHitsBefore = subtitleService.stats.cacheHits;
      try {
        const candidate = multiSourceSubtitles
          ? await multiSourceSubtitles.trackFor(grantId, fileId)
          : (await externalFor(ticket)).find((item) => item.fileId === fileId);
        if (!candidate) {
          return reply.code(404).send(errorResponse);
        }
        phase = "probe";
        const info = await (mediaInfo.get(grantId) ??
          infoFor(grantId, await sourceFor(ticket)));
        phase = "download";
        const result = await subtitleService.getExternalWindow({
          mediaIdentity: subtitleMediaIdentity(ticket),
          trackId: `external:${fileId}`,
          fileId,
          startMs: Number(startMs),
          ...(durationMs ? { durationMs: Number(durationMs) } : {}),
          movieDurationMs:
            info.durationSeconds === null ? null : info.durationSeconds * 1000,
          load: async (signal) => {
            const loaded = multiSourceSubtitles
              ? await multiSourceSubtitles.load(ticket, candidate, signal)
              : await externalSubtitleSource!.load(
                  fileId,
                  signal,
                  ticket.profileId,
                );
            if (loaded.filename !== candidate.filename) {
              throw new SubtitleServiceError("INVALID_SUBTITLE", 502);
            }
            return loaded;
          },
          signal: controller.signal,
        });
        request.log.info(
          {
            code: "PLAYBACK_SUBTITLE_WINDOW_READY",
            source: "external",
            durationMs: Date.now() - startedAt,
            cueCount: result.cues.length,
            cacheHit: subtitleService.stats.cacheHits > cacheHitsBefore,
            cacheBytes: subtitleService.stats.cachedBytes,
          },
          "Playback subtitle window ready",
        );
        if (translate) phase = "translate";
        return await sendWindow(
          reply,
          ticket,
          result,
          translate,
          agent,
          controller.signal,
        );
      } catch (error) {
        const failure = subtitleFailure(error, request, phase);
        return reply.code(failure.status).send(failure.body);
      } finally {
        reply.raw.off("close", onClose);
      }
    },
  );

  app.delete(
    "/api/v1/playback/grants/:grantId",
    { schema: { params: paramsSchema } },
    async (request, reply) => {
      const { grantId } = request.params as { grantId: string };
      const ticket = ticketStore.get(grantId);
      if (activeMedia?.grantId === grantId) {
        activeMedia.stop();
        activeMedia = null;
      }
      ticketStore.revoke(grantId);
      if (ticket) subtitleService.cancelMedia(subtitleMediaIdentity(ticket));
      sources.delete(grantId);
      mediaInfo.delete(grantId);
      externalAbort.get(grantId)?.abort();
      externalAbort.delete(grantId);
      externalTracks.delete(grantId);
      multiSourceSubtitles?.forget(grantId);
      for (const key of thumbnails.keys()) {
        if (key.startsWith(`${grantId}:`)) thumbnails.delete(key);
      }
      return reply.code(204).send();
    },
  );
}
