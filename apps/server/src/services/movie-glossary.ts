import {
  type CatalogTitle,
  type MediaLanguage,
  type MovieGlossaryCatalog,
  type MovieGlossaryPair,
  MovieGlossaryPairSchema,
  type SubtitleDictionary,
} from "@streamer-ai/contracts";
import { z } from "zod";
import type { Term } from "./subtitle-glossary.js";
import harryPotter from "./series-glossary.harry-potter-2026.json" with { type: "json" };
import enCs from "./movie-glossary.en-cs.json" with { type: "json" };

// Only reviewed snapshots from glossary-pack.mjs ship with the server.
// A term ID can have different translations in different packs.
const snapshot = z.object({
  terms: z
    .array(z.tuple([z.string(), z.number(), z.string(), z.string()]))
    .min(1),
  movies: z
    .array(
      z
        .tuple([z.number(), z.number(), z.string(), z.string()])
        .rest(z.string()),
    )
    .min(1),
});

type Movie = MovieGlossaryCatalog["movies"][number];
function indexPack(data: unknown) {
  const { terms, movies } = snapshot.parse(data);
  const byTerm = new Map<string, Term>();
  for (const [qid, , source, target] of terms) {
    if (byTerm.has(qid)) throw new Error("Duplicate glossary term " + qid);
    byTerm.set(qid, { source, target });
  }
  const byMovie = new Map<string, Movie>();
  for (const [tmdb, year, title, , ...ids] of movies) {
    if (byMovie.has(String(tmdb)))
      throw new Error("Duplicate glossary movie " + tmdb);
    byMovie.set(String(tmdb), {
      year,
      title,
      terms: ids.map((id) => {
        const term = byTerm.get(id);
        if (!term) throw new Error("Unknown glossary term " + id);
        return term;
      }),
    });
  }
  return byMovie;
}

// Only explicitly bilingual, one-to-one names may be used in both directions.
// A film pack remains directional even when it shares terms with a series.
const seriesSnapshot = z.object({
  tmdb: z.number().int().positive(),
  year: z.number().int().positive(),
  title: z.string().min(1),
  wikidata: z.string().regex(/^Q[1-9]\d*$/),
  bidirectional: z
    .array(z.tuple([z.string().min(1), z.string().min(1)]))
    .min(1),
});

export function createMovieGlossaries(
  packs: readonly unknown[],
  seriesPacks: readonly unknown[] = [],
) {
  const availablePairs: MovieGlossaryPair[] = [];
  const indexes = new Map<
    string,
    { movie: Map<string, Movie>; series: Map<string, Movie> }
  >();
  function indexFor(pair: MovieGlossaryPair) {
    const key = pair.from + "-" + pair.to;
    let index = indexes.get(key);
    if (!index) {
      index = { movie: new Map(), series: new Map() };
      indexes.set(key, index);
      availablePairs.push(pair);
    }
    return index;
  }
  for (const pack of packs) {
    const pair = MovieGlossaryPairSchema.parse(pack);
    const index = indexFor(pair);
    if (index.movie.size)
      throw new Error("Duplicate movie glossary " + pair.from + "-" + pair.to);
    index.movie = indexPack(pack);
  }
  for (const pack of seriesPacks) {
    const { from, to } = MovieGlossaryPairSchema.parse(pack);
    const { tmdb, year, title, bidirectional } = seriesSnapshot.parse(pack);
    for (const direction of [
      { from, to },
      { from: to, to: from },
    ]) {
      const index = indexFor(direction).series;
      const id = String(tmdb);
      if (index.has(id)) throw new Error("Duplicate glossary series " + id);
      const terms = bidirectional.map(([a, b]) =>
        direction.from === from
          ? { source: a, target: b }
          : { source: b, target: a },
      );
      if (
        new Set(terms.map((term) => term.source.toLowerCase())).size !==
        terms.length
      )
        throw new Error("Ambiguous bilingual series glossary " + id);
      index.set(id, { year, title, terms });
    }
  }

  const previews = new Map<string, MovieGlossaryCatalog>();
  for (const pair of availablePairs) {
    const index = indexFor(pair);
    const collator = new Intl.Collator(pair.from);
    const compare = (a: Movie, b: Movie) =>
      collator.compare(a.title, b.title) || a.year - b.year;
    const movies = [...index.movie.values()].sort(compare);
    const series = [...index.series.values()].sort(compare);
    const unique = new Set<string>();
    for (const entry of [...movies, ...series])
      for (const term of entry.terms)
        unique.add(term.source + "\n" + term.target);
    previews.set(pair.from + "-" + pair.to, {
      ...pair,
      availablePairs,
      termCount: unique.size,
      movies,
      series,
    });
  }
  return {
    catalog(pair = availablePairs[0]) {
      return pair && previews.get(pair.from + "-" + pair.to);
    },
    terms(
      title: MovieMetadata,
      from: MediaLanguage,
      to: MediaLanguage,
    ): Term[] {
      const id = verifiedTitleId(title);
      if (!id || !title) return [];
      const index = indexes.get(from + "-" + to);
      const entry = (
        title.kind === "series" ? index?.series : index?.movie
      )?.get(id);
      return entry && entry.year === title.year ? entry.terms : [];
    },
  };
}

export const { catalog: movieGlossaryCatalog, terms: movieGlossaryTerms } =
  createMovieGlossaries([enCs], [harryPotter]);

type MovieMetadata = Pick<
  CatalogTitle,
  "metadataProvider" | "metadataRef" | "metadataProvenance" | "kind" | "year"
> | null;

function verifiedTitleId(title: MovieMetadata) {
  if (
    (title?.kind !== "movie" && title?.kind !== "series") ||
    title.metadataProvider !== "tmdb" ||
    title.metadataProvenance?.validationState !== "verified" ||
    title.metadataProvenance.providerId !== "tmdb" ||
    title.metadataRef?.providerId !== "tmdb" ||
    title.metadataRef.entityType !== title.kind
  )
    return;
  return title.metadataRef.externalId;
}

export function customDictionaryTerms(
  rows: SubtitleDictionary,
  title: MovieMetadata,
  from: MediaLanguage,
  to: MediaLanguage,
): Term[] {
  // CSV tmdb_id is specifically a movie ID.
  const id = title?.kind === "movie" ? verifiedTitleId(title) : undefined;
  const selected = new Map<string, Term>();
  for (const row of rows) {
    if (row.from !== from || row.to !== to || (row.tmdbId && row.tmdbId !== id))
      continue;
    const key = row.source.toLowerCase();
    // A movie-specific spelling wins regardless of CSV row order.
    if (row.tmdbId || !selected.has(key)) {
      selected.set(key, { source: row.source, target: row.target });
    }
  }
  return [...selected.values()];
}
