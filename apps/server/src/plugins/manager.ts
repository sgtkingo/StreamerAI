import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { StreamerDatabase } from "@streamer-ai/database";
import {
  assertPublicUrl,
  MAX_CATALOG_BYTES,
  parseCatalogEntry,
  parsePackage,
  validatePublicKey,
  verifyCatalog,
  type CatalogEntry,
  type PluginCatalog,
  type PluginPackage,
} from "@streamer-ai/sdk";
import {
  parsePluginJson,
  pluginTransport,
  type PluginTransport,
} from "./transport.js";

const STORAGE = "server.plugins.v1";
export const OFFICIAL_CATALOG =
  "https://marketplace.streamer-ai.workers.dev/v1/catalog.json";
const RESERVED = new Set([
  "tmdb",
  "webshare",
  "hellspy",
  "downloaded",
  "local-files",
  "cloudflare-sync",
  "ollama",
  "builtin",
  "wikipedia",
  "constructor",
  "prototype",
]);
const SLUG = /^[a-z][a-z0-9-]{0,79}$/;
const messages = {
  PLUGIN_INVALID_REQUEST:
    "Check the repository, public key and service details.",
  PLUGIN_CONFLICT:
    "This service or repository has changed or is already in use.",
  PLUGIN_VERIFICATION_FAILED: "The catalog or package could not be verified.",
  PLUGIN_UNAVAILABLE: "Refresh the catalog or try again later.",
  PLUGIN_REVOKED: "This version has been withdrawn.",
} as const;

export class PluginError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
  }
}
function requireValue(
  condition: unknown,
  code: keyof typeof messages = "PLUGIN_INVALID_REQUEST",
): asserts condition {
  if (!condition) throw new PluginError(code);
}
function checked<T>(
  read: () => T,
  code: keyof typeof messages = "PLUGIN_VERIFICATION_FAILED",
): T {
  try {
    return read();
  } catch {
    throw new PluginError(code);
  }
}

interface SavedRepo {
  id: string;
  url: string;
  publicKey: string;
  envelope?: unknown;
  withdrawn: string[];
}
interface Repository extends SavedRepo {
  catalog?: PluginCatalog;
  failed?: boolean;
}
interface Version {
  entry: CatalogEntry;
  data: string;
}
interface Installation {
  repo: string;
  enabled: boolean;
  current: Version;
  previous?: Version;
}
interface SavedState {
  repositories: SavedRepo[];
  installed: Installation[];
}

export interface PluginManagerOptions {
  now: () => Date;
  settings: Pick<StreamerDatabase["settings"], "get" | "set">;
  officialKey?: string;
  officialUrl?: string;
  transport?: PluginTransport;
  reserved?: ReadonlySet<string>;
  // Prepare the full provider set before committing the SQLite state.
  prepare?: (plugins: PluginPackage[]) => () => void;
}

function readVersion(version: Version) {
  const entry = parseCatalogEntry(version.entry);
  const bytes = Buffer.from(version.data, "base64");
  requireValue(
    bytes.length === entry.artifact.bytes &&
      createHash("sha256").update(bytes).digest("hex") ===
        entry.artifact.sha256,
    "PLUGIN_VERIFICATION_FAILED",
  );
  const pkg = parsePackage(parsePluginJson(bytes));
  requireValue(
    isDeepStrictEqual(pkg.manifest, entry.manifest),
    "PLUGIN_VERIFICATION_FAILED",
  );
  return pkg;
}
function newer(a: string, b: string) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  return (
    (left[0]! - right[0]! || left[1]! - right[1]! || left[2]! - right[2]!) > 0
  );
}
function withdrawn(repo: Repository, version: Version) {
  const { id, version: number } = version.entry.manifest;
  return repo.withdrawn.includes(id + "@" + number);
}

export class PluginManager {
  private readonly repositories = new Map<string, Repository>();
  private installed: Installation[] = [];
  private busy = false;
  private readonly transport: PluginTransport;
  private readonly closing = new AbortController();
  private refreshTimer?: NodeJS.Timeout;

