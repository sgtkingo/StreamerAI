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
function indexPack(data: unknown, from: MediaLanguage) {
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
  const collator = new Intl.Collator(from);
  const preview = [...byMovie.values()].sort(
    (a, b) => collator.compare(a.title, b.title) || a.year - b.year,
  );
  return { byMovie, termCount: byTerm.size, preview };
}

export function createMovieGlossaries(packs: readonly unknown[]) {
  const availablePairs: MovieGlossaryPair[] = [];
  const indexes = new Map<string, ReturnType<typeof indexPack>>();
  for (const pack of packs) {
    const pair = MovieGlossaryPairSchema.parse(pack);
    const key = pair.from + "-" + pair.to;
    if (indexes.has(key)) throw new Error("Duplicate movie glossary " + key);
    indexes.set(key, indexPack(pack, pair.from));
    availablePairs.push(pair);
  }
  return {
    // The original endpoint without parameters previews the first shipped pack.
    catalog(pair = availablePairs[0]): MovieGlossaryCatalog | undefined {
      if (!pair) return;
      const index = indexes.get(pair.from + "-" + pair.to);
      if (!index) return;
      return {
        from: pair.from,
        to: pair.to,
        availablePairs,
        termCount: index.termCount,
        movies: index.preview,
      };
    },
    terms(
      title: MovieMetadata,
      from: MediaLanguage,
      to: MediaLanguage,
    ): Term[] {
      const id = verifiedMovieId(title);
      const film = id && indexes.get(from + "-" + to)?.byMovie.get(id);
      return film && film.year === title?.year ? film.terms : [];
    },
  };
}

export const { catalog: movieGlossaryCatalog, terms: movieGlossaryTerms } =
  createMovieGlossaries([enCs]);

type MovieMetadata = Pick<
  CatalogTitle,
  "metadataProvider" | "metadataRef" | "metadataProvenance" | "kind" | "year"
> | null;

function verifiedMovieId(title: MovieMetadata) {
  if (
    title?.kind !== "movie" ||
    title.metadataProvider !== "tmdb" ||
    title.metadataProvenance?.validationState !== "verified" ||
    title.metadataProvenance.providerId !== "tmdb" ||
    title.metadataRef?.providerId !== "tmdb" ||
    title.metadataRef.entityType !== "movie"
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
  const id = verifiedMovieId(title);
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
