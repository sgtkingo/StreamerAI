export interface PluginRepository {
  id: string;
  url: string;
  publicKey: string;
  revision: number | null;
  lastRefreshedAt?: string | null;
  status: "unconfigured" | "ready" | "expired" | "unavailable" | "empty";
}

export interface PluginManifest {
  schemaVersion: 1;
  sdkVersion: 1;
  id: string;
  name: string;
  description: string;
  author: string;
  category: "subtitle" | "metadata" | "media";
  version: string;
  permissions: { origins: string[] };
}

export interface PluginOffer {
  repo: string;
  manifest: PluginManifest;
  publisher: "official" | "community";
  artifact: { url: string; sha256: string; bytes: number };
  legacyConnected?: boolean;
}

export interface InstalledPlugin extends PluginOffer {
  enabled: boolean;
  revoked: boolean;
  connected?: boolean;
  rollbackVersion: string | null;
  rollbackOrigins: string[];
}

export interface BundledService {
  id: string;
  name: string;
  description: string;
  category: "media" | "metadata" | "subtitle" | "sync";
  publisher: "official" | "community";
  author: string;
  version: string;
  preinstalled: boolean;
  installed: boolean;
  connected: boolean;
}

export interface PlannedService {
  id: string;
  name: string;
  description: string;
  category: "metadata" | "subtitle" | "search" | "sync";
  reserved: boolean;
  released: boolean;
}

export interface PluginCatalog {
  repositories: PluginRepository[];
  available: PluginOffer[];
  installed: InstalledPlugin[];
  bundled?: BundledService[];
  planned?: PlannedService[];
}

export type PluginAction =
  | { action: "refresh"; repo?: string }
  | { action: "reserve" | "cancel-reservation"; id: string }
  | {
      action: "install-bundled" | "uninstall-bundled";
      id: string;
      version: string;
    }
  | { action: "add-repository"; repo: string; url: string; publicKey: string }
  | { action: "remove-repository"; repo: string }
  | {
      action: "install";
      repo: string;
      id: string;
      version: string;
      sha256: string;
    }
  | {
      action: "enable" | "disable" | "uninstall";
      id: string;
      version: string;
      sha256: string;
    }
  | {
      action: "rollback";
      id: string;
      version: string;
      sha256: string;
      rollbackVersion: string;
    };