  constructor(private readonly options: PluginManagerOptions) {
    this.transport = options.transport ?? pluginTransport;
    const official: Repository = {
      id: "official",
      url: options.officialUrl ?? OFFICIAL_CATALOG,
      publicKey: options.officialKey ?? "",
      withdrawn: [],
    };
    this.repositories.set(official.id, official);
    const saved = options.settings.get<SavedState>(STORAGE);
    if (!Array.isArray(saved?.repositories) || !Array.isArray(saved.installed))
      return;
    for (const entry of saved.repositories) {
      if (!entry || !Array.isArray(entry.withdrawn)) continue;
      const { id, url, publicKey, envelope, withdrawn } = entry;
      if (
        id === "official" &&
        (publicKey !== official.publicKey || url !== official.url)
      )
        continue;
      try {
        if (typeof id !== "string" || !SLUG.test(id)) continue;
        assertPublicUrl(url);
        validatePublicKey(publicKey);
        // Keep the signed high-water mark even after expiry. Only fresh
        // catalogs can authorize a new installation.
        const catalog = envelope
          ? verifyCatalog(envelope, publicKey, 0)
          : undefined;
        this.repositories.set(id, {
          id,
          url,
          publicKey,
          envelope,
          catalog,
          withdrawn,
        });
      } catch {
        /* Ignore corrupted sources without blocking offline startup. */
      }
    }
    for (const install of saved.installed) {
      try {
        const pkg = readVersion(install.current);
        const repo = this.repositories.get(install.repo);
        if (
          !repo ||
          !repo.catalog ||
          typeof install.enabled !== "boolean" ||
          !this.supports(install.current.entry) ||
          this.find(pkg.manifest.id)
        )
          continue;
        if (withdrawn(repo, install.current)) install.enabled = false;
        if (install.previous) {
          try {
            const previous = readVersion(install.previous);
            if (
              previous.manifest.id !== pkg.manifest.id ||
              previous.manifest.category !== pkg.manifest.category
            )
              delete install.previous;
          } catch {
            delete install.previous;
          }
        }
        this.installed.push(install);
      } catch {
        /* A broken package must not take down the household. */
      }
    }
    this.prepare(this.installed)();
  }
  private supports(entry: CatalogEntry) {
    const { id, category } = entry.manifest;
    // A media adapter needs a protected streaming channel. Do not issue
    // playback tickets for arbitrary external URLs.
    return (
      category !== "media" &&
      !RESERVED.has(id) &&
      !this.options.reserved?.has(id)
    );
  }
  private find(id: string) {
    return this.installed.find((i) => i.current.entry.manifest.id === id);
  }
  /** Refresh signed metadata only. An update still requires owner review. */
  start() {
    if (this.refreshTimer || this.closing.signal.aborted) return;
    const refresh = async () => {
      if (this.closing.signal.aborted) return;
      try {
        await this.act({ action: "refresh" });
      } catch {
        // A failed repository keeps the last verified snapshot. The owner
        // sees its status on the next visit to Marketplace.
      } finally {
        if (!this.closing.signal.aborted)
          this.refreshTimer = setTimeout(refresh, 24 * 60 * 60 * 1000).unref();
      }
    };
    this.refreshTimer = setTimeout(refresh, 3000).unref();
  }
  close() {
    clearTimeout(this.refreshTimer);
    this.closing.abort();
  }
  private fresh(repo: Repository) {
    return (
      repo.catalog &&
      Date.parse(repo.catalog.expiresAt) > this.options.now().getTime()
    );
  }
  private prepare(installed: Installation[]) {
    return (
      this.options.prepare?.(
        installed.filter((i) => i.enabled).map((i) => readVersion(i.current)),
      ) ?? (() => {})
    );
  }
  private save(
    repositories: Map<string, Repository>,
    installed: Installation[],
  ) {
    const activate =
      installed === this.installed ? undefined : this.prepare(installed);
    const saved: SavedState = {
      repositories: [...repositories.values()].map(
        ({ id, url, publicKey, envelope, withdrawn }) => ({
          id,
          url,
          publicKey,
          envelope,
          withdrawn,
        }),
      ),
      installed,
    };
    this.options.settings.set(STORAGE, saved);
    this.repositories.clear();
    for (const [id, repo] of repositories) this.repositories.set(id, repo);
    this.installed = installed;
    activate?.();
  }

