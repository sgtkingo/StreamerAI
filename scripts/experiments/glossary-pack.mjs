// Offline movie glossary export. Only the reviewed JSON snapshot ships with the app.
import { MovieGlossaryPairSchema } from "../../packages/contracts/src/media-languages.ts";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import {
  SubtitleGlossary,
  subtitleNames,
} from "../../apps/server/src/services/subtitle-glossary.ts";

const positive = (n) => Number.isSafeInteger(n) && n > 0;
const wikidata = (id) => typeof id === "string" && /^Q[1-9]\d*$/.test(id);

export function buildPack(groups, directory, source, target) {
  // Review files produced before language metadata was added were EN → CS.
  const pair = MovieGlossaryPairSchema.parse({
    from: source ?? groups[0]?.from ?? "en",
    to: target ?? groups[0]?.to ?? "cs",
  });
  const { from, to } = pair;
  for (const group of groups) {
    const legacy = group.from === undefined && group.to === undefined;
    if (
      legacy
        ? from !== "en" || to !== "cs"
        : group.from !== from || group.to !== to
    )
      throw new Error("Review language pair does not match the export");
  }
  const name = from + "-" + to;
  // Build from a fresh database. Never import SQL or a candidate database.
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      PRAGMA user_version=1;
      PRAGMA foreign_keys=ON;
      CREATE TABLE series (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL) STRICT;
      CREATE TABLE movies (tmdb INTEGER PRIMARY KEY, qid TEXT NOT NULL UNIQUE,
        year INTEGER NOT NULL, title TEXT NOT NULL, series INTEGER NOT NULL REFERENCES series) STRICT;
      CREATE TABLE terms (series INTEGER NOT NULL REFERENCES series, source TEXT NOT NULL,
        target TEXT NOT NULL, qid TEXT NOT NULL, revision INTEGER NOT NULL,
        PRIMARY KEY (series, source), UNIQUE (series, qid)) STRICT;
    `);
    const series = db.prepare("INSERT INTO series VALUES (?, ?)");
    const movie = db.prepare("INSERT INTO movies VALUES (?, ?, ?, ?, ?)");
    const term = db.prepare("INSERT INTO terms VALUES (?, ?, ?, ?, ?)");
    for (const [index, group] of groups.entries()) {
      if (!group.works.length || !group.name.trim())
        throw new Error("Missing series");
      series.run(index, group.name);
      for (const { tmdb, id, year, title } of group.works) {
        if (
          !positive(tmdb) ||
          !wikidata(id) ||
          !positive(year) ||
          year < 1888 ||
          year > 9999 ||
          !title.trim()
        )
          throw new Error("Invalid movie");
        movie.run(tmdb, id, year, title, index);
      }
      // Only a separate, explicit review admits a pair. A model vote is advisory.
      const pairs = group.candidates.filter(
        (c) => c.approved === true && !c.ambiguous,
      );
      const sources = new Set();
      for (const { source, target, id, revision } of pairs) {
        if (!wikidata(id) || !positive(revision))
          throw new Error("Missing provenance");
        const key = source.normalize("NFC").toLowerCase();
        if (sources.has(key)) throw new Error("Duplicate source in series");
        sources.add(key);
        term.run(index, source, target, id, revision);
      }
      for (const work of group.works) {
        const defaults = subtitleNames(work, from, to);
        const glossary = new SubtitleGlossary([], defaults, pairs);
        for (const { source, target } of pairs) {
          if (
            !glossary
              .relevant(source)
              .some((p) => p.source === source && p.target === target)
          )
            throw new Error(
              `Invalid or conflicting term for ${work.id}: ${source}`,
            );
        }
      }
    }
    const { movies, covered, terms } = db
      .prepare(
        `
      SELECT count(*) movies, count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM terms WHERE terms.series=movies.series
      )) covered, (SELECT count(*) FROM terms) terms FROM movies
    `,
      )
      .get();
    if (
      !terms ||
      db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok"
    )
      throw new Error("Empty or invalid pack");
    // The bundled copy is pure data. Only ship movie identities with usable terms.
    const distinct = new Map();
    const moviesWithTerms = [];
    const select = db.prepare(
      "SELECT qid, revision, source, target FROM terms WHERE series=? ORDER BY source",
    );
    for (const film of db.prepare("SELECT * FROM movies ORDER BY tmdb").all()) {
      const pairs = select.all(film.series);
      if (!pairs.length) continue;
      for (const { qid, revision, source, target } of pairs) {
        const row = [qid, revision, source, target];
        if (
          distinct.has(qid) &&
          JSON.stringify(distinct.get(qid)) !== JSON.stringify(row)
        ) {
          throw new Error("Conflicting translations for " + qid);
        }
        distinct.set(qid, row);
      }
      moviesWithTerms.push([
        film.tmdb,
        film.year,
        film.title,
        film.qid,
        ...pairs.map((p) => p.qid),
      ]);
    }
    const bundled = {
      ...pair,
      terms: [...distinct.values()],
      movies: moviesWithTerms,
    };
    mkdirSync(directory);
    writeFileSync(
      join(directory, name + ".json"),
      JSON.stringify(bundled) + "\n",
    );
    const file = join(directory, name + ".sqlite");
    db.prepare("VACUUM INTO ?").run(file);
    const bytes = readFileSync(file);
    const zipped = gzipSync(bytes, { level: 9 });
    const manifest = {
      schema: 1,
      draft: true,
      source: from,
      target: to,
      movies,
      covered,
      terms,
      file: name + ".sqlite.gz",
      bytes: zipped.length,
      unpackedBytes: bytes.length,
      sha256: createHash("sha256").update(zipped).digest("hex"),
    };
    writeFileSync(join(directory, manifest.file), zipped);
    writeFileSync(
      join(directory, "manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
    );
    return manifest;
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const [, , review, directory, ...languages] = process.argv;
  if (
    !review ||
    !directory ||
    (languages.length !== 0 && languages.length !== 2)
  )
    throw new Error(
      "Usage: node glossary-pack.mjs review.json NEW_DIRECTORY [FROM TO]",
    );
  console.log(
    buildPack(
      JSON.parse(readFileSync(review, "utf8")),
      directory,
      ...languages,
    ),
  );
}
