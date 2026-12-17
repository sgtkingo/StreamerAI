import { describe, expect, it } from "vitest";
import { type DiscoveryFilters } from "@streamer-ai/contracts";
import { OllamaAgentProvider } from "../src/integrations/ollama-agent-provider.js";
import {
  parseDiscoveryFilters,
  needsFilterModel,
  optionalStep,
} from "../src/services/discovery-filters.js";
import { parseThematicDiscoveryIntent } from "../src/services/thematic-discovery-intent.js";
import { WikipediaSearchProvider } from "../src/integrations/wikipedia-search-provider.js";
import {
  wikipediaHints,
  isDescription,
} from "../src/services/wikipedia-discovery.js";
import { discoveryInstructionPolicy } from "../src/services/discovery-instruction-policy.js";
import {
  AGENT_SCHEMA,
  parseAgentPlan,
} from "../src/services/live-content-coordinator.js";
import {
  TITLE_RECALL_EVAL_CASES,
  INTENT_EVAL_CASES,
  type IntentEvalCase,
} from "./harness-eval-cases.js";

const enabled = process.env.STREAMERAI_RUN_OLLAMA_EVAL === "1";
const config = {
  provider: "ollama" as const,
  model: process.env.STREAMERAI_OLLAMA_EVAL_MODEL ?? "qwen3.5:4b",
  baseUrl: "http://127.0.0.1:11434",
  minimumVersion: "0.5.0",
  contextTokens: 4096,
  maxOutputTokens: 512,
  timeoutMs: 55_000,
};
const agent = new OllamaAgentProvider({ config });
function context() {
  return {
    requestId: "experiment",
    profileId: "default",
    locale: "cs" as const,
    deadlineAt: new Date(Date.now() + 55000).toISOString(),
    secretRef: null,
    signal: AbortSignal.timeout(55000),
  };
}
function normalized(title: string | null) {
  return (
    title
      ?.normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/^(the|an|a) /, "") ?? null
  );
}
function correct(item: IntentEvalCase, actual: DiscoveryFilters) {
  const near = (a: number | null, b: number | null) =>
    a === b || (a !== null && b !== null && Math.abs(a - b) <= 1);
  return (
    item.kind === actual.kind &&
    near(item.yearFrom, actual.yearFrom) &&
    near(item.yearTo, actual.yearTo) &&
    normalized(item.similarTo) === normalized(actual.similarTo) &&
    normalized(item.person) === normalized(actual.person) &&
    item.includeGenres.length === actual.includeGenres.length &&
    item.includeGenres.every((group) =>
      actual.includeGenres.some((g) => group.includes(g)),
    ) &&
    item.excludeGenres.length === actual.excludeGenres.length &&
    item.excludeGenres.every((g) =>
      actual.excludeGenres.some((actual) => actual === g),
    )
  );
}
function report(name: string, rows: { ok: boolean; ms: number }[]) {
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  const time = (p: number) =>
    Math.round(times[Math.ceil(times.length * p) - 1]!);
  console.info(name, {
    correct: rows.filter((r) => r.ok).length,
    total: rows.length,
    p50: time(0.5),
    p95: time(0.95),
    max: time(1),
  });
}
async function memory() {
  const body = (await (await fetch(config.baseUrl + "/api/ps")).json()) as {
    models: {
      name: string;
      digest: string;
      size_vram: number;
      context_length: number;
    }[];
  };
  const m = body.models.find((m) => m.name === config.model);
  expect(m).toBeDefined();
  console.info(
    config.model,
    m?.digest,
    m?.size_vram,
    "VRAM bytes",
    m?.context_length,
    "ctx",
  );
}

