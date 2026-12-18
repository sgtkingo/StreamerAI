import type { AgentGenerationRequest } from "@streamer-ai/contracts";

export function readinessRequest(model: string): AgentGenerationRequest {
  return {
    model,
    messages: [{ role: "user", content: 'Return {"ready":true}.' }],
    outputSchemaName: "agent_ready",
    outputJsonSchema: {
      type: "object",
      properties: { ready: { type: "boolean" } },
      required: ["ready"],
    },
    allowedToolNames: [],
    temperature: 0,
    maxOutputTokens: 32,
  };
}

// Some GGUF templates only accept one system turn, at the beginning.
// Keep tool output at user privilege for runtimes without tool calls.
export function localChatMessages({ messages }: AgentGenerationRequest) {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const turns = messages
    .filter((m) => m.role !== "system")
    .map(({ role, content }) => ({
      role: role === "tool" ? ("user" as const) : role,
      content,
    }));
  if (system) turns.unshift({ role: "system", content: system });
  return turns;
}