  snapshot() {
    const repos = [...this.repositories.values()];
    return {
      repositories: repos.map((r) => ({
        id: r.id,
        url: r.url,
        publicKey: r.publicKey,
        revision: r.catalog?.revision ?? null,
        status: !r.publicKey
          ? "unconfigured"
          : r.failed
            ? "unavailable"
            : !r.catalog
              ? "empty"
              : this.fresh(r)
                ? "ready"
                : "expired",
      })),
      available: repos.flatMap((repo) =>
        !this.fresh(repo)
          ? []
          : repo
              .catalog!.plugins.filter(
                (entry) =>
                  this.supports(entry) &&
                  !repo.withdrawn.includes(
                    entry.manifest.id + "@" + entry.manifest.version,
                  ),
              )
              .map((entry) => ({ repo: repo.id, ...entry })),
      ),
      installed: this.installed.map((i) => {
        const repo = this.repositories.get(i.repo)!;
        const previous =
          i.previous && !withdrawn(repo, i.previous)
            ? i.previous.entry.manifest
            : null;
        return {
          repo: i.repo,
          ...i.current.entry,
          enabled: i.enabled,
          revoked: withdrawn(repo, i.current),
          rollbackVersion: previous?.version ?? null,
          rollbackOrigins: previous?.permissions.origins ?? [],
        };
      }),
    };
  }
  private async download(
    url: string,
    purpose: "catalog" | "package",
    limit: number,
  ) {
    try {
      const bytes = await this.transport(url, {
        purpose,
        limit,
        signal: AbortSignal.any([
          AbortSignal.timeout(15000),
          this.closing.signal,
        ]),
      });
      this.closing.signal.throwIfAborted();
      return bytes;
    } catch {
      throw new PluginError("PLUGIN_UNAVAILABLE");
    }
  }
  private async refresh(repo: Repository) {
    const bytes = await this.download(
      repo.url,
      "catalog",
      MAX_CATALOG_BYTES * 2,
    );
    const envelope = checked(() => parsePluginJson(bytes));
    const catalog = checked(() =>
      verifyCatalog(envelope, repo.publicKey, this.options.now().getTime()),
    );
    if (repo.catalog)
      requireValue(
        catalog.revision > repo.catalog.revision ||
          (catalog.revision === repo.catalog.revision &&
            isDeepStrictEqual(envelope, repo.envelope)),
        "PLUGIN_VERIFICATION_FAILED",
      );
    const withdrawnVersions = new Set(repo.withdrawn);
    for (const { id, version } of catalog.revoked)
      withdrawnVersions.add(id + "@" + version);
    requireValue(withdrawnVersions.size <= 20000, "PLUGIN_VERIFICATION_FAILED");
    const updated = {
      ...repo,
      envelope,
      catalog,
      failed: false,
      withdrawn: [...withdrawnVersions],
    };
    const repos = new Map(this.repositories).set(repo.id, updated);
    let disabled = false;
    const installed = this.installed.map((i) => {
      if (i.repo !== repo.id || !i.enabled || !withdrawn(updated, i.current))
        return i;
      disabled = true;
      return { ...i, enabled: false };
    });
    this.save(repos, disabled ? installed : this.installed);
  }
  private async install(repo: Repository, params: Record<string, unknown>) {
    const entry = repo.catalog?.plugins.find(
      (item) => item.manifest.id === params.id,
    );
    requireValue(entry && this.fresh(repo), "PLUGIN_UNAVAILABLE");
    const { manifest, artifact } = entry;
    requireValue(
      this.supports(entry) &&
        artifact.sha256 === params.sha256 &&
        manifest.version === params.version,
      "PLUGIN_CONFLICT",
    );
    requireValue(
      !repo.withdrawn.includes(manifest.id + "@" + manifest.version),
      "PLUGIN_REVOKED",
    );
    const old = this.find(manifest.id);
    if (old) {
      const before = old.current.entry;
      requireValue(
        old.repo === repo.id &&
          before.publisher === entry.publisher &&
          before.manifest.category === manifest.category &&
          newer(manifest.version, before.manifest.version),
        "PLUGIN_CONFLICT",
      );
    } else requireValue(this.installed.length < 32, "PLUGIN_CONFLICT");
    const bytes = await this.download(artifact.url, "package", artifact.bytes);
    const current = { entry, data: bytes.toString("base64") };
    checked(() => readVersion(current));
    requireValue(this.fresh(repo), "PLUGIN_UNAVAILABLE");
    const replacement = {
      repo: repo.id,
      current,
      previous: old?.current,
      enabled: old?.enabled ?? true,
    };
    const installed = old
      ? this.installed.map((i) => (i === old ? replacement : i))
      : [...this.installed, replacement];
    this.save(new Map(this.repositories), installed);
  }

