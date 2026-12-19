import type { FastifyInstance, FastifyRequest } from "fastify";
import { PluginError, type PluginManager } from "../plugins/manager.js";

export function registerPluginRoutes(
  app: FastifyInstance,
  manager: PluginManager,
  canManage: (request: FastifyRequest) => boolean,
) {
  app.register(async (routes) => {
    routes.addHook("preHandler", async (request, reply) => {
      reply.header("cache-control", "no-store");
      if (!canManage(request))
        return reply.code(403).send({
          error: {
            code: "INSTALLATION_OWNER_REQUIRED",
            message: "Open household administration as its owner.",
          },
        });
    });
    routes.get("/api/v1/plugins", async () => manager.snapshot());
    routes.post("/api/v1/plugins/actions", async (request, reply) => {
      try {
        return await manager.act(request.body);
      } catch (error) {
        const { code, message } =
          error instanceof PluginError
            ? error
            : new PluginError("PLUGIN_UNAVAILABLE");
        const status =
          code === "PLUGIN_INVALID_REQUEST"
            ? 400
            : code === "PLUGIN_CONFLICT" || code === "PLUGIN_REVOKED"
              ? 409
              : 502;
        return reply.code(status).send({ error: { code, message } });
      }
    });
  });
}
