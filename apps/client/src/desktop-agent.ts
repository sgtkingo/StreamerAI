import { randomUUID } from "node:crypto";
import {
  LocalAgentHost,
  type LocalAgentName,
} from "../../server/src/integrations/local-agent-host.js";
import { REASONING_EFFORTS } from "../../server/src/integrations/agent-model-catalog.js";
import type {
  DesktopTask,
  DesktopTurn,
} from "../../server/src/integrations/desktop-agent-host.js";

export type AgentPost = (
  action: "connect" | "disconnect" | "poll" | "reply",
  data: object,
  signal: AbortSignal,
) => Promise<{ task?: DesktopTask | null }>;

// Only main-process code constructs this host. Never accept a command, argument
// list, filesystem path or a thread ID to resume from the paired server.
export class ClientAgent {
  private readonly channel = randomUUID();
  private readonly stop = new AbortController();
  private readonly turns = new Map<string, AbortController>();
  private readonly models = new Set<string>();
  constructor(
    private readonly provider: LocalAgentName,
    private readonly host: LocalAgentHost,
    private readonly post: AgentPost,
  ) {}
  private request(action: Parameters<AgentPost>[0], data: object = {}) {
    return this.post(
      action,
      { provider: this.provider, channel: this.channel, ...data },
      action === "disconnect"
        ? AbortSignal.timeout(3000)
        : AbortSignal.any([this.stop.signal, AbortSignal.timeout(25_000)]),
    );
  }
  async start(onStop: () => void) {
    const catalog = await this.host.listModels(this.provider, true);
    if (catalog.status !== "available" || !catalog.models.length) return false;
    for (const model of catalog.models) this.models.add(model.id);
    await this.request("connect", { models: catalog.models });
    void this.poll()
      .catch(() => this.close())
      .finally(onStop);
    return true;
  }
  private async poll() {
    while (!this.stop.signal.aborted) {
      const { task } = await this.request("poll");
      if (!task || this.stop.signal.aborted) continue;
      if ("close" in task) {
        this.turns.get(task.session)?.abort();
        await this.host.endSession(task.session);
      } else {
        void this.answer(task).catch(() => this.close());
      }
    }
  }
  private async answer({ session, id, message, schema, options }: DesktopTurn) {
    const turn = new AbortController();
    let result: string | null = null;
    try {
      if (
        this.turns.size >= 8 ||
        this.turns.has(session) ||
        typeof session !== "string" ||
        typeof id !== "string" ||
        typeof message !== "string" ||
        message.length > 2_000_000 ||
        !schema ||
        typeof schema !== "object" ||
        Array.isArray(schema) ||
        (options?.model !== undefined && !this.models.has(options.model)) ||
        (options?.reasoningEffort !== undefined &&
          !REASONING_EFFORTS.includes(options.reasoningEffort))
      )
        throw Error("Invalid desktop turn.");
      this.turns.set(session, turn);
      const agent = await this.host.startSession(this.provider, session);
      result = await agent.sendMessage(message, schema, turn.signal, {
        model: options?.model,
        reasoningEffort: options?.reasoningEffort,
      });
    } catch {
      /* Do not forward local CLI errors or paths. */
    } finally {
      if (this.turns.get(session) === turn) this.turns.delete(session);
    }
    if (!this.stop.signal.aborted && !turn.signal.aborted)
      await this.request("reply", { id, result });
  }
  async close() {
    if (this.stop.signal.aborted) return;
    this.stop.abort();
    for (const turn of this.turns.values()) turn.abort();
    await Promise.allSettled([this.request("disconnect"), this.host.close()]);
  }
}
