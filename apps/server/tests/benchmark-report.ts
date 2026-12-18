import type { DiscoveryFilters } from "@streamer-ai/contracts";
import { needsFilterModel } from "../src/services/discovery-filters.js";
import { parseThematicDiscoveryIntent } from "../src/services/thematic-discovery-intent.js";
import { INTENT_EVAL_CASES } from "./harness-eval-cases.js";
import { correct } from "./harness-scoring.js";

export interface Measurement {
  suite: string;
  index: number;
  split?: string;
  ok: boolean;
  ms: number;
  outputTokens: number;
  error?: string;
}

// Replay the same decisions used in discovery without a second model call.
export function routedFilters(rows: Measurement[]) {
  return rows
    .filter((row) => row.suite === "filters")
    .map((row) => {
      const item = INTENT_EVAL_CASES[row.index]!;
      const regex = parseThematicDiscoveryIntent(item.message);
      if (needsFilterModel(item.message, regex))
        return { ...row, suite: "routed" };
      const ok =
        !!regex &&
        correct(item, {
          kind: regex.kind ?? "any",
          includeGenres: regex.genres as DiscoveryFilters["includeGenres"],
          excludeGenres: [],
          yearFrom: null,
          yearTo: null,
          similarTo: null,
          person: null,
        });
      return {
        suite: "routed",
        index: row.index,
        split: row.split,
        ok,
        ms: 0,
        outputTokens: 0,
      };
    });
}

export function summarize(rows: Measurement[]) {
  if (!rows.length) throw Error("Empty suite");
  const times = rows.map((x) => x.ms).sort((a, b) => a - b);
  const sum = (field: "ms" | "outputTokens") =>
    rows.reduce((a, b) => a + b[field], 0);
  return {
    correct: rows.filter((x) => x.ok).length,
    total: rows.length,
    errors: rows.filter((x) => x.error).length,
    p50: times[Math.ceil(times.length * 0.5) - 1]!,
    p95: times[Math.ceil(times.length * 0.95) - 1]!,
    outputTokensPerSecond:
      Math.round((10000 * sum("outputTokens")) / Math.max(1, sum("ms"))) / 10,
  };
}
export function compare(rows: Measurement[], baseline: Measurement[]) {
  const group = rows[0]!.suite;
  const previous = baseline.filter(
    (x) => x.suite === group && rows.some((r) => r.index === x.index),
  );
  const expected = new Map(previous.map((x) => [x.index, x]));
  if (
    expected.size !== rows.length ||
    previous.length !== rows.length ||
    rows.some((r) => expected.get(r.index)?.split !== r.split)
  )
    throw Error("Missing or incompatible baseline cases for " + group);
  const now = summarize(rows),
    then = summarize(previous);
  return {
    wins: rows
      .filter((r) => r.ok && !expected.get(r.index)!.ok)
      .map((r) => r.index),
    regressions: rows
      .filter((r) => !r.ok && expected.get(r.index)!.ok)
      .map((r) => r.index),
    correctDelta: now.correct - then.correct,
    p50DeltaMs: now.p50 - then.p50,
    p95DeltaMs: now.p95 - then.p95,
  };
}
