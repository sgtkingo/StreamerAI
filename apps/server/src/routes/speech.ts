import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import {
  MAX_SPEECH_BYTES,
  SpeechError,
  type SpeechService,
} from "../services/speech.js";

export function registerSpeechRoutes(
  app: FastifyInstance,
  options: {
    service: SpeechService;
    requireOwner(request: FastifyRequest, reply: FastifyReply): boolean;
    requireProfile(request: FastifyRequest, reply: FastifyReply): boolean;
  },
) {
  const { service } = options;
  app.addHook("preClose", async () => service.close());
  // Registered after AccountAuthService: its preValidation hook checks session,
  // household membership and profile PIN for every :profileId route.
  app.addContentTypeParser(
    "audio/wav",
    { parseAs: "buffer", bodyLimit: MAX_SPEECH_BYTES },
    (_request, body, done) => done(null, body),
  );
  const base = "/api/v1/profiles/:profileId/speech";
  const failure = (reason: unknown) =>
    reason instanceof SpeechError ? reason.code : "SPEECH_FAILED";
  app.get("/api/v1/admin/speech", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!options.requireOwner(request, reply)) return;
    return service.status();
  });
  app.get(base, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!options.requireProfile(request, reply)) return;
    return service.status();
  });
  app.delete("/api/v1/admin/speech/model", async (request, reply) => {
    if (!options.requireOwner(request, reply)) return;
    try {
      service.removeModel();
      return service.status();
    } catch (reason) {
      const code = failure(reason);
      return reply.code(code === "SPEECH_BUSY" ? 409 : 503).send({
        error: {
          code,
          message:
            code === "SPEECH_BUSY"
              ? "Voice search is busy. Try again in a moment."
              : "Couldn’t remove the voice search model.",
        },
      });
    }
  });
  app.post("/api/v1/admin/speech/prepare", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!options.requireOwner(request, reply)) return;
    try {
      if (!service.status().runtime)
        throw new SpeechError("SPEECH_NOT_INSTALLED");
      // Return immediately: the model download can outlast a reverse proxy timeout.
      const update =
        (request.body as { update?: unknown } | null)?.update === true;
      void service.prepare(update).catch(() => undefined);
      return reply.code(202).send(service.status());
    } catch (reason) {
      return reply.code(503).send({ error: { code: failure(reason) } });
    }
  });
  app.post(
    base + "/transcribe",
    { bodyLimit: MAX_SPEECH_BYTES },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      if (!options.requireProfile(request, reply)) return;
      if (!Buffer.isBuffer(request.body))
        return reply
          .code(400)
          .send({ error: { code: "SPEECH_INVALID_AUDIO" } });
      const controller = new AbortController();
      const disconnected = () => {
        if (!reply.raw.writableFinished) controller.abort();
      };
      reply.raw.once("close", disconnected);
      try {
        return {
          text: await service.transcribe(request.body, controller.signal),
        };
      } catch (reason) {
        const code = failure(reason);
        return reply
          .code(
            code === "SPEECH_BUSY"
              ? 429
              : code === "SPEECH_INVALID_AUDIO"
                ? 400
                : 503,
          )
          .send({ error: { code } });
      } finally {
        reply.raw.off("close", disconnected);
      }
    },
  );
}
