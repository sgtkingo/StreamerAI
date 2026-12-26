import { t } from "./i18n.js";
import { normalizeServerUrl } from "@streamer-ai/discovery";
import { validTeam } from "./warp-setup.js";

const cloudOrigin = "https://cloud.streamer-ai.workers.dev";
const qrKey = /^[0-9a-f]{64}$/;

export async function resolveCloudConnection(
  input: string,
  fetcher: typeof fetch,
  signal?: AbortSignal,
): Promise<string> {
  const url = URL.parse(input);
  const key =
    url?.origin === cloudOrigin && url.pathname === "/connect"
      ? url.hash.slice(1)
      : "";
  const code = /^\d{6}$/.test(input) ? input : "";
  if (!code && !qrKey.test(key)) return input;
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetcher(
    `${cloudOrigin}/v1/connection-invites/resolve`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(code ? { code } : { key }),
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    },
  ).catch((error: unknown) => {
    signal?.throwIfAborted();
    throw new Error(
      t(
        "Cloud pairing is unavailable. Check your internet connection and try again.",
      ),
      { cause: error },
    );
  });
  if (response.status === 404)
    throw new Error(
      t(
        "This invitation has expired or is no longer available. Ask the server owner for a new code.",
      ),
    );
  if (response.status === 429)
    throw new Error(
      t("Too many code attempts. Wait a few minutes and try again."),
    );
  if (!response.ok)
    throw new Error(t("Cloud pairing is unavailable. Try again shortly."));
  const data = (await response.json()) as {
    origin?: unknown;
    serverId?: unknown;
    requiresWarp?: unknown;
    warpTeam?: unknown;
    expiresAt?: unknown;
  };
  if (
    typeof data.origin !== "string" ||
    typeof data.serverId !== "string" ||
    !data.serverId
  )
    throw new Error(t("Cloud pairing returned invalid server information."));
  const link = new URL("streamerai://connect");
  link.search = new URLSearchParams({
    url: data.origin,
    serverId: data.serverId,
    invitation: key || "manual",
  }).toString();
  if (data.requiresWarp === true) {
    link.searchParams.set("warp", "1");
    if (data.warpTeam != null) {
      if (!validTeam(data.warpTeam))
        throw new Error(
          t("Invalid Cloudflare organization. Request a new invitation."),
        );
      link.searchParams.set("warpTeam", data.warpTeam);
    }
    if (key && Number.isSafeInteger(data.expiresAt))
      link.searchParams.set("expiresAt", String(data.expiresAt));
  }
  return link.href;
}

export const REMOTE_WEB_PREFERENCES = Object.freeze({
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
});
export function isSafeExternalUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      value.length <= 4096 &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
export function isServerNavigation(value: string, serverUrl: string): boolean {
  try {
    return new URL(value).origin === normalizeServerUrl(serverUrl);
  } catch {
    return false;
  }
}

export function isServerMicrophoneRequest(
  origin: string,
  serverUrl: string,
  mediaTypes: string[],
): boolean {
  return (
    isServerNavigation(origin, serverUrl) &&
    mediaTypes.length === 1 &&
    mediaTypes[0] === "audio"
  );
}
export function parseConnectionInput(value: unknown): {
  url: string;
  expectedServerId?: string;
  invitation?: string;
  requiresWarp?: boolean;
  warpTeam?: string;
  expiresAt?: number;
} {
  if (typeof value !== "string" || value.length > 4096)
    throw new Error(
      t("Enter a server address or scan its connection QR code."),
    );
  if (value.startsWith("streamerai://")) {
    const link = new URL(value);
    if (link.hostname !== "connect" || link.username || link.password)
      throw new Error(t("Invalid server connection link."));
    const serverId = link.searchParams.get("serverId");
    if (serverId && !/^[a-zA-Z0-9:_-]{1,160}$/.test(serverId))
      throw new Error(t("Invalid server identity."));
    const url = normalizeServerUrl(link.searchParams.get("url") ?? "");
    const invitation = link.searchParams.get("invitation");
    if (link.searchParams.getAll("warp").length > 1)
      throw new Error(
        t("Ambiguous connection mode. Request a new invitation."),
      );
    const warp = link.searchParams.get("warp") === "1";
    const team = link.searchParams.get("warpTeam");
    if (warp && !url.startsWith("https://"))
      throw new Error(t("A WARP connection needs a secure server address."));
    if (
      warp &&
      team !== null &&
      (!validTeam(team) || link.searchParams.getAll("warpTeam").length !== 1)
    )
      throw new Error(
        t("Invalid Cloudflare organization. Request a new invitation."),
      );
    if (
      invitation !== null &&
      (!serverId ||
        !url.startsWith("https://") ||
        (invitation !== "manual" && !qrKey.test(invitation)))
    )
      throw new Error(t("Invalid server invitation."));
    const expiresAt = Number(link.searchParams.get("expiresAt"));
    const expiringQR =
      warp &&
      invitation &&
      invitation !== "manual" &&
      Number.isSafeInteger(expiresAt) &&
      expiresAt > 0;
    return {
      url,
      ...(serverId ? { expectedServerId: serverId } : {}),
      ...(invitation ? { invitation } : {}),
      ...(warp ? { requiresWarp: true } : {}),
      ...(warp && team ? { warpTeam: team } : {}),
      ...(expiringQR ? { expiresAt } : {}),
    };
  }
  return { url: normalizeServerUrl(value) };
}
export function isTrustedShellFrame(
  frame: { url: string; parent: unknown } | null,
  shellUrl: string,
): boolean {
  return !!frame && frame.parent === null && frame.url === shellUrl;
}
