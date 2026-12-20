// Offline, backend-neutral evaluation. Run from the repository root with pnpm benchmark.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  type Measurement,
  compare,
  routedFilters,
  summarize,
} from "./benchmark-report.js";
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
import { freemem, cpus } from "node:os";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { AgentProvider, ProviderContext } from "@streamer-ai/contracts";
import { LlamaServer } from "../src/integrations/llama-server.js";
import { readinessRequest } from "../src/integrations/local-chat-messages.js";
import { OllamaAgentProvider } from "../src/integrations/ollama-agent-provider.js";
import { parseDiscoveryFilters } from "../src/services/discovery-filters.js";
import { suggestSource } from "../src/services/source-ai-pick.js";
import { discoveryInstructionPolicy } from "../src/services/discovery-instruction-policy.js";
import {
  AGENT_SCHEMA,
  FOLLOW_UP_SCHEMA,
  parseAgentPlan,
} from "../src/services/live-content-coordinator.js";
import {
  isDescription,
  wikipediaHints,
} from "../src/services/wikipedia-discovery.js";
import { WikipediaSearchProvider } from "../src/integrations/wikipedia-search-provider.js";
import { correct, normalized, titleSource } from "./harness-scoring.js";
import {
  INTENT_EVAL_CASES,
  SOURCE_EVAL_CASES,
  SOURCE_BATCH_EVAL_CASES,
  TITLE_RECALL_EVAL_CASES,
} from "./harness-eval-cases.js";

const string = { type: "string" } as const;
const { values: args } = parseArgs({
  options: {
    engine: string,
    model: string,
    server: string,
    gguf: string,
    port: string,
    out: string,
    baseline: string,
    limit: string,
    suites: string,
    context: string,
    wikipedia: { type: "boolean" },
    gate: { type: "boolean" },
    help: { type: "boolean" },
  },
});
const engine = args.engine ?? "ollama";
const model = args.model ?? (args.gguf ? basename(args.gguf) : "qwen3.5:4b");
const port = Number(args.port ?? 11434);
const contextTokens = Number(args.context ?? 4096);
const limit = Number(args.limit ?? 100000);
const suites = (args.suites ?? "filters,sources,batch,recall").split(",");
const usage =
  "pnpm benchmark --engine ollama [--model TAG --port PORT] or --engine cpu|cuda|vulkan --server PATH --gguf FILE [--model LABEL] [--context 4096] [--limit N] [--suites filters,sources,batch,recall] [--out FILE] [--baseline FILE] [--gate] [--wikipedia]";
if (args.help) {
  console.log(usage);
  process.exit(0);
}
if (
  args.out &&
  (!args.out.toLowerCase().endsWith(".json") ||
    [args.baseline, args.server, args.gguf].some(
      (file) =>
        file &&
        resolve(file).toLowerCase() === resolve(args.out!).toLowerCase(),
    ))
)
  throw Error("Choose a separate JSON output file");
if (
  !Number.isInteger(contextTokens) ||
  contextTokens < 2048 ||
  contextTokens > 131072 ||
  !Number.isInteger(limit) ||
  limit < 1 ||
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535 ||
  new Set(suites).size !== suites.length ||
  suites.some((s) => !["filters", "sources", "batch", "recall"].includes(s)) ||
  !["cpu", "cuda", "vulkan", "ollama"].includes(engine) ||
  (engine !== "ollama" && (!args.server || !args.gguf || args.port)) ||
  (engine === "ollama" && (args.gguf || args.server))
)
  throw Error(usage);
if ((args.gate && args.limit) || (args.wikipedia && !suites.includes("recall")))
  throw Error("Gates require complete suites and Wikipedia requires recall");
const config = {
  model,
  contextTokens,
  provider: "ollama" as const,
  baseUrl: "http://127.0.0.1:" + port,
  timeoutMs: 60000,
  maxOutputTokens: 512,
  minimumVersion: "0.5.0",
};
const managed =
  engine === "ollama"
    ? null
    : new LlamaServer({
        model,
        executable: args.server!,
        file: args.gguf!,
        backend: engine as "cpu" | "cuda" | "vulkan",
        contextTokens,
        maxOutputTokens: 512,
      });
const backend: AgentProvider = managed ?? new OllamaAgentProvider({ config });
const policy = discoveryInstructionPolicy({ ...config, locale: "cs" });
const fixtures = [
  INTENT_EVAL_CASES,
  SOURCE_EVAL_CASES,
  SOURCE_BATCH_EVAL_CASES,
  TITLE_RECALL_EVAL_CASES,
];
const digest = createHash("sha256")
  .update(JSON.stringify(fixtures))
  .digest("hex");
