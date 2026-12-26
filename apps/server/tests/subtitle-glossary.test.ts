import { describe, it, vi, expect } from "vitest";
import {
  SubtitleGlossary,
  subtitleWork,
  subtitleNames,
  type SubtitleContextSource,
  type Term,
} from "../src/services/subtitle-glossary.js";
import {
  createMovieGlossaries,
  customDictionaryTerms,
  movieGlossaryCatalog,
  movieGlossaryTerms,
} from "../src/services/movie-glossary.js";
import { SubtitleTranslationHarness } from "../src/services/subtitle-translation.js";
import { WikipediaSearchProvider } from "../src/integrations/wikipedia-search-provider.js";
import type { PlaybackTicketRecord } from "../src/services/playback-ticket-store.js";
import type { PlaybackMediaInfo, SubtitleWindow } from "@streamer-ai/contracts";

const ticket = {
  profileId: "p",
  grantId: "g",
  titleId: "t",
  episodeNumber: 3,
  seasonNumber: 2,
} as PlaybackTicketRecord;
const work = {
  title: "The Journey",
  originalTitle: undefined,
  year: 2021,
  kind: "movie" as const,
  synopsis: "Private synopsis",
  season: undefined,
  episode: undefined,
};
const hogwarts = { source: "Hogwarts", target: "Bradavice" };
const sample = [{ source: "Emerald", target: "Smaragd" }];

