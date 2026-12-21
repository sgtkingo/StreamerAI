import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type {
  ProviderContext,
  SubtitleProvider,
  SubtitleSearchRequest,
  SubtitleCandidateRef,
  SubtitleCandidate,
} from "@streamer-ai/contracts";
import { OPENSUBTITLES_SECRET_KEY } from "../stores/account-integrations.js";
import type { IntegrationStateStore } from "../stores/integration-state-store.js";
import { profileSecretKey, type SecretStore } from "../stores/secret-store.js";
import { SERVER_VERSION } from "../version.js";
import { MAX_EXTERNAL_SUBTITLE_BYTES } from "./media-playback.js";
import {
  providerFailureForStatus,
  ProviderRequestError,
} from "./provider-http.js";
import type {
  ProviderFetch,
  ProviderFetchResponse,
} from "./tmdb-api-client.js";

const id = "opensubtitles";
const version = "1.0.0";
const root = "https://api.opensubtitles.com/api/v1/";
const files = z.object({
  language: z.string(),
  release: z.string().nullish(),
  hearing_impaired: z.boolean().optional(),
  foreign_parts_only: z.boolean().optional(),
  machine_translated: z.boolean().optional(),
  ai_translated: z.boolean().optional(),
  feature_details: z.object({
    title: z.string().nullish(),
    parent_title: z.string().nullish(),
    year: z.number().int().nullish(),
    season_number: z.number().int().nullish(),
    episode_number: z.number().int().nullish(),
  }),
  files: z
    .array(
      z.object({
        file_id: z.number().int().positive().safe(),
        file_name: z.string().nullish(),
      }),
    )
    .length(1),
});
function normalized(name: string) {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\.(mkv|mp4|avi|m4v|webm|srt|vtt|ass|ssa)$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function invalid() {
  return new ProviderRequestError(id, "invalid-response", false);
}
async function read(response: ProviderFetchResponse, max: number) {
  const stream = response.body as ReadableStream<Uint8Array> | null | undefined;
  if (
    response.status !== 200 ||
    Number(response.headers?.get("content-length")) > max ||
    !stream?.getReader
  ) {
    await response.body?.cancel();
    if (response.status !== 200)
      throw providerFailureForStatus(id, response.status);
    throw invalid();
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        throw invalid();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!size) throw invalid();
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks),
  );
}

