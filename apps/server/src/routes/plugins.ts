import { uiLocale } from "./ui-locale.js";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { PluginError, type PluginManager } from "../plugins/manager.js";
import type { BundledServices } from "../plugins/bundled.js";

export function registerPluginRoutes(
  app: FastifyInstance,
  manager: PluginManager,
  canManage: (request: FastifyRequest) => boolean,
  bundled: BundledServices,
) {
  const catalog = (request: FastifyRequest, reply: FastifyReply) => {
    const locale = uiLocale(request, reply);
    return { ...manager.snapshot(locale), bundled: bundled.list(locale) };
  };
  try {
    manager.reconcileBundles(bundled);
  } catch {
    app.log.warn(
      "Could not complete bundled service reservations during startup.",
    );
  }
  bundled.guard(app);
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
    routes.get("/api/v1/plugins", async (request, reply) =>
      catalog(request, reply),
    );
    routes.post("/api/v1/plugins/actions", async (request, reply) => {
      try {
        if (!(await bundled.apply(request.body)))
          await manager.act(request.body);
        return catalog(request, reply);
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