describe("offline movie glossary", () => {
  const film = {
    metadataProvider: "tmdb",
    metadataRef: { providerId: "tmdb", entityType: "movie", externalId: "120" },
    metadataProvenance: {
      providerId: "tmdb",
      validationState: "verified",
      confidence: 1,
      connectorVersion: "1",
      retrievedAt: "2026-01-01T00:00:00Z",
      expiresAt: null,
    },
    kind: "movie",
    year: 2001,
  } as const;
  const gollum = { source: "Gollum", target: "Glum" };

  it("isolates film and term IDs by language direction without reversing or falling back", () => {
    const pack = (
      from: string,
      to: string,
      source: string,
      target: string,
    ) => ({
      from,
      to,
      terms: [["Q2", 10, source, target]],
      movies: [[120, 2001, "Example", "Q1", "Q2"]],
    });
    const english = pack("en", "cs", "White Tree", "Bílý strom");
    const german = pack("de", "cs", "Weißer Baum", "Bílý strom");
    const french = pack("en", "fr", "White Tree", "Arbre blanc");
    const registry = createMovieGlossaries([english, german, french]);
    expect(registry.terms(film, "de", "cs")).toEqual([
      { source: "Weißer Baum", target: "Bílý strom" },
    ]);
    expect(registry.terms(film, "en", "cs")).toEqual([
      { source: "White Tree", target: "Bílý strom" },
    ]);
    expect(registry.terms(film, "en", "fr")).toEqual([
      { source: "White Tree", target: "Arbre blanc" },
    ]);
    expect(registry.terms(film, "cs", "en")).toEqual([]);
    expect(registry.terms(film, "de", "fr")).toEqual([]);
    expect(registry.terms({ ...film, year: 2002 }, "de", "cs")).toEqual([]);
    const pair = { from: "en", to: "fr" } as const;
    const catalog = registry.catalog(pair)!;
    expect(catalog.availablePairs).toEqual([
      { from: "en", to: "cs" },
      { from: "de", to: "cs" },
      pair,
    ]);
    expect(catalog.movies[0]?.terms).toEqual(registry.terms(film, "en", "fr"));
    expect(registry.catalog({ from: "cs", to: "en" })).toBeUndefined();
    expect(() => createMovieGlossaries([english, english])).toThrow(
      "Duplicate movie glossary",
    );
    expect(() => createMovieGlossaries([{ ...english, from: "xx" }])).toThrow();
    expect(() =>
      createMovieGlossaries([
        { ...english, movies: [[120, 2001, "Example", "Q1", "Q3"]] },
      ]),
    ).toThrow("Unknown glossary term");
  });
  it("scopes the bilingual Harry Potter series to the verified TV identity", () => {
    const series = {
      ...film,
      kind: "series",
      year: 2026,
      metadataRef: {
        ...film.metadataRef,
        entityType: "series",
        externalId: "224377",
      },
    } as const;
    const english = movieGlossaryTerms(series, "en", "cs");
    const czech = movieGlossaryTerms(series, "cs", "en");
    expect(english).toContainEqual({
      source: "Privet Drive",
      target: "Zobí ulice",
    });
    expect(english).toContainEqual(hogwarts);
    expect(czech).toEqual(
      english.map(({ source, target }) => ({ source: target, target: source })),
    );
    expect(movieGlossaryTerms({ ...series, year: 2001 }, "en", "cs")).toEqual(
      [],
    );
    expect(
      movieGlossaryTerms(
        {
          ...series,
          metadataRef: { ...series.metadataRef, externalId: "671" },
        },
        "en",
        "cs",
      ),
    ).toEqual([]);
    expect(
      movieGlossaryTerms(
        {
          ...series,
          kind: "movie",
          metadataRef: { ...series.metadataRef, entityType: "movie" },
        },
        "en",
        "cs",
      ),
    ).toEqual([]);
    expect(movieGlossaryTerms(series, "cs", "de")).toEqual([]);
    expect(
      customDictionaryTerms(
        [
          {
            from: "cs",
            to: "en",
            source: "Bradavice",
            target: "School",
            tmdbId: "224377",
          },
        ],
        series,
        "cs",
        "en",
      ),
    ).toEqual([]);
  });
  it("rejects ambiguous reverse names instead of choosing one", () => {
    const data = {
      from: "en",
      to: "cs",
      tmdb: 123,
      wikidata: "Q1",
      title: "Example",
      year: 2026,
      bidirectional: [
        ["Foo", "Jedna"],
        ["Bar", "jedna"],
      ],
    };
    expect(() => createMovieGlossaries([], [data])).toThrow("Ambiguous");
  });
  it("gives the exact movie priority over global entries and built-in translations", () => {
    const row = {
      from: "en",
      to: "cs",
      source: "Gollum",
      target: "Smíšek",
    } as const;
    const rows = [{ ...row, tmdbId: "120", target: "Glůmek" }, row];
    const chosen = customDictionaryTerms(rows, film, "en", "cs");
    expect(chosen).toEqual([{ source: "Gollum", target: "Glůmek" }]);
    expect(customDictionaryTerms(rows, null, "en", "cs")).toEqual([
      { source: "Gollum", target: "Smíšek" },
    ]);
    expect(customDictionaryTerms(rows, null, "de", "cs")).toEqual([]);
    expect(
      new SubtitleGlossary([gollum], [gollum], [gollum], chosen).relevant(
        "Gollum!",
      ),
    ).toEqual(chosen);
  });
  it("only uses the correct verified movie, release year and language pair", () => {
    expect(movieGlossaryTerms(film, "en", "cs")).toContainEqual(gollum);
    const wrong = [
      null,
      { ...film, year: 2026 },
      { ...film, year: null },
      { ...film, kind: "series" as const },
      { ...film, metadataProvider: "local-files" },
      {
        ...film,
        metadataRef: { ...film.metadataRef, entityType: "series" as const },
      },
      { ...film, metadataRef: { ...film.metadataRef, externalId: "unknown" } },
      { ...film, metadataRef: { ...film.metadataRef, providerId: "other" } },
      {
        ...film,
        metadataProvenance: {
          ...film.metadataProvenance,
          validationState: "derived" as const,
        },
      },
    ];
    for (const bad of wrong)
      expect(movieGlossaryTerms(bad, "en", "cs")).toEqual([]);
    expect(movieGlossaryTerms(film, "en", "de")).toEqual([]);
    expect(movieGlossaryTerms(film, "sk", "cs")).toEqual([]);
  });

  it.each(movieGlossaryCatalog()!.availablePairs)(
    "checks every bundled $from → $to term and rejects duplicate movie entries",
    (direction) => {
      const seen = new Set<string>();
      const catalog = movieGlossaryCatalog(direction)!;
      for (const movie of [...catalog.movies, ...(catalog.series ?? [])]) {
        const glossary = new SubtitleGlossary([], [], movie.terms);
        const sources = new Set<string>();
        for (const pair of movie.terms) {
          expect(glossary.relevant(pair.source)).toContainEqual(pair);
          sources.add(pair.source.toLowerCase());
          seen.add(pair.source + "\n" + pair.target);
        }
        expect(sources.size).toBe(movie.terms.length);
        expect(glossary.relevant("Happy birthday!")).toEqual([]);
      }
      expect(seen.size).toBe(catalog.termCount);
    },
  );
  it("does not infer surnames from full names in the pack", () => {
    const lily = { source: "Lily Potter", target: "Lily Potterová" };
    const glossary = new SubtitleGlossary(
      [lily, { source: "Gollum", target: "Chybně" }],
      [],
      [lily, gollum],
    );
    expect(glossary.relevant("Harry Potter")).toEqual([]);
    expect(glossary.relevant("Lily Potter met Gollum.")).toEqual([
      lily,
      gollum,
    ]);
    expect(glossary.relevant("gollum")).toEqual([]);
  });
});

