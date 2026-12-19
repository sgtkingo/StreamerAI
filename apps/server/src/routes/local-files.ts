import { readdir, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  LOCAL_MEDIA_EXTENSIONS,
  type LocalMediaLibrary,
} from "../services/local-media-library.js";
import type { IntegrationStateStore } from "../stores/integration-state-store.js";
import type { OfflineDownloadManager } from "../services/offline-download-manager.js";
import { pickServerFolder } from "../services/native-folder-picker.js";

export function registerLocalFilesRoutes(
  app: FastifyInstance,
  library: LocalMediaLibrary,
  states: IntegrationStateStore,
  now: () => Date,
  downloads: OfflineDownloadManager,
  selectFolder: () => Promise<string | null> = pickServerFolder,
  canBrowse: (request: FastifyRequest) => boolean = () => false,
): void {
  let selectingFolder = false;
  const updateState = async () => {
    const configured = library.getConfig().roots.length > 0;
    await states.set({
      integrationId: "local-files",
      status: configured ? "connected" : "not_configured",
      configured,
      updatedAt: now().toISOString(),
    });
  };
  const config = () => ({
    ...library.getConfig(),
    availableExtensions: LOCAL_MEDIA_EXTENSIONS,
  });
  // A service or container cannot display a native dialog in the viewer's session.
  app.post<{ Body: { path?: string } }>(
    "/api/v1/admin/local-folders/browse",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          properties: { path: { type: "string", maxLength: 2048 } },
        },
      },
    },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!canBrowse(request))
        return reply
          .code(403)
          .send({ error: { code: "INSTALLATION_OWNER_REQUIRED" } });
      const requested = request.body.path;
      const windows = process.platform === "win32";
      if (!requested) {
        const paths = windows
          ? Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (drive) => drive + ":\\")
          : ["/"];
        const roots = await Promise.all(
          paths.map(async (path) =>
            (await stat(path).catch(() => null))?.isDirectory() ? path : null,
          ),
        );
        return { path: null, parent: null, folders: roots.filter(Boolean) };
      }
      try {
        if (
          !isAbsolute(requested) ||
          (windows && !/^[a-z]:[\\/]/i.test(requested))
        )
          throw Error();
        const path = await realpath(requested);
        if (
          resolve(requested) !== path &&
          (!windows || resolve(requested).toLowerCase() !== path.toLowerCase())
        )
          throw Error();
        const folders = (await readdir(path, { withFileTypes: true }))
          .filter(
            (entry) =>
              entry.isDirectory() &&
              !entry.isSymbolicLink() &&
              !entry.name.startsWith(".") &&
              !entry.name.startsWith("$"),
          )
          .map((entry) => join(path, entry.name))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        return {
          path,
          parent: path === parse(path).root ? null : dirname(path),
          folders,
        };
      } catch {
        return reply.code(400).send({
          error: {
            code: "FOLDER_BROWSE_FAILED",
            message:
              "Cannot read that folder. Check the server's permissions or enter another path.",
          },
        });
      }
    },
  );
  app.get("/api/v1/integrations/local-files", async () => ({
    ...config(),
  }));
  app.post(
    "/api/v1/integrations/local-files/select-folder",
    async (request, reply) => {
      if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.ip))
        return reply.code(403).send({
          error: {
            code: "FOLDER_PICKER_LOCAL_ONLY",
            message: "Open StreamerAI on the server to select a folder.",
          },
        });
      if (selectingFolder)
        return reply.code(409).send({
          error: {
            code: "FOLDER_PICKER_BUSY",
            message: "A folder picker is already open.",
          },
        });
      selectingFolder = true;
      try {
        const path = await selectFolder();
        if (path === null) return reply.code(204).send();
        await library.addRoot(path);
        await updateState();
        return reply.code(201).send(config());
      } catch (error) {
        return reply.code(400).send({
          error: {
            code: "FOLDER_PICKER_FAILED",
            message:
              error instanceof Error
                ? error.message
                : "The folder could not be selected.",
          },
        });
      } finally {
        selectingFolder = false;
      }
    },
  );
  app.delete("/api/v1/integrations/local-files", async (_request, reply) => {
    library.disconnect();
    await updateState();
    return reply.code(204).send();
  });
  app.post(
    "/api/v1/integrations/local-files/roots",
    {
      schema: {
        body: {
          type: "object",
          required: ["path"],
          additionalProperties: false,
          properties: {
            path: { type: "string", minLength: 1, maxLength: 2048 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const root = await library.addRoot(
          (request.body as { path: string }).path,
        );
        await updateState();
        return reply.code(201).send({ root, ...config() });
      } catch (error) {
        return reply.code(400).send({
          error: {
            code: "LOCAL_FOLDER_INVALID",
            message:
              error instanceof Error
                ? error.message
                : "The folder could not be connected.",
          },
        });
      }
    },
  );
  app.delete(
    "/api/v1/integrations/local-files/roots/:rootId",
    {
      schema: {
        params: {
          type: "object",
          required: ["rootId"],
          additionalProperties: false,
          properties: { rootId: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request, reply) => {
      const rootId = (request.params as { rootId: string }).rootId;
      const removed = library.removeRoot(rootId);
      if (!removed)
        return reply.code(404).send({
          error: {
            code: "LOCAL_FOLDER_NOT_FOUND",
            message: "This folder is not connected.",
          },
        });
      await updateState();
      return config();
    },
  );
  app.put(
    "/api/v1/integrations/local-files/formats",
    {
      schema: {
        body: {
          type: "object",
          required: ["extensions"],
          additionalProperties: false,
          properties: {
            extensions: {
              type: "array",
              uniqueItems: true,
              maxItems: LOCAL_MEDIA_EXTENSIONS.length,
              items: { type: "string", enum: [...LOCAL_MEDIA_EXTENSIONS] },
            },
          },
        },
      },
    },
    async (request) => {
      library.setExtensions(
        (request.body as { extensions: string[] }).extensions,
      );
      return config();
    },
  );
  app.post("/api/v1/integrations/local-files/scan", async () => {
    library.startScan();
    return config();
  });

  app.put<{ Body: { hours: number } }>(
    "/api/v1/integrations/local-files/auto-scan",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["hours"],
          properties: { hours: { type: "integer", enum: [0, 1, 6, 24] } },
        },
      },
    },
    async (request) => {
      library.setScanInterval(request.body.hours);
      return config();
    },
  );

  // Viewers can choose a destination without reading the server's filesystem paths.
  app.get("/api/v1/download-destinations", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return {
      roots: downloads.storage.roots.map(({ id, path }, index) => ({
        id,
        path: canBrowse(request) ? path : `Storage ${index + 1}`,
      })),
    };
  });

  app.register(async (storage) => {
    storage.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!canBrowse(request))
        return reply
          .code(403)
          .send({ error: { code: "INSTALLATION_OWNER_REQUIRED" } });
    });
    storage.get("/api/v1/admin/storage", () => downloads.storageStatus());
    storage.post<{ Body: { path: string } }>(
      "/api/v1/admin/storage/roots",
      {
        schema: {
          body: {
            type: "object",
            required: ["path"],
            additionalProperties: false,
            properties: {
              path: { type: "string", minLength: 1, maxLength: 2048 },
            },
          },
        },
      },
      async (request, reply) => {
        try {
          await downloads.storage.add(request.body.path);
        } catch {
          return reply
            .code(400)
            .send({ error: { code: "DOWNLOAD_STORAGE_INVALID" } });
        }
        return downloads.storageStatus();
      },
    );
    storage.delete<{ Params: { id: string } }>(
      "/api/v1/admin/storage/roots/:id",
      {
        schema: {
          params: {
            type: "object",
            required: ["id"],
            properties: { id: { type: "string", format: "uuid" } },
          },
        },
      },
      async (request, reply) => {
        try {
          downloads.removeDestination(request.params.id);
        } catch {
          return reply
            .code(409)
            .send({ error: { code: "DOWNLOAD_STORAGE_IN_USE" } });
        }
        return downloads.storageStatus();
      },
    );
    storage.put<{
      Body: {
        maxConcurrent: number;
        limitBytes: number | null;
        defaultId?: string;
      };
    }>(
      "/api/v1/admin/storage",
      {
        schema: {
          body: {
            type: "object",
            required: ["maxConcurrent", "limitBytes"],
            additionalProperties: false,
            properties: {
              maxConcurrent: { type: "integer", minimum: 1, maximum: 10 },
              limitBytes: {
                anyOf: [
                  {
                    type: "integer",
                    minimum: 1,
                    maximum: Number.MAX_SAFE_INTEGER,
                  },
                  { type: "null" },
                ],
              },
              defaultId: { type: "string", format: "uuid" },
            },
          },
        },
      },
      async (request, reply) => {
        try {
          downloads.storage.configure(request.body);
        } catch {
          return reply
            .code(400)
            .send({ error: { code: "DOWNLOAD_STORAGE_INVALID" } });
        }
        downloads.drain();
        return downloads.storageStatus();
      },
    );
  });
  const profileParams = {
    type: "object",
    required: ["profileId"],
    additionalProperties: false,
    properties: { profileId: { type: "string", minLength: 1, maxLength: 120 } },
  } as const;
  app.get(
    "/api/v1/profiles/:profileId/offline-downloads",
    { schema: { params: profileParams } },
    async (request) => ({
      items: downloads.list(
        (request.params as { profileId: string }).profileId,
      ),
    }),
  );
  app.post(
    "/api/v1/profiles/:profileId/offline-downloads",
    {
      schema: {
        params: profileParams,
        body: {
          type: "object",
          required: ["titleId", "sourceId", "rootId"],
          additionalProperties: false,
          properties: {
            titleId: { type: "string", minLength: 1, maxLength: 160 },
            sourceId: { type: "string", pattern: "^[a-f0-9]{32}$" },
            rootId: { type: "string", format: "uuid" },
            replaceExisting: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const job = downloads.start({
          profileId: (request.params as { profileId: string }).profileId,
          ...(request.body as {
            titleId: string;
            sourceId: string;
            rootId: string;
            replaceExisting?: boolean;
          }),
        });
        return reply.code(202).send(job);
      } catch (error) {
        return reply.code(400).send({
          error: {
            code: "OFFLINE_DOWNLOAD_REJECTED",
            message:
              error instanceof Error
                ? error.message
                : "Offline download could not start.",
          },
        });
      }
    },
  );
  app.post(
    "/api/v1/profiles/:profileId/offline-downloads/direct",
    {
      schema: {
        params: profileParams,
        body: {
          type: "object",
          required: ["candidateId", "rootId"],
          additionalProperties: false,
          properties: {
            providerId: { type: "string", pattern: "^[a-z][a-z0-9-]{0,79}$" },
            candidateId: { type: "string", minLength: 1, maxLength: 240 },
            rootId: { type: "string", format: "uuid" },
            replaceExisting: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const job = await downloads.startDirect({
          profileId: (request.params as { profileId: string }).profileId,
          ...(request.body as {
            providerId?: string;
            candidateId: string;
            rootId: string;
            replaceExisting?: boolean;
          }),
        });
        return reply.code(202).send(job);
      } catch (error) {
        return reply.code(400).send({
          error: {
            code: "OFFLINE_DOWNLOAD_REJECTED",
            message:
              error instanceof Error
                ? error.message
                : "Offline download could not start.",
          },
        });
      }
    },
  );
  app.delete(
    "/api/v1/profiles/:profileId/offline-downloads/:downloadId",
    {
      schema: {
        params: {
          type: "object",
          required: ["profileId", "downloadId"],
          additionalProperties: false,
          properties: {
            profileId: { type: "string", minLength: 1, maxLength: 120 },
            downloadId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      const { profileId, downloadId } = request.params as {
        profileId: string;
        downloadId: string;
      };
      if (downloads.cancel(downloadId, profileId))
        return reply.code(204).send();
      try {
        if (await downloads.removeSaved(downloadId, profileId))
          return reply.code(204).send();
      } catch (error) {
        return reply.code(400).send({
          error: {
            code: "OFFLINE_DOWNLOAD_DELETE_REJECTED",
            message:
              error instanceof Error
                ? error.message
                : "The offline copy could not be deleted.",
          },
        });
      }
      return reply.code(404).send({
        error: {
          code: "OFFLINE_DOWNLOAD_NOT_FOUND",
          message: "Active download or saved copy not found.",
        },
      });
    },
  );
}