export class OpenSubtitles implements SubtitleProvider {
  private retryAt = 0;
  constructor(
    private readonly request: ProviderFetch,
    private readonly secrets: SecretStore,
    private readonly now: () => Date,
    private readonly lifetime: () => AbortSignal,
  ) {}
  descriptor(): ReturnType<SubtitleProvider["descriptor"]> {
    return {
      id,
      family: "subtitle",
      displayName: "OpenSubtitles",
      connectorVersion: version,
      capabilities: ["movie-search", "episode-search", "srt"],
      supportedLocales: ["cs", "en", "de"],
      setupMode: "api-key",
      credentialFields: [
        {
          id: "token",
          label: "API key",
          input: "password",
          required: true,
          secret: true,
        },
      ],
      canAutoDetect: false,
      supportsRecheck: true,
      supportsDisconnect: true,
      documentationUrl: "https://www.opensubtitles.com/en/consumers",
      privacySummary:
        "Searches by title, episode, year and requested language. Downloads use the account quota.",
    };
  }
  private provenance(confidence: number) {
    return {
      providerId: id,
      connectorVersion: version,
      retrievedAt: this.now().toISOString(),
      confidence,
      validationState: "verified" as const,
      expiresAt: null,
    };
  }
  private async credentials(context: ProviderContext) {
    const key = await this.secrets.get(
      profileSecretKey(
        context.profileId ?? "default",
        OPENSUBTITLES_SECRET_KEY,
      ),
    );
    if (!key) throw new ProviderRequestError(id, "not-configured", false);
    return key;
  }
  private signal(signal?: AbortSignal) {
    return AbortSignal.any([this.lifetime(), ...(signal ? [signal] : [])]);
  }
  private async api(
    key: string,
    signal: AbortSignal,
    operation: URLSearchParams | number,
  ) {
    signal.throwIfAborted();
    if (this.retryAt > this.now().getTime())
      throw providerFailureForStatus(id, 429);
    const download = typeof operation === "number";
    if (!download) operation.sort();
    const response = await this.request(
      root + (download ? "download" : "subtitles?" + operation.toString()),
      {
        method: download ? "POST" : "GET",
        signal,
        redirect: "manual",
        headers: {
          "Api-Key": key,
          "User-Agent": "StreamerAI v" + SERVER_VERSION,
          Accept: "application/json",
          ...(download ? { "Content-Type": "application/json" } : {}),
        },
        ...(download
          ? { body: JSON.stringify({ file_id: operation, sub_format: "srt" }) }
          : {}),
      },
    );
    if (response.status === 429) {
      const delay = Number(response.headers?.get("retry-after"));
      this.retryAt =
        this.now().getTime() +
        1000 *
          (Number.isFinite(delay) && delay > 0 ? Math.min(delay, 3600) : 60);
    }
    return JSON.parse(await read(response, 2 * 1024 * 1024)) as unknown;
  }
  private async verify(key: string, signal: AbortSignal) {
    // The language list is public. Probe authenticated search without consuming a download.
    z.object({ data: z.array(z.unknown()) }).parse(
      await this.api(
        key,
        signal,
        new URLSearchParams({ languages: "cs", query: "streamerai" }),
      ),
    );
  }
  async health(
    context: ProviderContext,
  ): ReturnType<SubtitleProvider["health"]> {
    let code: "INVALID_CREDENTIALS" | "PROVIDER_UNAVAILABLE" | null = null;
    try {
      await this.verify(
        await this.credentials(context),
        this.signal(context.signal),
      );
    } catch (error) {
      code =
        error instanceof ProviderRequestError &&
        ["not-configured", "unauthorized", "forbidden"].includes(error.kind)
          ? "INVALID_CREDENTIALS"
          : "PROVIDER_UNAVAILABLE";
    }
    return {
      status: code ? "unavailable" : "healthy",
      checkedAt: this.now().toISOString(),
      latencyMs: null,
      code,
      connectorVersion: version,
    };
  }
  async search(
    input: SubtitleSearchRequest,
    context: ProviderContext,
  ): Promise<SubtitleCandidate[]> {
    const episode = input.kind === "series";
    if (
      episode &&
      (input.seasonNumber === null || input.episodeNumber === null)
    )
      return [];
    const params = new URLSearchParams({
      query: input.title.toLowerCase(),
      languages: input.languages.join(","),
      type: episode ? "episode" : "movie",
    });
    if (episode) {
      params.set("season_number", String(input.seasonNumber));
      params.set("episode_number", String(input.episodeNumber));
    } else if (input.year) params.set("year", String(input.year));
    const result = await this.api(
      await this.credentials(context),
      this.signal(context.signal),
      params,
    );
    const { data } = z.object({ data: z.array(z.unknown()) }).parse(result);
    return data.slice(0, 100).flatMap((raw): SubtitleCandidate[] => {
      const parsed = z.object({ attributes: files }).safeParse(raw);
      if (!parsed.success) return [];
      const a = parsed.data.attributes;
      const f = a.feature_details;
      if (
        !input.languages.includes(a.language) ||
        a.foreign_parts_only ||
        a.machine_translated ||
        a.ai_translated
      )
        return [];
      if (
        episode
          ? f.season_number !== input.seasonNumber ||
            f.episode_number !== input.episodeNumber
          : f.episode_number != null ||
            (input.year != null && f.year != null && input.year !== f.year)
      )
        return [];
      const file = a.files[0]!;
      const release = a.release?.trim() || file.file_name?.trim() || null;
      const title = episode ? f.parent_title : f.title;
      const sameTitle =
        !!title && normalized(title) === normalized(input.title);
      const name = input.releaseName && normalized(input.releaseName);
      const exact =
        !!name &&
        [release, file.file_name].some((r) => r && normalized(r) === name);
      if (!sameTitle && !exact) return [];
      // A title alone cannot distinguish different cuts. Leave those to the menu.
      const confidence = exact ? 0.98 : 0.6;
      return [
        {
          ref: { providerId: id, candidateId: file.file_id + "." + a.language },
          language: a.language,
          format: "srt",
          releaseName: release,
          hearingImpaired: !!a.hearing_impaired,
          matchConfidence: confidence,
          provenance: this.provenance(confidence),
        },
      ];
    });
  }
  async fetch(
    ref: SubtitleCandidateRef,
    context: ProviderContext,
  ): ReturnType<SubtitleProvider["fetch"]> {
    const match = /^([1-9]\d{0,15})\.([a-z]{2,3}(?:-[a-z]{2,3})?)$/.exec(
      ref.candidateId,
    );
    if (
      !match ||
      ref.providerId !== id ||
      !Number.isSafeInteger(Number(match[1]))
    )
      throw invalid();
    const signal = this.signal(context.signal);
    const json = await this.api(
      await this.credentials(context),
      signal,
      Number(match[1]),
    );
    const { link } = z.object({ link: z.string().max(4096) }).parse(json);
    const url = new URL(link);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      ![
        "www.opensubtitles.com",
        "dl.opensubtitles.com",
        "api.opensubtitles.com",
        "vip-api.opensubtitles.com",
      ].includes(url.hostname)
    )
      throw invalid();
    signal.throwIfAborted();
    const response = await this.request(url.href, {
      method: "GET",
      signal,
      redirect: "manual",
      headers: { Accept: "application/octet-stream, text/plain" },
    });
    const content = await read(response, MAX_EXTERNAL_SUBTITLE_BYTES);
    return {
      ref,
      language: match[2]!,
      format: "srt",
      content,
      checksumSha256: createHash("sha256").update(content).digest("hex"),
      provenance: this.provenance(1),
    };
  }
  register(
    app: FastifyInstance,
    state: IntegrationStateStore,
    exists: (id: string) => boolean,
  ) {
    const profileId = { type: "string", minLength: 1, maxLength: 120 };
    app.post(
      "/api/v1/integrations/opensubtitles/connect",
      {
        schema: {
          body: {
            type: "object",
            additionalProperties: false,
            required: ["token"],
            properties: {
              profileId,
              token: {
                type: "string",
                minLength: 1,
                maxLength: 512,
                pattern: "^[!-~]+$",
              },
            },
          },
        },
      },
      async (request, reply) => {
        const { profileId: profile = "default", token } = request.body as {
          profileId?: string;
          token: string;
        };
        const failed = { integrationId: id, ok: false, status: "unavailable" };
        if (!exists(profile))
          return reply.code(404).send({ ...failed, messageCode: "UNKNOWN" });
        try {
          await this.verify(token, this.signal(AbortSignal.timeout(8000)));
        } catch (error) {
          const code =
            error instanceof ProviderRequestError ? error.status : undefined;
          if (code === 401 || code === 403)
            return reply.code(401).send({
              ...failed,
              status: "action-required",
              messageCode: "CREDENTIAL_REJECTED",
            });
          return reply.code(code === 429 ? 429 : 502).send({
            ...failed,
            messageCode: code === 429 ? "RATE_LIMITED" : "PROVIDER_UNAVAILABLE",
          });
        }
        const key = profileSecretKey(profile, OPENSUBTITLES_SECRET_KEY);
        const previous = await this.secrets.get(key);
        try {
          await this.secrets.set(key, token);
          const timestamp = this.now().toISOString();
          await state.set(
            {
              integrationId: id,
              status: "connected",
              configured: true,
              checkedAt: timestamp,
              updatedAt: timestamp,
            },
            profile,
          );
        } catch {
          await (
            previous === undefined
              ? this.secrets.delete(key)
              : this.secrets.set(key, previous)
          ).catch(() => undefined);
          return reply
            .code(500)
            .send({ ...failed, messageCode: "SECURE_STORAGE_UNAVAILABLE" });
        }
        return {
          integrationId: id,
          ok: true,
          status: "connected",
          messageCode: "CONNECTED",
          persistence:
            this.secrets.persistence === "memory" ? "memory" : "secure-local",
        };
      },
    );
    app.delete(
      "/api/v1/integrations/opensubtitles",
      {
        schema: { querystring: { type: "object", properties: { profileId } } },
      },
      async (request, reply) => {
        const profile =
          (request.query as { profileId?: string }).profileId ?? "default";
        if (!exists(profile)) return reply.code(404).send();
        await this.secrets.delete(
          profileSecretKey(profile, OPENSUBTITLES_SECRET_KEY),
        );
        await state.delete(id, profile);
        return reply.code(204).send();
      },
    );
  }
}