  /** Updates, refreshes and removals share a lock including network I/O. */
  async act(value: unknown) {
    requireValue(!this.busy, "PLUGIN_CONFLICT");
    this.busy = true;
    try {
      requireValue(value && typeof value === "object" && !Array.isArray(value));
      const params = value as Record<string, unknown>;
      const { action, repo, id, url, publicKey } = params;
      const repos = new Map(this.repositories);
      const source = typeof repo === "string" ? repos.get(repo) : undefined;
      if (action === "refresh") {
        requireValue(repo === undefined || source);
        const targets = source
          ? [source]
          : [...repos.values()].filter((r) => r.publicKey);
        for (const target of targets) {
          requireValue(target.publicKey);
          try {
            await this.refresh(target);
          } catch (error) {
            target.failed = true;
            if (source || targets.length === 1) throw error;
          }
        }
      } else if (action === "add-repository") {
        requireValue(
          typeof repo === "string" &&
            SLUG.test(repo) &&
            typeof url === "string" &&
            typeof publicKey === "string",
        );
        checked(() => {
          assertPublicUrl(url);
          validatePublicKey(publicKey);
        }, "PLUGIN_INVALID_REQUEST");
        requireValue(
          !source &&
            repos.size < 9 &&
            ![...repos.values()].some((r) => r.url === url),
          "PLUGIN_CONFLICT",
        );
        await this.refresh({ id: repo, url, publicKey, withdrawn: [] });
      } else if (action === "remove-repository") {
        requireValue(
          source &&
            source.id !== "official" &&
            !this.installed.some((i) => i.repo === repo),
          "PLUGIN_CONFLICT",
        );
        repos.delete(source.id);
        this.save(repos, this.installed);
      } else if (action === "install") {
        requireValue(source);
        await this.install(source, params);
      } else {
        requireValue(typeof id === "string");
        const item = this.find(id);
        requireValue(
          item &&
            item.current.entry.manifest.version === params.version &&
            item.current.entry.artifact.sha256 === params.sha256,
          "PLUGIN_CONFLICT",
        );
        const repository = this.repositories.get(item.repo)!;
        const next = { ...item };
        switch (action) {
          case "uninstall":
            break;
          case "enable":
            requireValue(
              !withdrawn(repository, next.current),
              "PLUGIN_REVOKED",
            );
            next.enabled = true;
            break;
          case "disable":
            next.enabled = false;
            break;
          case "rollback":
            requireValue(
              next.previous &&
                next.previous.entry.manifest.version === params.rollbackVersion,
              "PLUGIN_CONFLICT",
            );
            requireValue(
              !withdrawn(repository, next.previous),
              "PLUGIN_REVOKED",
            );
            next.current = next.previous;
            delete next.previous;
            break;
          default:
            throw new PluginError("PLUGIN_INVALID_REQUEST");
        }
        this.save(
          repos,
          this.installed.flatMap((i) =>
            i !== item ? [i] : action === "uninstall" ? [] : [next],
          ),
        );
      }
      return this.snapshot();
    } finally {
      this.busy = false;
    }
  }
}