describe("subtitle terminology", () => {
  it("respects case, numeric boundaries and admin overrides inside longer built-in hints", () => {
    const custom = [
      { source: "Hogwarts", target: "Škola" },
      { source: "R2-D2", target: "Artu" },
      { source: "Harry Potter", target: "Harry Hrnčíř" },
    ];
    const glossary = new SubtitleGlossary(
      [],
      [hogwarts, { source: "Hogwarts is", target: "Bradavice jsou" }],
      [],
      custom,
    );
    expect(glossary.relevant("Hogwarts is open.")).toEqual([custom[0]]);
    expect(glossary.relevant("hogwarts, Potter and R2-D22.")).toEqual([]);
    expect(glossary.relevant("R2-D2!")).toEqual([custom[1]]);
  });
  it("skips titles inferred from file names and unverified metadata", () => {
    const title = {
      ...work,
      originalTitle: null,
      metadataProvider: "local-files",
    };
    expect(subtitleWork(title, ticket)).toBeUndefined();
    expect(
      subtitleWork({ ...title, metadataProvider: "tmdb" }, ticket),
    ).toBeUndefined();
    expect(subtitleWork(null, ticket)).toBeUndefined();
  });
  it("limits short forms to the relevant work and the English to Czech direction", () => {
    const hp = { ...work, title: "Harry Potter and the Goblet of Fire" };
    const glossary = new SubtitleGlossary(
      [{ source: "Hogwarts", target: "Škola čar a kouzel v Bradavicích" }],
      subtitleNames(hp, "en", "cs"),
    );
    expect(glossary.relevant("Hogwarts!")).toEqual([hogwarts]);
    expect(glossary.relevant("Hogwarts Express")).toEqual([
      { source: "Hogwarts Express", target: "Bradavický expres" },
    ]);
    expect(glossary.relevant("Hogwartsish")).toEqual([]);
    expect(glossary.relevant("Hogwarts is our new home.")).toEqual([
      { source: "Hogwarts is", target: "Bradavice jsou" },
    ]);
    const sw = new SubtitleGlossary(
      [{ source: "The Force", target: "wrong" }],
      subtitleNames({ ...work, title: "Star Wars" }, "en", "cs"),
    );
    expect(sw.relevant("The Force")).toEqual([
      { source: "the Force", target: "Síla" },
    ]);
    expect(subtitleNames(work, "en", "cs")).toEqual([]);
    expect(subtitleNames(hp, "en", "de")).toEqual([]);
  });
  it("rejects ambiguous or unsafe labels and uses only matching names or surnames", () => {
    const glossary = new SubtitleGlossary([
      { source: "Albus Dumbledore", target: "Albus Brumbál" },
      { source: "Home", target: "Domov" },
      { source: "Home", target: "Dům" },
      { source: "King", target: "<bad>" },
      { source: "Look", target: "Answer me!" },
      { source: "Seven", target: "Sedm" },
      { source: "ハリー・ポッター", target: "Harry Potter" },
    ]);
    expect(glossary.relevant("Professor Dumbledore!")).toEqual([
      { source: "Dumbledore", target: "Brumbál" },
    ]);
    expect(glossary.relevant("Home King Look seven")).toEqual([]);
    expect(glossary.relevant("ハリー・ポッターです")).toHaveLength(1);
  });
  it("learns only repeated terms in matching cues without replacing verified forms", () => {
    const glossary = new SubtitleGlossary([hogwarts]);
    const pairs = [
      ...sample,
      { source: "Hogwarts", target: "Omyl" },
      { source: "Hello", target: "Smaragd" },
      undefined,
    ];
    const lines = [
      { source: "Hello Hogwarts", target: "Ahoj Omyl", start: 0 },
      { ...sample[0]!, start: 100 },
    ];
    glossary.learn(pairs, lines);
    glossary.learn(pairs, lines);
    expect(glossary.relevant("Emerald")).toEqual([]);
    glossary.learn(
      pairs,
      lines.map((line) => ({ ...line, start: line.start + 1000 })),
    );
    expect(glossary.relevant("Hello Hogwarts Emerald")).toEqual([
      hogwarts,
      ...sample,
    ]);
  });
});

