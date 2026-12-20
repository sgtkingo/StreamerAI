import type { FastifyReply, FastifyRequest } from "fastify";
import type { MediaServiceFactory } from "../integrations/bundled-media-services.js";
import { accountSecretKey } from "../stores/account-integrations.js";
import {
  NetworkMediaProvider,
  type NetworkId,
  type NetworkSource,
} from "./network-provider.js";
import { NetworkPlaybackProxy } from "./network-proxy.js";
import {
  InvalidStorage,
  StorageUnavailable,
  networkClient,
  parseLocation,
  type IndexedFile,
  type StorageClient,
} from "./network-storage-client.js";

interface Index {
  files: IndexedFile[];
  until: number;
}
const cacheMs = 5 * 60_000;

function failure(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
) {
  return reply.code(status).send({ error: { code, message } });
}

export function storageService(
  id: NetworkId,
  client: StorageClient = networkClient,
): MediaServiceFactory {
  return (deps) => {
    const { integrationStateStore: state, secretStore: vault, now } = deps;
    const proxy = new NetworkPlaybackProxy();
    const closed = new AbortController();
    const indexes = new Map<string, Index>();
    const scans = new Map<string, Promise<IndexedFile[]>>();
    const sessions = new Map<string, AbortController>();
    const busy = new Set<string>();
    const changing = new Set<string>();
    const keyFor = (profile: string) => {
      const account = deps.accountId?.(profile);
      if (!account) throw new InvalidStorage();
      return accountSecretKey(account, "storage." + id);
    };
    let serviceLifetime: AbortSignal | undefined;
    function signalFor(key: string, signal?: AbortSignal) {
      let controller = sessions.get(key);
      if (!controller) {
        controller = new AbortController();
        sessions.set(key, controller);
      }
      const signals = [closed.signal, controller.signal];
      if (deps.mediaSignal) {
        if (!serviceLifetime || serviceLifetime.aborted) {
          serviceLifetime = deps.mediaSignal(id);
          serviceLifetime.addEventListener(
            "abort",
            () => {
              indexes.clear();
              scans.clear();
              sessions.clear();
              proxy.revoke();
            },
            { once: true },
          );
        }
        signals.push(serviceLifetime);
      }
      if (signal) signals.push(signal);
      return AbortSignal.any(signals);
    }
    function forget(key: string) {
      sessions.get(key)?.abort();
      sessions.delete(key);
      indexes.delete(key);
      scans.delete(key);
      proxy.revoke();
      deps.revoke?.(id);
    }
    async function stored(key: string) {
      const value = await vault.get(key);
      if (!value) throw new InvalidStorage();
      return parseLocation(id, JSON.parse(value));
    }
    function remember(key: string, files: IndexedFile[]) {
      indexes.set(key, { files, until: now().getTime() + cacheMs });
    }
    const source: NetworkSource = {
      configured(profile) {
        return (
          !closed.signal.aborted &&
          deps.profileExists(profile) &&
          state.isConfigured(id, profile) &&
          !changing.has(keyFor(profile))
        );
      },
      async files(profile, signal) {
        const key = keyFor(profile);
        const cached = indexes.get(key);
        if (cached && cached.until > now().getTime()) return cached.files;
        let scan = scans.get(key);
        if (!scan) {
          const lifetime = signalFor(key, AbortSignal.timeout(30000));
          scan = (async () => {
            const files = await client.list(id, await stored(key), lifetime);
            lifetime.throwIfAborted();
            if (scans.get(key) === scan) remember(key, files);
            return files;
          })();
          scans.set(key, scan);
          const done = () => {
            if (scans.get(key) === scan) scans.delete(key);
          };
          void scan.then(done, done);
        }
        if (!signal) return scan;
        signal.throwIfAborted();
        return new Promise<IndexedFile[]>((resolve, reject) => {
          const abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
          void scan
            .then(resolve, reject)
            .finally(() => signal.removeEventListener("abort", abort));
        });
      },
      async url(profile, file, signal) {
        const key = keyFor(profile);
        const item = indexes.get(key)?.files.find((f) => f.id === file.id);
        if (!item || !source.configured(profile)) throw new InvalidStorage();
        const session = signalFor(key);
        const location = await stored(key);
        session.throwIfAborted();
        return proxy.open(
          item,
          (offset, count, aborted) => {
            if (!source.configured(profile) || keyFor(profile) !== key)
              throw new InvalidStorage();
            const active = AbortSignal.any([session, aborted]);
            return client.read(id, location, item, offset, count, active);
          },
          signal ? AbortSignal.any([session, signal]) : session,
        );
      },
    };

    async function manage(
      action: "connect" | "recheck" | "disconnect",
      req: FastifyRequest,
      reply: FastifyReply,
    ) {
      if (!deps.isOwner?.(req))
        return failure(
          reply,
          403,
          "INSTALLATION_OWNER_REQUIRED",
          "Only the installation owner can manage storage.",
        );
      const input = action === "disconnect" ? req.query : req.body;
      if (input === null || typeof input !== "object" || Array.isArray(input))
        return failure(
          reply,
          400,
          "NETWORK_STORAGE_INVALID",
          "Check the storage settings.",
        );
      const { profileId = "default" } = input as { profileId?: unknown };
      if (
        typeof profileId !== "string" ||
        !profileId ||
        profileId.length > 120 ||
        !deps.profileExists(profileId)
      )
        return failure(
          reply,
          404,
          "PROFILE_NOT_FOUND",
          "This profile is not available.",
        );
      const key = keyFor(profileId);
      if (busy.has(key))
        return failure(
          reply,
          409,
          "NETWORK_STORAGE_BUSY",
          "Another connection check is in progress.",
        );
      busy.add(key);
      try {
        const previous = await vault.get(key);
        if (action === "disconnect") {
          changing.add(key);
          forget(key);
          await vault.delete(key);
          try {
            await state.delete(id, profileId);
          } catch (error) {
            if (previous) await vault.set(key, previous);
            throw error;
          }
          return { configured: false, checkedAt: null, fileCount: 0 };
        }
        const location =
          action === "connect" ? parseLocation(id, input) : await stored(key);
        const signal = signalFor(key, AbortSignal.timeout(30000));
        const files = await client.list(id, location, signal);
        signal.throwIfAborted();
        if (key !== keyFor(profileId)) throw new InvalidStorage();
        const checkedAt = now().toISOString();
        if (action === "connect") {
          changing.add(key);
          await vault.set(key, JSON.stringify(location));
        }
        try {
          await state.set(
            {
              integrationId: id,
              configured: true,
              status: "connected",
              updatedAt: checkedAt,
              checkedAt,
            },
            profileId,
          );
        } catch (error) {
          if (action === "connect") {
            if (previous) await vault.set(key, previous);
            else await vault.delete(key);
          }
          throw error;
        }
        if (action === "connect") forget(key);
        else scans.delete(key);
        remember(key, files);
        return { configured: true, fileCount: files.length, checkedAt };
      } catch (error) {
        if (error instanceof InvalidStorage)
          return failure(
            reply,
            400,
            "NETWORK_STORAGE_INVALID",
            "Check the storage settings and the selected folder.",
          );
        if (error instanceof StorageUnavailable)
          return failure(
            reply,
            503,
            "NETWORK_STORAGE_UNAVAILABLE",
            "The server needs rclone to read network storage.",
          );
        return failure(
          reply,
          502,
          "NETWORK_STORAGE_FAILED",
          "Check the server, credentials and read access to the folder.",
        );
      } finally {
        changing.delete(key);
        busy.delete(key);
      }
    }
    return {
      provider: new NetworkMediaProvider(
        id,
        source,
        deps.issuePlaybackTicket,
        now,
      ),
      playback: { sourceCacheMs: 60_000 },
      registerRoutes(app) {
        const base = "/api/v1/integrations/" + id;
        app.post(base + "/connect", (req, reply) =>
          manage("connect", req, reply),
        );
        app.post(base + "/recheck", (req, reply) =>
          manage("recheck", req, reply),
        );
        app.delete(base, (req, reply) => manage("disconnect", req, reply));
        const detach = deps.onRevoke?.(() => proxy.revoke());
        app.addHook("onClose", async () => {
          closed.abort();
          detach?.();
          proxy.close();
          indexes.clear();
        });
      },
    };
  };
}
