import { describe, expect, it, vi } from "vitest";
import {
  MetadataDiscoveryRequestSchema,
  ProviderDescriptorSchema,
  type AgentProvider,
  type DiscoveryFilters,
} from "@streamer-ai/contracts";
import { WikipediaSearchProvider } from "../src/integrations/wikipedia-search-provider.js";
import {
  isDescription,
  wikipediaHints,
} from "../src/services/wikipedia-discovery.js";
import {
  asThematicIntent,
  matchesDiscoveryFilters,
  optionalStep,
  parseDiscoveryFilters,
} from "../src/services/discovery-filters.js";
import { TmdbApiClient } from "../src/integrations/tmdb-api-client.js";
import { TmdbMetadataProvider } from "../src/integrations/tmdb-metadata-provider.js";
import {
  NonPersistentMemorySecretStore,
  TMDB_READ_TOKEN_SECRET_KEY,
} from "../src/index.js";

const ctx = {
  profileId: "default",
  requestId: "test",
  locale: "cs" as const,
  deadlineAt: "2099-01-01T00:00:00Z",
  secretRef: null,
};
const filters: DiscoveryFilters = {
  kind: "any",
  includeGenres: ["Drama"],
  excludeGenres: ["Comedy"],
  yearFrom: 1990,
  yearTo: 1999,
  similarTo: null,
  person: null,
};
const input = {
  query: "movie about space",
  maxResults: 5,
  locale: "en",
  allowedHosts: ["en.wikipedia.org"],
  blockedHosts: [],
  publishedAfter: null,
};
const success = () =>
  Response.json({
    query: {
      search: [
        {
          title: "Orbit (1997 film)",
          snippet: "<span>Movie</span> about <b>space</b>",
        },
      ],
    },
  });
const agentWith = (...outputs: unknown[]) =>
  ({
    generateStructured: vi.fn(async () => ({
      finishReason: "completed",
      output: outputs.shift(),
    })),
  }) as unknown as AgentProvider;