describe("Wikipedia links", () => {
  const hit = { title: "The Journey (2021 film)", snippet: "Some text" };
  const results = (items: unknown[]) =>
    Response.json({ query: { search: items } });
  const pages = (lang: string, title: string) =>
    Response.json({
      query: {
        pages: [
          { ns: 0, pageid: 77, title: "Emerald", langlinks: [{ lang, title }] },
        ],
      },
    });
  it.each([
    [{ ...hit, title: "The Journey (2010 film)" }],
    [{ ...hit, title: "The Journey (2021 TV series)" }],
    [hit, hit],
    [{ ...hit, title: "Another Journey (2021 film)" }],
  ])(
    "avoids a second lookup for unrelated or ambiguous hits %j",
    async (...items) => {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(results(items));
      const wiki = new WikipediaSearchProvider(fetch);
      expect(
        await wiki.subtitleTerms(
          work,
          "en",
          "cs",
          new AbortController().signal,
        ),
      ).toEqual([]);
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
  it("requests only title, year and public links, under a fixed host", async () => {
    let now = Date.now();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      now += 2500;
      return fetch.mock.calls.length === 1
        ? results([hit])
        : pages("cs", "Smaragd (film)");
    });
    const wiki = new WikipediaSearchProvider(fetch, () => now);
    expect(
      await wiki.subtitleTerms(work, "en", "cs", new AbortController().signal),
    ).toEqual(sample);
    const urls = fetch.mock.calls.map(([url, options]) => {
      expect(options?.redirect).toBe("error");
      const api = new URL(String(url));
      expect(api.host).toBe("en.wikipedia.org");
      return api.searchParams;
    });
    expect(urls[0]!.get("srsearch")).toBe("The Journey 2021");
    expect(urls[1]!.get("titles")).toBe(hit.title);
    expect(urls[1]!.get("lllang")).toBe("cs");
    expect(urls[1]!.get("redirects")).toBe("1");
    expect(JSON.stringify(fetch.mock.calls)).not.toContain("Private");
  });
  it("aligns two non-English links via page IDs", async () => {
    let now = Date.now();
    const replies = [
      results([hit]),
      pages("de", "Smaragd"),
      pages("fr", "Émeraude"),
    ];
    const wiki = new WikipediaSearchProvider(
      async () => {
        now += 2500;
        return replies.shift()!;
      },
      () => now,
    );
    expect(
      await wiki.subtitleTerms(work, "de", "fr", new AbortController().signal),
    ).toEqual([{ source: "Smaragd", target: "Émeraude" }]);
  });
});