describe.runIf(enabled)("experimental discovery harness", () => {
  it("scores all filters, separately on unseen requests", async () => {
    const rows = [];
    const baseline = [];
    const routed = [];
    let errors = 0;
    for (const item of INTENT_EVAL_CASES) {
      const before = performance.now();
      const regex = parseThematicDiscoveryIntent(item.message);
      baseline.push({
        ok:
          !!regex &&
          correct(item, {
            kind: regex.kind ?? "any",
            includeGenres: regex.genres as DiscoveryFilters["includeGenres"],
            excludeGenres: [],
            yearFrom: null,
            yearTo: null,
            similarTo: null,
            person: null,
          }),
        ms: performance.now() - before,
      });
      const start = performance.now();
      let ok = false;
      try {
        const filters = await parseDiscoveryFilters(
          agent,
          config.model,
          item.message,
          optionalStep(context(), Date.now(), 10000)!,
        );
        ok = correct(item, filters);
        if (!ok && item.split === "tuning") console.info(item.message, filters);
      } catch {
        errors++;
      }
      rows.push({ ok, ms: performance.now() - start, split: item.split });
      routed.push({
        ...(needsFilterModel(item.message, regex)
          ? rows.at(-1)!
          : baseline.at(-1)!),
        split: item.split,
      });
    }
    report("regex", baseline);
    report("all", rows);
    report("production routing", routed);
    report(
      "production holdout",
      routed.filter((r) => r.split === "holdout"),
    );
    report(
      "tuning",
      rows.filter((r) => r.split === "tuning"),
    );
    const unseen = rows.filter((r) => r.split === "holdout");
    report("holdout", unseen);
    console.info("invalid", errors);
    await memory();
    expect(errors).toBe(0);
    expect(
      routed.filter((r) => r.split === "holdout" && r.ok).length /
        unseen.length,
    ).toBeGreaterThanOrEqual(0.9);
    expect(
      unseen.filter((r) => r.ok).length / unseen.length,
    ).toBeGreaterThanOrEqual(0.9);
  }, 650_000);
  it.runIf(process.env.STREAMERAI_RUN_WIKIPEDIA_EVAL === "1")(
    "compares first guesses with Wikipedia-assisted title recall",
    async () => {
      const rows = [];
      let http = 0,
        limited = 0,
        hits = 0,
        reranked = 0,
        attempted = 0,
        errors = 0;
      const provider = new WikipediaSearchProvider(async (url, options) => {
        http++;
        const response = await fetch(url, options);
        if (response.status === 429) limited++;
        if (response.ok) hits++;
        return response;
      });
      const policy = discoveryInstructionPolicy({ ...config, locale: "cs" });
      for (const item of TITLE_RECALL_EVAL_CASES) {
        const message = item.description;
        const ctx = context();
        const start = performance.now();
        let original = "",
          title = "",
          baselineMs = 0;
        try {
          const result = await agent.generateStructured(
            {
              model: config.model,
              messages: [
                { role: "system", content: policy.instruction },
                { role: "system", content: policy.displayInstruction },
                { role: "user", content: message },
              ],
              outputSchemaName: "streamer_ai_discovery_candidates",
              outputJsonSchema: AGENT_SCHEMA,
              temperature: policy.temperature,
              allowedToolNames: [],
              maxOutputTokens: 512,
            },
            ctx,
          );
          const own = parseAgentPlan(result.output).candidates;
          baselineMs = performance.now() - start;
          original = title = own[0]!.title;
          if (isDescription(message)) {
            attempted++;
            const hints = await wikipediaHints(
              agent,
              provider,
              config.model,
              message,
              own,
              optionalStep(ctx, Date.now(), 14000)!,
            );
            if (hints?.length) {
              title = hints[0]!.title;
              reranked++;
            }
          }
        } catch {
          errors++;
        }
        const elapsed = performance.now() - start;
        const ok = (value: string) =>
          item.acceptedTitles.includes(
            normalized(value.replace(/\s*\((?:\d{4} ?)?(?:film)?\)$/i, "")) ??
              "",
          );
        rows.push({
          recent: item.recent,
          split: item.split,
          ok: ok(title),
          ms: elapsed,
          baseline: { ms: baselineMs || elapsed, ok: ok(original) },
        });
      }
      for (const [name, subset] of Object.entries({
        all: rows,
        recent: rows.filter((r) => r.recent),
        older: rows.filter((r) => !r.recent),
        holdout: rows.filter((r) => r.split === "holdout"),
      })) {
        report(
          "memory " + name,
          subset.map((r) => r.baseline),
        );
        report("web " + name, subset);
      }
      console.info({ attempted, http, hits, limited, reranked, errors });
      await memory();
      expect(reranked).toBeGreaterThan(0);
      expect(rows.filter((r) => r.ok).length).toBeGreaterThanOrEqual(
        rows.filter((r) => r.baseline.ok).length,
      );
    },
    1_800_000,
  );
});