describe("discovery filters", () => {
  it("requires a real filter, not an unbounded feed", () => {
    const base = {
      kind: "movie",
      completeOnly: false,
      genres: [],
      locale: "en",
      limit: 5,
    };
    expect(MetadataDiscoveryRequestSchema.safeParse(base).success).toBe(false);
    expect(
      MetadataDiscoveryRequestSchema.safeParse({ ...base, yearFrom: 2020 })
        .success,
    ).toBe(true);
    expect(
      MetadataDiscoveryRequestSchema.safeParse({
        ...base,
        yearFrom: 2020,
        yearTo: 1990,
      }).success,
    ).toBe(false);
  });
  it("normalizes explicit kind and preserves the exact completed-series requirement", async () => {
    const text = "dokončený seriál z devadesátek bez komedií";
    const parsed = await parseDiscoveryFilters(
      agentWith(filters),
      "model",
      text,
      ctx,
    );
    expect(asThematicIntent(parsed, text)).toMatchObject({
      kind: "series",
      completeOnly: true,
      yearFrom: 1990,
      yearTo: 1999,
      excludeGenres: ["Comedy"],
    });
    expect(
      asThematicIntent({ ...parsed, similarTo: "Orbit" }, text),
    ).toBeNull();
    expect(
      await parseDiscoveryFilters(
        agentWith({ ...filters, kind: "movie" }),
        "model",
        "drama bez komedie",
        ctx,
      ),
    ).toMatchObject({ kind: "any" });
  });
  it("does not exclude the requested work when the model invents a comparison", async () => {
    const agent = () => agentWith({ ...filters, similarTo: "Asterix" });
    expect(
      (await parseDiscoveryFilters(agent(), "model", "Filmy s Asterixem", ctx))
        .similarTo,
    ).toBeNull();
    expect(
      (await parseDiscoveryFilters(agent(), "model", "Filmy jako Asterix", ctx))
        .similarTo,
    ).toBe("Asterix");
  });

  it("rejects contradictory or malformed output and keeps a reserve for catalog checks", async () => {
    for (const output of [
      { ...filters, yearTo: 1985 },
      { ...filters, excludeGenres: ["Drama"] },
      { ...filters, yearFrom: "1990" },
    ]) {
      await expect(
        parseDiscoveryFilters(agentWith(output), "model", "drama", ctx),
      ).rejects.toThrow();
    }
    expect(
      optionalStep(ctx, Date.parse(ctx.deadlineAt) - 8000, 10000),
    ).toBeNull();
  });
  it("guards localized genre exclusions, years and the comparison title", () => {
    const film = {
      kind: "movie",
      title: "Orbit",
      originalTitle: "Original",
      genres: ["Drama"],
      year: 1994,
    };
    expect(matchesDiscoveryFilters(film, filters)).toBe(true);
    expect(
      matchesDiscoveryFilters(
        { ...film, kind: "series" },
        { ...filters, includeGenres: ["Drama", "Thriller"] },
      ),
    ).toBe(true);
    expect(
      matchesDiscoveryFilters(
        { ...film, genres: ["Drama", "Komödie"] },
        filters,
      ),
    ).toBe(false);
    expect(
      matchesDiscoveryFilters({ ...film, genres: ["Thriller"] }, filters),
    ).toBe(false);
    expect(matchesDiscoveryFilters({ ...film, year: 2010 }, filters)).toBe(
      false,
    );
    expect(
      matchesDiscoveryFilters(film, { ...filters, similarTo: "original" }),
    ).toBe(false);
  });
  it.each([
    "Filme im Stil von Heat",
    "in the vein of Heat",
    "films in the style of Heat",
    "filmy à la Heat",
  ])("keeps a comparison in %s", async (message) => {
    expect(
      (
        await parseDiscoveryFilters(
          agentWith({ ...filters, similarTo: "Heat" }),
          "model",
          message,
          ctx,
        )
      ).similarTo,
    ).toBe("Heat");
  });
  it("resolves only the matching TMDB collection ID and released movie parts", async () => {
    const secrets = new NonPersistentMemorySecretStore();
    await secrets.set(TMDB_READ_TOKEN_SECRET_KEY, "test");
    const calls: URL[] = [];
    const provider = new TmdbMetadataProvider({
      client: new TmdbApiClient({
        baseUrl: "https://tmdb.test/3",
        secretStore: secrets,
        fetch: async (url) => {
          const u = new URL(url);
          calls.push(u);
          const part = {
            id: 1,
            title: "Goldfinger",
            release_date: "1964-01-01",
          };
          const data = u.pathname.endsWith("/search/collection")
            ? {
                results: [
                  { name: "Fake James Bond Collection", id: 2 },
                  { name: "James Bond – kolekce", id: 7 },
                  { name: "The Fast and the Furious Collection", id: 8 },
                ],
              }
            : u.pathname.endsWith("/collection/8")
              ? { id: 8, parts: [{ ...part, title: "Fast Five" }] }
              : {
                  id: 7,
                  parts: [
                    part,
                    { ...part, id: 2, adult: true },
                    { ...part, id: 3, release_date: "2099-01-01" },
                    { ...part, id: 4, media_type: "tv" },
                  ],
                };
          return {
            ok: true,
            status: 200,
            headers: { get: () => null },
            text: async () => JSON.stringify(data),
          };
        },
      }),
    });
    expect(
      (await provider.searchMovieCollection("James Bond", ctx)).map(
        (item) => item.title,
      ),
    ).toEqual(["Goldfinger"]);
    expect(calls.map((u) => u.pathname)).toEqual([
      "/3/search/collection",
      "/3/collection/7",
    ]);
    expect(calls[0]?.searchParams.get("query")).toBe("James Bond");
    expect(calls[1]?.searchParams.get("language")).toBe("cs-CZ");
    expect(await provider.searchMovieCollection("Bond", ctx)).toEqual([]);
    expect(
      (await provider.searchMovieCollection("Fast & Furious", ctx)).map(
        (item) => item.title,
      ),
    ).toEqual(["Fast Five"]);
  });

  it("applies movie/TV date ranges and exclusions, and searches actual person credits", async () => {
    const urls: URL[] = [];
    const secrets = new NonPersistentMemorySecretStore();
    await secrets.set(TMDB_READ_TOKEN_SECRET_KEY, "test");
    const client = new TmdbApiClient({
      baseUrl: "https://tmdb.test/3",
      secretStore: secrets,
      fetch: async (url) => {
        const u = new URL(url);
        urls.push(u);
        const data = u.pathname.includes("/genre/")
          ? {
              genres: [
                { name: "Drama", id: 18 },
                { name: "Comedy", id: 35 },
              ],
            }
          : u.pathname.endsWith("/search/person")
            ? { results: [{ name: "Alex Star", id: 5 }] }
            : u.pathname.endsWith("/combined_credits")
              ? {
                  crew: [
                    {
                      id: 3,
                      media_type: "tv",
                      name: "Orbit",
                      genre_ids: [18],
                      first_air_date: "1995-01-01",
                    },
                    {
                      id: 4,
                      media_type: "tv",
                      name: "Other",
                      genre_ids: [18, 35],
                      first_air_date: "1997-01-01",
                    },
                    {
                      id: 5,
                      media_type: "tv",
                      name: "Old",
                      genre_ids: [18],
                      first_air_date: "1988-01-01",
                    },
                  ],
                }
              : { results: [] };
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          text: async () => JSON.stringify(data),
        };
      },
    });
    const tmdb = new TmdbMetadataProvider({ client });
    const request = {
      ...asThematicIntent(filters, "")!,
      locale: "cs",
      limit: 5,
    };
    for (const kind of ["movie", "series"] as const) {
      await tmdb.discover({ ...request, kind }, ctx);
      const params = urls.at(-1)!.searchParams;
      expect(params.get("with_genres")).toBe("18");
      expect(params.get("without_genres")).toBe("35");
      const field =
        kind === "movie" ? "primary_release_date" : "first_air_date";
      expect(params.get(field + ".gte")).toBe("1990-01-01");
      expect(params.get(field + ".lte")).toBe("1999-12-31");
    }
    const found = await tmdb.discover(
      { ...request, kind: "series", person: "Alex Star" },
      ctx,
    );
    expect(found.map((r) => r.title)).toEqual(["Orbit"]);
  });
});