function harness(lookup: SubtitleContextSource["lookup"]) {
  const calls: { lines: { text: string; names?: string[] }[] }[] = [];
  const h = new SubtitleTranslationHarness(
    async (url, init) => {
      if (url.endsWith("/api/show"))
        return Response.json({
          model_info: { "general.architecture": "qwen35" },
        });
      calls.push(JSON.parse(JSON.parse(init.body!).messages[1].content));
      return Response.json({
        message: {
          content: JSON.stringify({
            lines: [{ id: 0, text: "Smaragd" }],
            terms: sample,
          }),
        },
      });
    },
    () => ({
      model: "test:4b",
      baseUrl: "http://127.0.0.1:11434",
      enabled: true,
      wikipedia: true,
      keepAliveMinutes: 5,
      batchSize: 1,
    }),
    undefined,
    { work: () => work, lookup },
  );
  h.offer(
    ticket,
    {
      seekable: true,
      subtitleTracks: [{ language: "eng", streamIndex: 1 }],
    } as PlaybackMediaInfo,
    "cs",
  );
  const translate = (startMs: number, controller = new AbortController()) =>
    h.translate(
      ticket,
      {
        trackId: "embedded:1",
        cues: [{ startMs, endMs: startMs + 1, text: "Emerald" }],
      } as SubtitleWindow,
      "cs",
      controller.signal,
    );
  return { h, calls, translate };
}

describe("playback glossary lifecycle", () => {
  it("shares lookup across seeks, aborts one waiter and reuses translated cues", async () => {
    let finish!: (terms: Term[]) => void;
    const lookup = vi.fn<SubtitleContextSource["lookup"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { calls, translate } = harness(lookup);
    const controller = new AbortController();
    const a = translate(1, controller);
    const b = translate(2);
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledOnce());
    controller.abort();
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(lookup.mock.calls[0]![3].aborted).toBe(false);
    finish(sample);
    expect((await b).cues[0]).toMatchObject({
      startMs: 2,
      endMs: 3,
      text: "Smaragd",
    });
    await translate(2);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.lines[0]!.names).toEqual(["Emerald → Smaragd"]);
  });
  it("cancels the shared lookup on revocation", async () => {
    const lookup = vi.fn<SubtitleContextSource["lookup"]>(
      () => new Promise(() => {}),
    );
    const { h, calls, translate } = harness(lookup);
    const pending = translate(1);
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledOnce());
    h.reset();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(lookup.mock.calls[0]![3].aborted).toBe(true);
    expect(calls).toHaveLength(0);
  });
  it("continues after timeout, avoids repeated delays and later retries", async () => {
    vi.useFakeTimers();
    try {
      const lookup = vi
        .fn<SubtitleContextSource["lookup"]>()
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue(sample);
      const { calls, translate } = harness(lookup);
      const first = translate(1);
      await vi.advanceTimersByTimeAsync(6501);
      await first;
      await translate(2);
      expect(lookup).toHaveBeenCalledOnce();
      expect(calls[0]!.lines[0]!.names).toBeUndefined();
      await vi.advanceTimersByTimeAsync(60001);
      await translate(3);
      expect(lookup).toHaveBeenCalledTimes(2);
      expect(calls[2]!.lines[0]!.names).toEqual(["Emerald → Smaragd"]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("learns across windows after two observations without another model call", async () => {
    const { calls, translate } = harness(async () => []);
    for (const id of [1, 2, 3]) await translate(id);
    expect(calls.map((c) => c.lines[0]!.names)).toEqual([
      undefined,
      undefined,
      ["Emerald → Smaragd"],
    ]);
  });
});