const baseline = args.baseline
  ? (JSON.parse(await readFile(args.baseline, "utf8")) as {
      version: number;
      digest: string;
      contextTokens: number;
      maxOutputTokens: number;
      model: string;
      engine: string;
      rows: Measurement[];
    })
  : null;
if (
  baseline &&
  (baseline.version !== 1 ||
    baseline.digest !== digest ||
    baseline.contextTokens !== contextTokens ||
    baseline.maxOutputTokens !== 512 ||
    !Array.isArray(baseline.rows))
)
  throw Error("Baseline fixtures, format or token limits differ");
if (baseline && !baseline.rows.some((r) => r.suite === "routed"))
  baseline.rows.push(...routedFilters(baseline.rows));
async function fileHash(path: string) {
  const hash = createHash("sha256");
  for await (const data of createReadStream(path)) hash.update(data);
  return hash.digest("hex");
}
async function ollamaInfo() {
  const get = async (path: string) =>
    (
      await fetch(config.baseUrl + path, {
        signal: AbortSignal.timeout(6000),
        redirect: "error",
      })
    ).json() as Promise<{
      version?: string;
      models?: { name: string; digest: string }[];
    }>;
  const info = (await get("/api/tags")).models?.find((x) => x.name === model);
  if (!info)
    throw Error("Install the exact Ollama model tag before benchmarking");
  return {
    digest: info.digest,
    version: (await get("/api/version")).version,
    resident: (await get("/api/ps")).models?.some((m) => m.name === model),
  };
}
const info = managed
  ? {
      digest: await fileHash(args.gguf!),
      executableSha256: await fileHash(args.server!),
      resident: false,
    }
  : await ollamaInfo();
let gpu: string | null = null;
let startMiB: number | null = null,
  peakMiB: number | null = null;
