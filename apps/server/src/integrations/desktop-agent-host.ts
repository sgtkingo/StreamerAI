import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  recommendedModel,
  REASONING_EFFORTS,
  type AgentModelCatalog,
  type ReasoningEffort,
} from "./agent-model-catalog.js";
import { recommendCliModel } from "./cli-recommendation.js";
import {
  LocalAgentHost,
  type AgentSession,
  type LocalAgentName,
} from "./local-agent-host.js";

const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

// No executable, arguments, path, sign-in files or CLI credentials cross this boundary.
const peer = z.object({
  provider: z.enum(["codex", "claude"]),
  channel: z.string().uuid(),
});
const connect = peer
  .extend({
    models: z
      .array(
        z
          .object({
            id: z
              .string()
              .min(1)
              .max(256)
              .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/),
            label: z.string().min(1).max(512),
            reasoningEfforts: z
              .array(z.enum(["none", "low", "medium", "high"]))
              .max(REASONING_EFFORTS.length),
            maxContextTokens: z.number().int().positive().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();
const response = peer
  .extend({
    id: z.string().uuid(),
    result: z.string().max(2_000_000).nullable(),
  })
  .strict();

export type DesktopTurn = {
  id: string;
  session: string;
  message: string;
  schema: Record<string, unknown>;
  options?: { model?: string; reasoningEffort?: ReasoningEffort };
};
export type DesktopTask = DesktopTurn | { session: string; close: true };
type Channel = {
  id: string;
  catalog: AgentModelCatalog;
  expiry: NodeJS.Timeout;
  pending: Map<string, (result: string | null) => void>;
  queue: DesktopTask[];
  wake?: () => void;
};

export class DesktopAgentHost extends LocalAgentHost {
  private channels = new Map<LocalAgentName, Channel>();
  private desktopSessions = new Map<string, AgentSession>();
  private drop(name: LocalAgentName) {
    const channel = this.channels.get(name);
    if (!channel) return;
    this.channels.delete(name);
    clearTimeout(channel.expiry);
    channel.wake?.();
    for (const finish of channel.pending.values()) finish(null);
    channel.queue.length = 0;
  }
  register(
    app: FastifyInstance,
    owner: (r: FastifyRequest) => boolean,
    port = 8443,
  ) {
    const host = "localhost:" + port;
    const prefix = "/api/v1/admin/desktop-agent/";
    app.addHook("preClose", async () => {
      for (const name of this.channels.keys()) this.drop(name);
    });
    app.post(
      prefix + ":action",
      { bodyLimit: 2_100_000 },
      async (request, reply) => {
        reply.header("cache-control", "no-store");
        const forwarded = request.headers["x-forwarded-for"];
        if (
          !owner(request) ||
          !loopback.has(request.ip) ||
          (forwarded !== undefined &&
            !loopback.has(String(forwarded).trim())) ||
          request.headers.host !== host ||
          request.headers["x-streamer-desktop"] !== "cli" ||
          (request.headers.origin &&
            request.headers.origin !== "https://" + host)
        )
          return reply.code(403).send();
        const { action } = request.params as { action: string };
        const identity = peer.safeParse(request.body);
        if (!identity.success) return reply.code(400).send();
        const { provider, channel: id } = identity.data;
        if (action === "connect") {
          const parsed = connect.safeParse(request.body);
          if (!parsed.success) return reply.code(400).send();
          this.drop(provider);
          const { models } = parsed.data;
          this.channels.set(provider, {
            id,
            catalog: {
              provider,
              models,
              source: "local",
              status: "available",
              recommendedModel: recommendedModel(provider, models),
              message: "Connected through StreamerAI Client.",
            },
            expiry: setTimeout(() => this.drop(provider), 35_000).unref(),
            pending: new Map(),
            queue: [],
          });
          return { ok: true };
        }
        const channel = this.channels.get(provider);
        if (!channel || channel.id !== id) return reply.code(409).send();
        if (action === "disconnect") {
          this.drop(provider);
          return { ok: true };
        }
        if (action === "reply") {
          const parsed = response.safeParse(request.body);
          if (!parsed.success) return reply.code(400).send();
          channel.pending.get(parsed.data.id)?.(parsed.data.result);
          return { ok: true };
        }
        if (action !== "poll") return reply.code(404).send();
        if (channel.wake) return reply.code(409).send();
        channel.expiry.refresh();
        if (!channel.queue.length)
          await new Promise<void>((resolve) => {
            const wake = () => {
              clearTimeout(timer);
              reply.raw.off("close", wake);
              delete channel.wake;
              resolve();
            };
            const timer = setTimeout(wake, 15_000);
            channel.wake = wake;
            reply.raw.once("close", wake);
          });
        return { task: channel.queue.shift() ?? null };
      },
    );
  }
  override async status(name: LocalAgentName) {
    const channel = this.channels.get(name);
    return channel
      ? { available: true, code: "READY", message: channel.catalog.message }
      : super.status(name);
  }
  override async listModels(name: LocalAgentName, refresh = false) {
    return this.channels.get(name)?.catalog ?? super.listModels(name, refresh);
  }
  override cachedRecommendedModel(
    name: LocalAgentName,
    effort: ReasoningEffort = "low",
  ) {
    const channel = this.channels.get(name);
    return channel
      ? recommendedModel(name, channel.catalog.models, effort)
      : super.cachedRecommendedModel(name, effort);
  }
  override async recommend(name: LocalAgentName) {
    const channel = this.channels.get(name);
    if (!channel) return super.recommend(name);
    const key = randomUUID();
    try {
      return await recommendCliModel(
        channel.catalog,
        await this.startSession(name, key),
        AbortSignal.timeout(90_000),
      );
    } finally {
      await this.endSession(key);
    }
  }
  override async startSession(
    name: LocalAgentName,
    key: string,
    sessionId?: string,
  ): Promise<AgentSession> {
    const channel = this.channels.get(name);
    if (!channel) return super.startSession(name, key, sessionId);
    const session = randomUUID();
    const enqueue = (task: DesktopTask) => {
      channel.queue.push(task);
      channel.wake?.();
    };
    const running = new Set<(result: null) => void>();
    const close = async () => {
      if (this.desktopSessions.get(key) !== agent) return;
      this.desktopSessions.delete(key);
      for (const finish of running) finish(null);
      if (this.channels.get(name) === channel)
        enqueue({ session, close: true });
    };
    const agent: AgentSession = {
      id: session,
      async *streamEvents() {
        yield* [];
      },
      closeSession: close,
      cancel: close,
      sendMessage: (message, schema, signal, options) =>
        new Promise<string>((resolve, reject) => {
          signal?.throwIfAborted();
          if (
            this.channels.get(name) !== channel ||
            this.desktopSessions.get(key) !== agent ||
            channel.pending.size >= 8 ||
            channel.queue.length >= 32
          )
            return reject(Error("Desktop agent unavailable."));
          const id = randomUUID();
          const finish = (answer: string | null) => {
            signal?.removeEventListener("abort", cancel);
            clearTimeout(timer);
            channel.pending.delete(id);
            running.delete(finish);
            channel.queue = channel.queue.filter(
              (item) => !("id" in item) || item.id !== id,
            );
            if (answer === null)
              reject(Error("Desktop agent did not complete the request."));
            else resolve(answer);
          };
          const cancel = () => {
            finish(null);
            void close();
          };
          const timer = setTimeout(cancel, 130_000).unref();
          signal?.addEventListener("abort", cancel, { once: true });
          running.add(finish);
          channel.pending.set(id, finish);
          enqueue({ session, id, message, schema, options });
        }),
    };
    this.desktopSessions.set(key, agent);
    return agent;
  }
  override async endSession(key: string) {
    const session = this.desktopSessions.get(key);
    if (session) await session.closeSession();
    else await super.endSession(key);
  }
  override async close() {
    await Promise.all(
      [...this.desktopSessions.values()].map((s) => s.closeSession()),
    );
    await super.close();
  }
}
