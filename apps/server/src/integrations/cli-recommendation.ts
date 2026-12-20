import {
  CliRecommendationSchema,
  CliRecommendationJsonSchema,
} from "@streamer-ai/contracts";
import type { AgentModelCatalog } from "./agent-model-catalog.js";
import type { AgentSession } from "./local-agent-host.js";
import { readinessRequest } from "./local-chat-messages.js";

// The default model can only select a catalog ID and supported effort.
// Never take commands, endpoints, permissions or authentication from the answer.
export async function recommendCliModel(
  catalog: AgentModelCatalog,
  session: AgentSession,
  signal: AbortSignal,
) {
  if (
    catalog.status !== "available" ||
    catalog.source !== "local" ||
    !catalog.models.length
  )
    throw Error("No verified model catalog.");
  const candidates = catalog.models
    .slice(0, 100)
    .map(({ id, reasoningEfforts }) => ({ id, reasoningEfforts }));
  const prompt = [
    "Select one model for StreamerAI, a multilingual film search app. Return only JSON with model and reasoningEffort from one catalog entry.",
    "Prioritize low latency, minimal output and low token use for structured filters, film identification and title matching in Czech, English and German. Prefer low or no reasoning where reliable. Avoid expensive coding and long reasoning models. Do not use tools.",
    JSON.stringify(candidates),
  ].join("\n");
  signal.throwIfAborted();
  const raw = await session.sendMessage(
    prompt,
    CliRecommendationJsonSchema,
    signal,
  );
  const choice = CliRecommendationSchema.parse(JSON.parse(raw));
  if (
    !candidates.some(
      (m) =>
        m.id === choice.model &&
        m.reasoningEfforts.includes(choice.reasoningEffort),
    )
  )
    throw Error("Unsupported recommendation.");
  signal.throwIfAborted();
  const test = readinessRequest(choice.model);
  const reply = await session.sendMessage(
    test.messages[0]!.content,
    test.outputJsonSchema,
    signal,
    choice,
  );
  if (JSON.parse(reply)?.ready !== true)
    throw Error("Selected model did not respond.");
  return choice;
}

// OpenAI structured outputs require all declared properties to be required
// and every nested object to be closed. Leave the shared schema untouched.
export function codexSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(codexSchema);
  if (!value || typeof value !== "object") return value;
  const obj = Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => k !== "$schema")
      .map(([k, v]) => [k, codexSchema(v)]),
  );
  return obj.type === "object"
    ? {
        ...obj,
        additionalProperties: false,
        required: Object.keys(obj.properties ?? {}),
      }
    : obj;
}