try {
  const sample = execFileSync(
    "nvidia-smi",
    [
      "--query-gpu=name,memory.used",
      "--format=csv,noheader,nounits",
      "-i",
      "0",
    ],
    { windowsHide: true, timeout: 3000, encoding: "utf8" },
  );
  const parts = sample.trim().split(",");
  gpu = parts[0] ?? null;
  if (Number.isFinite(Number(parts[1]))) startMiB = peakMiB = Number(parts[1]);
} catch {
  /* No NVIDIA telemetry on this host. */
}
const monitor = gpu
  ? spawn(
      "nvidia-smi",
      [
        "--query-gpu=memory.used",
        "--format=csv,noheader,nounits",
        "-i",
        "0",
        "-lms",
        "350",
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
    )
  : null;
monitor?.on("error", () => {
  peakMiB = null;
});
monitor?.stdout.on("data", (chunk) => {
  for (const n of String(chunk).trim().split(/\s+/).map(Number))
    if (Number.isFinite(n)) peakMiB = Math.max(peakMiB ?? 0, n);
});
const initial = freemem();
let min = initial;
const sampler = setInterval(() => {
  min = Math.min(min, freemem());
}, 350);
const rows: Measurement[] = [];
const summaries: Record<string, unknown> = {};
let tokens = 0;
const agent: AgentProvider = {
  descriptor: () => backend.descriptor(),
  health: (c) => backend.health(c),
  capabilities: (c) => backend.capabilities(c),
  async generateStructured<T>(
    r: Parameters<AgentProvider["generateStructured"]>[0],
    c: ProviderContext,
  ) {
    const response = await backend.generateStructured<T>(r, c);
    tokens += response.outputTokens ?? 0;
    if (response.finishReason !== "completed") throw Error("INCOMPLETE");
    return response;
  },
};
function ctx(ms: number): ProviderContext {
  return {
    profileId: "default",
    locale: "cs",
    secretRef: null,
    requestId: "benchmark",
    deadlineAt: new Date(Date.now() + ms).toISOString(),
    signal: AbortSignal.timeout(ms),
  };
}
function report(name: string, subset: typeof rows) {
  const delta =
    baseline &&
    (!name.startsWith("wikipedia") ||
      baseline.rows.some((r) => r.suite === "wikipedia"))
      ? compare(subset, baseline.rows)
      : null;
  const value = { ...summarize(subset), ...(delta ? { delta } : {}) };
  console.log(name, JSON.stringify(value));
  summaries[name] = value;
  return value;
}
const search = new WikipediaSearchProvider();
let firstMs = 0;
let reranked = 0;
try {
  const start = performance.now();
  const ready = await agent.generateStructured<{ ready: boolean }>(
    readinessRequest(model),
    ctx(90000),
  );
  firstMs = Math.round(performance.now() - start);
  if (ready.output.ready !== true) throw Error("Readiness failed");
  console.log(engine, model, info, "firstMs", firstMs);
  for (const suite of suites) {
    const items = fixtures[
      ["filters", "sources", "batch", "recall"].indexOf(suite)
    ]!.slice(0, limit);
    for (const [index, item] of items.entries()) {
      const start = performance.now();
      tokens = 0;
      let ok = false,
        error: string | undefined;
      const split = "split" in item ? item.split : undefined;
      try {
        if ("message" in item)
          ok = correct(
            item,
            await parseDiscoveryFilters(agent, model, item.message, ctx(10000)),
          );
        else if ("sources" in item) {
          const sources = item.sources.map(titleSource);
          const result = await suggestSource(
            agent,
            {
              model,
              contextTokens,
              sources,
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
            },
            ctx(60000),
          );
          ok =
            (result.sourceId === null
              ? null
              : sources.findIndex((s) => s.id === result.sourceId)) ===
            item.expected;
        } else {
          const identify = policy.identify && isDescription(item.description);
          const result = await agent.generateStructured(
            {
              model,
              messages: [
                {
                  role: "system",
                  content: identify ? policy.identify! : policy.instruction,
                },
                { role: "system", content: policy.displayInstruction },
                { role: "user", content: item.description },
              ],
              outputSchemaName: "streamer_ai_discovery_candidates",
              outputJsonSchema: identify ? FOLLOW_UP_SCHEMA : AGENT_SCHEMA,
              temperature: policy.temperature,
              allowedToolNames: [],
              maxOutputTokens: 512,
            },
            ctx(55000),
          );
          const own = parseAgentPlan(result.output).candidates;
          const matches = (title: string) =>
            item.acceptedTitles.includes(
              normalized(title.replace(/\s*\((?:\d{4} ?)?(?:film)?\)$/i, "")) ??
                "",
            );
          ok = matches(own[0]!.title);
          if (args.wikipedia) {
            rows.push({
              suite,
              index,
              split,
              ok,
              ms: Math.round(performance.now() - start),
              outputTokens: tokens,
            });
            const hints = isDescription(item.description)
              ? await wikipediaHints(
                  agent,
                  search,
                  model,
                  item.description,
                  own,
                  ctx(14000),
                )
              : null;
            if (hints?.length) reranked++;
            ok = matches(hints?.[0]?.title ?? own[0]!.title);
          }
        }
      } catch (e) {
        error =
          e instanceof Error && /^[A-Z_0-9]+$/.test(e.message)
            ? e.message
            : e instanceof Error
              ? e.name
              : "Error";
        ok = false;
      }
      const elapsed = Math.round(performance.now() - start);
      if (
        suite === "recall" &&
        args.wikipedia &&
        !(rows.at(-1)?.suite === suite && rows.at(-1)?.index === index)
      )
        rows.push({
          suite,
          index,
          split,
          ok: false,
          ms: elapsed,
          outputTokens: tokens,
          error,
        });
      rows.push({
        suite: suite === "recall" && args.wikipedia ? "wikipedia" : suite,
        index,
        split,
        ok,
        ms: elapsed,
        outputTokens: tokens,
        error,
      });
    }
    if (suite === "filters") rows.push(...routedFilters(rows));
    for (const group of suite === "recall" && args.wikipedia
      ? [suite, "wikipedia"]
      : suite === "filters"
        ? [suite, "routed"]
        : [suite]) {
      const results = rows.filter((x) => x.suite === group);
      const all = report(group, results);
      const held = results.filter((x) => x.split === "holdout");
      const score = held.length ? report(group + "-holdout", held) : all;
      if (
        args.gate &&
        (all.errors ||
          (suite !== "recall" && score.correct / score.total < 0.9) ||
          (score.delta && score.delta.correctDelta < 0) ||
          (group === "wikipedia" &&
            (!reranked ||
              all.correct <
                rows.filter((r) => r.suite === "recall" && r.ok).length)))
      )
        process.exitCode = 1;
    }
  }
  await delay(400);
  const memory = {
    gpu,
    baselineMiB: startMiB,
    peakMiB,
    deltaMiB: peakMiB !== null && startMiB !== null ? peakMiB - startMiB : null,
    systemRamDeltaMiB: Math.round((initial - min) / 1048576),
  };
  console.log(memory);
  if (args.wikipedia) console.log("Wikipedia reranked", reranked);
  if (args.out)
    await writeFile(
      args.out,
      JSON.stringify(
        {
          version: 1,
          ...(args.wikipedia ? { reranked } : {}),
          measuredAt: new Date().toISOString(),
          digest,
          engine,
          model,
          info,
          baseline: baseline
            ? { engine: baseline.engine, model: baseline.model }
            : null,
          policyTier: policy.tier,
          contextTokens,
          maxOutputTokens: 512,
          firstMs,
          cpu: cpus()[0]?.model,
          memory,
          summaries,
          rows,
        },
        null,
        2,
      ) + "\n",
    );
} finally {
  clearInterval(sampler);
  monitor?.kill();
  await managed?.close();
}
