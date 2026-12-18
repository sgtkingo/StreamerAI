import { titleSource } from "./harness-scoring.js";
import { describe, expect, it } from "vitest";
import { OllamaAgentProvider } from "../src/integrations/ollama-agent-provider.js";
import { suggestSource } from "../src/services/source-ai-pick.js";
import {
  SOURCE_BATCH_EVAL_CASES,
  SOURCE_EVAL_CASES,
} from "./harness-eval-cases.js";

// Opt-in quality evaluation of AI source selection against an installed model.
// No app credentials or external providers are used.
const enabled = process.env.STREAMERAI_RUN_OLLAMA_EVAL === "1";

const inference = {
  provider: "ollama" as const,
  baseUrl: "http://127.0.0.1:11434",
  model: process.env.STREAMERAI_OLLAMA_EVAL_MODEL ?? "qwen3.5:4b",
  minimumVersion: "0.5.0",
  contextTokens: 4096,
  maxOutputTokens: 512,
  timeoutMs: 60_000,
};

describe.runIf(enabled)("Ollama source selection quality", () => {
  for (const { name, cases } of [
    { name: "original", cases: SOURCE_EVAL_CASES },
    { name: "eight files", cases: SOURCE_BATCH_EVAL_CASES },
  ]) {
    it(
      `selects the matching source in at least 90% of ${name} cases`,
      async () => {
        const agent = new OllamaAgentProvider({ config: inference });
        const failures: string[] = [];
        const durations: number[] = [];
        for (const item of cases) {
          const start = performance.now();
          const sources = item.sources.map(titleSource);
          let actual: string;
          try {
            const { sourceId } = await suggestSource(
              agent,
              {
                title: {
                  title: item.title,
                  originalTitle: item.originalTitle ?? null,
                  year: item.year,
                  kind: item.season === undefined ? "movie" : "series",
                },
                ...(item.season !== undefined && item.episode !== undefined
                  ? {
                      episode: {
                        seasonNumber: item.season,
                        episodeNumber: item.episode,
                      },
                    }
                  : {}),
                sources,
                model: inference.model,
                contextTokens: inference.contextTokens,
              },
              {
                requestId: "source-eval",
                profileId: "default",
                locale: "cs",
                deadlineAt: new Date(Date.now() + 60_000).toISOString(),
                secretRef: null,
              },
            );
            actual = String(
              sourceId === null
                ? null
                : sources.findIndex((source) => source.id === sourceId),
            );
          } catch (error) {
            actual = String(error);
          }
          durations.push(Math.round(performance.now() - start));
          if (actual !== String(item.expected))
            failures.push(
              `${item.title}: expected ${item.expected}, received ${actual}`,
            );
        }
        durations.sort((a, b) => a - b);
        console.info(
          `${inference.model} (${name}): ${cases.length - failures.length}/${cases.length}, p50 ${durations[Math.ceil(cases.length * 0.5) - 1]} ms, p95 ${durations[Math.ceil(cases.length * 0.95) - 1]} ms`,
          failures,
        );
        expect(failures.length, failures.join("\n")).toBeLessThanOrEqual(
          Math.floor(cases.length * 0.1),
        );
      },
      cases.length * inference.timeoutMs,
    );
  }
});
