import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import {
  WebSearchRequestSchema,
  WebSearchResponseSchema,
  type SearchProvider,
  type MediaLanguage,
  type ProviderContext,
  type WebSearchRequest,
  type WebSearchResponse,
  type ProviderHealth,
} from "@streamer-ai/contracts";

const host = "en.wikipedia.org";
const ttl = 15 * 60_000;
const interval = 2500;

function plain(value: unknown) {
  return typeof value === "string"
    ? value
        .replace(/<[^>]*>/g, "")
        .replace(/&(?:quot|#39|amp);/g, (s) =>
          s === "&amp;" ? "&" : s === "&quot;" ? '"' : "'",
        )
        .replace(/\s+/g, " ")
        .trim()
    : "";
}
function retryDelay(value: string | null, now: number) {
  if (value && /^\d+$/.test(value)) return Number(value) * 1000;
  const until = Date.parse(value ?? "");
  return Number.isFinite(until) ? Math.max(0, until - now) : 60_000;
}

/** One shared rate limit per server. Never follow URLs supplied by a model or a result. */
export class WikipediaSearchProvider implements SearchProvider {
  private readonly cache = new Map<string, WebSearchResponse>();
  private nextAt = 0;
  private busy = false;
  private cooldown = 0;
  constructor(
    private readonly request: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}
  descriptor() {
    return {
      id: "wikipedia",
      family: "search" as const,
      displayName: "Wikipedia",
      connectorVersion: "1",
      capabilities: ["text-search"],
      supportedLocales: ["cs", "en", "de"] as ProviderContext["locale"][],
      setupMode: "informed-consent" as const,
      credentialFields: [],
      canAutoDetect: false,
      supportsRecheck: false,
      supportsDisconnect: false,
      documentationUrl: "https://www.mediawiki.org/wiki/API:Search",
      privacySummary:
        "Sends derived English keywords to English Wikipedia for this request.",
    };
  }
  async health(): Promise<ProviderHealth> {
    const limited = this.cooldown > this.now();
    return {
      status: limited ? "degraded" : "healthy",
      checkedAt: new Date(this.now()).toISOString(),
      latencyMs: null,
      code: limited ? "RATE_LIMITED" : null,
      connectorVersion: "1",
    };
  }
  async search(
    raw: WebSearchRequest,
    context: ProviderContext,
  ): Promise<WebSearchResponse> {
    const input = WebSearchRequestSchema.parse(raw);
    context.signal?.throwIfAborted();
    if (
      input.blockedHosts.includes(host) ||
      (input.allowedHosts.length && !input.allowedHosts.includes(host)) ||
      input.publishedAfter
    )
      throw new Error("UNSUPPORTED_SEARCH_FILTER");
    const key = createHash("sha256")
      .update(JSON.stringify([input.query, input.maxResults]))
      .digest("hex");
    const cached = this.cache.get(key);
    if (
      cached?.cacheExpiresAt &&
      Date.parse(cached.cacheExpiresAt) > this.now()
    )
      return cached;
    const body = await this.query(context, {
      list: "search",
      srnamespace: "0",
      srsearch: input.query,
      srlimit: String(input.maxResults),
      srprop: "snippet",
    });
    if (!Array.isArray(body.query.search)) throw new Error("WIKIPEDIA_INVALID");
    const now = this.now();
    const expiresAt = new Date(now + ttl).toISOString();
    const result = WebSearchResponseSchema.parse({
      results: body.query.search
        .slice(0, input.maxResults)
        .map((hit: { title: unknown; snippet: unknown }) => {
          const title = plain(hit.title);
          return {
            title,
            url:
              "https://en.wikipedia.org/wiki/" +
              encodeURIComponent(title.replaceAll(" ", "_")),
            snippet: plain(hit.snippet).slice(0, 400),
            publishedAt: null,
            sanitized: true,
            provenance: {
              providerId: "wikipedia",
              retrievedAt: new Date(now).toISOString(),
              connectorVersion: "1",
              confidence: 0.5,
              validationState: "unverified",
              expiresAt,
            },
          };
        }),
      queryBudgetRemaining: 0,
      cacheExpiresAt: expiresAt,
    });
    if (this.cache.size >= 128)
      this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, result);
    return result;
  }

  // Only article titles and alternate-language links cross this boundary.
  // Never send dialogue, a synopsis, a file name or a model-generated query.
  async subtitleTerms(
    work: {
      title: string;
      originalTitle?: string;
      year?: number;
      kind: string;
    },
    from: MediaLanguage,
    to: MediaLanguage,
    signal: AbortSignal,
  ) {
    const title = work.originalTitle || work.title;
    if (
      !work.year ||
      /[|<>{}@/\\:\r\n]|\.\w{2,4}$/.test(title.replace(/: /g, " "))
    )
      return [];
    const context = {
      signal,
      deadlineAt: new Date(this.now() + 6500).toISOString(),
    };
    const body = await this.query(context, {
      list: "search",
      srnamespace: "0",
      srsearch: title + " " + work.year,
      srlimit: "5",
      srprop: "snippet",
    });
    const kind =
      work.kind === "movie"
        ? /\bfilm\b/i
        : /\b(?:TV series|television series|miniseries)\b/i;
    const normalize = (s: string) =>
      s.normalize("NFKC").replace(/[’‘]/g, "'").toLowerCase();
    const matches = (
      body.query.search as { title: string; snippet: string }[]
    ).filter((hit) => {
      const name = plain(hit.title);
      const base = name.replace(/ \([^()]*\)$/, "");
      const suffix = name.slice(base.length);
      const description = suffix + " " + plain(hit.snippet);
      const year =
        suffix.match(/\b\d{4}\b/)?.[0] ??
        description.match(/\b(?:18|19|20)\d{2}\b/)?.[0];
      return (
        [work.title, title].some((t) => normalize(base) === normalize(t)) &&
        year === String(work.year) &&
        kind.test(suffix || description) &&
        !/[|#]/.test(name)
      );
    });
    if (matches.length !== 1) return [];
    const linked = async (lang: MediaLanguage) => {
      const result = await this.query(context, {
        generator: "links",
        redirects: "1",
        titles: plain(matches[0]!.title),
        gplnamespace: "0",
        gpllimit: "500",
        prop: "langlinks",
        lllang: lang,
        lllimit: "max",
        formatversion: "2",
      });
      const names = new Map<number, { en: string; local: string }>();
      for (const page of result.query.pages.slice(0, 500)) {
        const link = page.langlinks?.find(
          (item: { lang: string }) => item.lang === lang,
        );
        if (Number.isInteger(page.pageid) && page.ns === 0 && link?.title) {
          const strip = (value: string) =>
            plain(value).replace(/ \([^()]*\)$/, "");
          names.set(page.pageid, {
            en: strip(page.title),
            local: strip(link.title),
          });
        }
      }
      return names;
    };
    const first = await linked(from === "en" ? to : from);
    const second =
      from !== "en" && to !== "en" && first.size ? await linked(to) : first;
    return [...first].flatMap(([id, entry]) => {
      const source = from === "en" ? entry.en : entry.local;
      const target = to === "en" ? entry.en : second.get(id)?.local;
      return target && source !== target ? [{ source, target }] : [];
    });
  }

  private async query(
    context: Pick<ProviderContext, "deadlineAt" | "signal">,
    params: Record<string, string>,
  ) {
    context.signal?.throwIfAborted();
    const wait = Math.max(0, this.nextAt - this.now());
    const remaining = Date.parse(context.deadlineAt) - this.now();
    if (this.busy || this.cooldown > this.now() || remaining <= wait + 250)
      throw new Error("WIKIPEDIA_UNAVAILABLE");
    this.busy = true;
    try {
      if (wait) await delay(wait, undefined, { signal: context.signal });
      this.nextAt = this.now() + interval;
      const url = new URL("https://en.wikipedia.org/w/api.php");
      url.search = new URLSearchParams({
        action: "query",
        ...params,
        format: "json",
        utf8: "1",
        maxlag: "5",
      }).toString();
      const timeout = AbortSignal.timeout(
        Math.max(
          1,
          Math.min(4500, Date.parse(context.deadlineAt) - this.now()),
        ),
      );
      const response = await this.request(url, {
        redirect: "error",
        signal: context.signal
          ? AbortSignal.any([timeout, context.signal])
          : timeout,
        headers: {
          "User-Agent":
            "StreamerAI/0.22 (https://github.com/sgtkingo/StreamerAI)",
          Accept: "application/json",
        },
      });
      if (!response.ok) {
        if (
          response.status === 429 ||
          response.status === 503 ||
          response.headers.has("retry-after")
        )
          this.cooldown =
            this.now() +
            retryDelay(response.headers.get("retry-after"), this.now());
        await response.body?.cancel();
        throw new Error("WIKIPEDIA_UNAVAILABLE");
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("WIKIPEDIA_EMPTY");
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > 256 * 1024) {
          await reader.cancel();
          throw new Error("WIKIPEDIA_TOO_LARGE");
        }
        chunks.push(value);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!body?.query) {
        if (
          body?.error?.code === "maxlag" ||
          body?.error?.code === "ratelimited"
        )
          this.cooldown =
            this.now() +
            retryDelay(response.headers.get("retry-after"), this.now());
        throw new Error("WIKIPEDIA_INVALID");
      }
      return body;
    } finally {
      this.busy = false;
    }
  }
}