describe("Wikipedia search", () => {
  it("only identifies descriptions and news, not ordinary genres or named titles", () => {
    for (const value of [
      "Heat",
      "Dune (2021)",
      "nějakou komedii na večer",
      "find a film called The Man Who Knew Too Much",
      "film where someone mails test@example.org",
      "The Lord of the Rings The Return of the King",
      "a British comedy from the early 1990s",
    ])
      expect(isDescription(value)).toBe(false);
    expect(isDescription("movie where a man lives the same day again")).toBe(
      true,
    );
    expect(isDescription("nejnovější filmy")).toBe(true);
  });
  it("pins the endpoint, removes HTML, limits response bytes and expires its cache", async () => {
    let now = Date.now();
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => success());
    const provider = new WikipediaSearchProvider(request, () => now);
    expect(ProviderDescriptorSchema.parse(provider.descriptor()).family).toBe(
      "search",
    );
    const result = await provider.search(input, ctx);
    expect(result.results[0]?.snippet).toBe("Movie about space");
    const [url, options] = request.mock.calls[0]!;
    expect(new URL(String(url)).host).toBe("en.wikipedia.org");
    expect(options?.redirect).toBe("error");
    expect(new URL(String(url)).searchParams.get("srsearch")).toBe(input.query);
    await provider.search(input, ctx);
    expect(request).toHaveBeenCalledTimes(1);
    now += 16 * 60000;
    request.mockResolvedValueOnce(new Response("x".repeat(262145)));
    await expect(provider.search(input, ctx)).rejects.toThrow(
      "WIKIPEDIA_TOO_LARGE",
    );
    await expect(
      provider.search({ ...input, blockedHosts: ["en.wikipedia.org"] }, ctx),
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it.each([429, 503])(
    "respects Retry-After for %s across different queries",
    async (status) => {
      let now = Date.now();
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response("", {
            status,
            headers: {
              "retry-after":
                status === 429 ? "90" : new Date(now + 90000).toUTCString(),
            },
          }),
        )
        .mockResolvedValueOnce(success());
      const provider = new WikipediaSearchProvider(request, () => now);
      await expect(provider.search(input, ctx)).rejects.toThrow();
      now += 30000;
      await expect(
        provider.search({ ...input, query: "another film" }, ctx),
      ).rejects.toThrow();
      expect(request).toHaveBeenCalledTimes(1);
      now += 61000;
      expect((await provider.search(input, ctx)).results).toHaveLength(1);
    },
  );
  it("avoids a second network request if the deadline cannot cover the rate limit", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(success());
    const provider = new WikipediaSearchProvider(request);
    await provider.search(input, ctx);
    await expect(
      provider.search(
        { ...input, query: "other movie" },
        { ...ctx, deadlineAt: new Date(Date.now() + 1000).toISOString() },
      ),
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("discards invented years and URLs and rejects unknown selection IDs", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => success());
    const provider = new WikipediaSearchProvider(request);
    const run = (queries: string[], ids: number[]) =>
      wikipediaHints(
        agentWith({ english: "film about space", queries }, { ids }),
        provider,
        "model",
        "film about space",
        [],
        ctx,
      );
    expect(
      await run(["https://bad.example", "space movie 2022"], [0]),
    ).toBeNull();
    expect(request).not.toHaveBeenCalled();
    await expect(run(["movie about space"], [9])).rejects.toThrow(
      "INVALID_WIKIPEDIA_IDS",
    );
    expect(await run(["movie about space"], [0])).toEqual([
      { title: "Orbit", kind: "movie", year: 1997 },
    ]);
  });
});
