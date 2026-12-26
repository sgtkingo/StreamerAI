import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { buildPack } from "./glossary-pack.mjs";

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "streamer-glossary-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const movie = (tmdb) => ({
    tmdb,
    title: "Example",
    id: "Q" + tmdb,
    year: 2001,
  });
  const candidate = {
    id: "Q10",
    revision: 123,
    source: "Snow White",
    target: "Sněhurka",
    approved: true,
  };
  const groups = [
    { name: "A", works: [movie(1), movie(2)], candidates: [candidate] },
    { name: "B", works: [movie(3)], candidates: [] },
  ];
  return { dir: join(root, "demo"), groups, candidate };
}

test("exports an explicit direction, validates language codes and uses only matching defaults", (t) => {
  const { dir, groups, candidate } = setup(t);
  groups[0].works[0].title = "Harry Potter";
  candidate.source = "Hogwarts";
  candidate.target = "Poudlard";
  for (const group of groups) Object.assign(group, { from: "en", to: "fr" });
  for (const pair of [
    ["en", "en"],
    ["en", "xx"],
    ["../en", "cs"],
  ])
    assert.throws(() => buildPack(groups, dir, ...pair));
  const manifest = buildPack(groups, dir, "en", "fr");
  assert.equal(manifest.file, "en-fr.sqlite.gz");
  assert.equal(manifest.source, "en");
  assert.equal(manifest.target, "fr");
  const data = JSON.parse(readFileSync(join(dir, "en-fr.json"), "utf8"));
  assert.equal(data.from, "en");
  assert.equal(data.to, "fr");
  assert.equal(data.terms[0][3], "Poudlard");
  assert.equal(existsSync(join(dir, "en-cs.json")), false);
});

test("inherits the review direction and rejects mixed or relabeled reviews", (t) => {
  const { dir, groups, candidate } = setup(t);
  candidate.source = "Schneewittchen";
  candidate.target = "Blanche Neige";
  for (const group of groups) Object.assign(group, { from: "de", to: "fr" });
  assert.throws(() => buildPack(groups, dir, "en", "cs"), /language pair/);
  const legacy = structuredClone(groups);
  delete legacy[1].from;
  delete legacy[1].to;
  assert.throws(() => buildPack(legacy, dir), /language pair/);
  groups[1].to = "cs";
  assert.throws(() => buildPack(groups, dir), /language pair/);
  groups[1].to = "fr";
  assert.equal(buildPack(groups, dir).file, "de-fr.sqlite.gz");
});

test("package is reproducible and only explicit decisions reach the correct movies", (t) => {
  const { dir, groups, candidate } = setup(t);
  groups[1].candidates.push(
    { ...candidate, approved: false, suggested: true },
    { ...candidate, approved: "true" },
    { ...candidate, ambiguous: true },
  );
  groups[1].modelReview = { extra: [candidate] };
  const first = buildPack(groups, dir);
  const second = buildPack(groups, dir + "-other");
  assert.deepEqual(first, second);
  assert.throws(() => buildPack(groups, dir), { code: "EEXIST" });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  assert.deepEqual(manifest, first);
  assert.equal(manifest.draft, true);
  assert.equal(manifest.movies, 3);
  assert.equal(manifest.covered, 2);
  assert.equal(manifest.terms, 1);
  const bundled = JSON.parse(readFileSync(join(dir, "en-cs.json"), "utf8"));
  assert.deepEqual(bundled.terms, [["Q10", 123, "Snow White", "Sněhurka"]]);
  assert.deepEqual(bundled.movies, [
    [1, 2001, "Example", "Q1", "Q10"],
    [2, 2001, "Example", "Q2", "Q10"],
  ]);
  const packed = readFileSync(join(dir, manifest.file));
  assert.equal(
    createHash("sha256").update(packed).digest("hex"),
    manifest.sha256,
  );
  const filename = join(dir, "en-cs.sqlite");
  assert.deepEqual(gunzipSync(packed), readFileSync(filename));
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.equal(
      db.prepare("PRAGMA integrity_check").get().integrity_check,
      "ok",
    );
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    const rows = db
      .prepare(
        "SELECT tmdb,source,target,revision FROM movies JOIN terms USING(series) ORDER BY tmdb",
      )
      .all();
    assert.deepEqual(
      rows.map((r) => Object.values(r)),
      [
        [1, "Snow White", "Sněhurka", 123],
        [2, "Snow White", "Sněhurka", 123],
      ],
    );
  } finally {
    db.close();
  }
});

test("reject missing provenance, invalid names, conflicting entries and duplicate identities before writing", (t) => {
  const { dir, groups, candidate } = setup(t);
  const rejects = (adjust) => {
    const data = structuredClone(groups);
    adjust(data[0]);
    assert.throws(() => buildPack(data, dir));
    assert.equal(existsSync(dir), false);
  };
  rejects((g) => (g.candidates[0].revision = null));
  rejects((g) => (g.candidates[0].approved = false));
  rejects((g) => (g.candidates[0].source = "a\nb"));
  rejects((g) =>
    g.candidates.push({
      ...candidate,
      id: "Q11",
      source: "snow white",
      target: "Jiná",
    }),
  );
  rejects((g) => (g.works[0].tmdb = 3));
  groups[1].candidates.push({ ...candidate, target: "Jiný překlad" });
  assert.throws(() => buildPack(groups, dir), /Conflicting translations/);
  groups[1].candidates.pop();
  rejects((g) => {
    g.works[0].title = "Harry Potter";
    g.candidates[0].source = "Hogwarts";
  });
});
