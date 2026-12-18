import { expect, it } from "vitest";
import { summarize, compare, routedFilters } from "./benchmark-report.js";
import { INTENT_EVAL_CASES } from "./harness-eval-cases.js";

it("compares the same examples, accounts for invalid output and rejects missing cases", () => {
  const a = { suite: "recall", index: 0, ok: true, ms: 100, outputTokens: 20 };
  const b = {
    ...a,
    index: 1,
    ok: false,
    ms: 300,
    outputTokens: 0,
    error: "INCOMPLETE",
  };
  expect(summarize([a, b])).toEqual({
    correct: 1,
    total: 2,
    errors: 1,
    p50: 100,
    p95: 300,
    outputTokensPerSecond: 50,
  });
  expect(
    compare(
      [a, b],
      [
        { ...b, ok: true },
        { ...a, ok: false },
      ],
    ),
  ).toMatchObject({ wins: [0], regressions: [1], correctDelta: 0 });
  expect(() => compare([a, b], [b])).toThrow();
  expect(() =>
    compare([{ ...a, split: "tuning" }], [{ ...a, split: "holdout" }]),
  ).toThrow();
});
it("scores the production filter route while preserving holdouts and the raw failures", () => {
  const rows = INTENT_EVAL_CASES.map((item, index) => ({
    suite: "filters",
    index,
    ok: false,
    ms: 400,
    outputTokens: 0,
    error: "test",
    split: item.split,
  }));
  const replay = routedFilters(rows);
  expect(replay.length).toBe(50);
  expect(replay.filter((row) => row.split === "holdout")).toHaveLength(20);
  expect(summarize(replay).correct).toBeGreaterThan(0);
  expect(summarize(rows).errors).toBe(50);
});
