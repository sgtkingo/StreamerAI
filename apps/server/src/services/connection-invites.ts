import { createHash, randomBytes, randomUUID } from "node:crypto";
import { toDataURL } from "qrcode";

type Target = {
  origin: string;
  requiresWarp: boolean;
  warpTeam?: string;
  serverId: string;
  accountId: string;
  householdId: string;
  cloudUserId: string;
};
type Invite = {
  id: string;
  code: string;
  expiresAt: number;
  qrCodeDataUrl: string;
  connectUrl: string;
};
type ActiveInvite = {
  target: Target;
  qrHash: string;
  cancelled: boolean;
  display: Invite;
};
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export class ConnectionInviteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export class ConnectionInvites {
  private active?: ActiveInvite;
  private busy = false;

  constructor(
    private readonly cloudUrl: string,
    private readonly getCredential: (
      accountId: string,
    ) => Promise<{ token: string } | null>,
    private readonly fetcher: typeof fetch,
    private readonly now: () => number,
  ) {}

  currentId(target: Target | null) {
    const invite = this.active;
    return target &&
      invite &&
      !invite.cancelled &&
      invite.target.origin === target.origin &&
      invite.target.requiresWarp === target.requiresWarp &&
      invite.target.warpTeam === target.warpTeam &&
      invite.target.serverId === target.serverId &&
      invite.target.accountId === target.accountId &&
      invite.target.householdId === target.householdId &&
      invite.target.cloudUserId === target.cloudUserId
      ? invite.display.id
      : null;
  }

  private async request(
    method: "POST" | "DELETE",
    accountId: string,
    payload: object,
  ) {
    const credential = await this.getCredential(accountId);
    if (!credential)
      throw new ConnectionInviteError(409, "CONNECTION_CLOUD_REQUIRED");
    const response = await this.fetcher(
      new URL("/v1/connection-invites", this.cloudUrl),
      {
        method,
        headers: {
          authorization: `Bearer ${credential.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    ).catch(() => undefined);
    if (response?.status === 401 || response?.status === 403)
      throw new ConnectionInviteError(409, "CONNECTION_CLOUD_REQUIRED");
    if (response?.status === 409)
      throw new ConnectionInviteError(409, "CONNECTION_SERVER_CHANGED");
    if (!response?.ok)
      throw new ConnectionInviteError(
        response?.status === 429 ? 429 : 503,
        "CONNECTION_CLOUD_UNAVAILABLE",
      );
    return response;
  }

  async publish(target: Target, previousId?: string) {
    if (this.busy) throw new ConnectionInviteError(409, "CONNECTION_BUSY");
    // A stale timer must not restart sharing after another tab stopped it.
    const currentId = this.currentId(target);
    if (previousId !== undefined && previousId !== currentId)
      throw new ConnectionInviteError(409, "CONNECTION_INVITE_CHANGED");
    if (
      !previousId &&
      currentId &&
      this.active &&
      this.active.display.expiresAt > this.now()
    )
      return this.active.display;
    this.busy = true;
    try {
      const key = randomBytes(32).toString("hex");
      const qrHash = digest(key);
      const connectUrl = new URL("/connect", this.cloudUrl);
      const qr = new URL(connectUrl);
      qr.hash = key;
      const qrCodeDataUrl = await toDataURL(qr.href, { width: 240, margin: 2 });
      const { accountId, origin, serverId, householdId } = target;
      const response = await this.request("POST", accountId, {
        origin,
        ...(target.requiresWarp
          ? { requiresWarp: true, warpTeam: target.warpTeam }
          : {}),
        serverId,
        householdId,
        qrHash,
      });
      const data = (await response.json().catch(() => null)) as Partial<
        Pick<Invite, "code" | "expiresAt">
      > | null;
      const maxExpiry = this.now() + 300_000;
      if (
        !data?.code ||
        !/^\d{6}$/.test(data.code) ||
        typeof data.expiresAt !== "number" ||
        !Number.isSafeInteger(data.expiresAt) ||
        data.expiresAt <= this.now()
      )
        throw new ConnectionInviteError(503, "CONNECTION_CLOUD_UNAVAILABLE");
      const display = {
        id: randomUUID(),
        code: data.code,
        expiresAt: Math.min(data.expiresAt, maxExpiry),
        qrCodeDataUrl,
        connectUrl: connectUrl.href,
      };
      this.active = { target, qrHash, cancelled: false, display };
      return display;
    } finally {
      this.busy = false;
    }
  }

  async stopForRouteChange(accountId: string) {
    if (this.busy) throw new ConnectionInviteError(409, "CONNECTION_BUSY");
    if (this.active) await this.stop(accountId, this.active.display.id);
  }

  async stop(accountId: string, id: string) {
    if (this.busy) throw new ConnectionInviteError(409, "CONNECTION_BUSY");
    const invite = this.active;
    if (
      !invite ||
      invite.target.accountId !== accountId ||
      invite.display.id !== id
    )
      return;
    // Block redemption immediately. Keep the hash for retries if Cloud is offline.
    invite.cancelled = true;
    this.busy = true;
    try {
      await this.request("DELETE", accountId, { qrHash: invite.qrHash });
      this.active = undefined;
    } finally {
      this.busy = false;
    }
  }

  redeem(target: Target, key: unknown, issueViewer: () => void) {
    const invite = this.active;
    if (
      !invite ||
      this.busy ||
      this.currentId(target) !== invite.display.id ||
      invite.display.expiresAt <= this.now() ||
      typeof key !== "string" ||
      !/^[0-9a-f]{64}$/.test(key) ||
      digest(key) !== invite.qrHash
    )
      return false;
    issueViewer();
    this.active = undefined;
    // The cloud delete matches this QR hash, even if a new invite is published first.
    void this.request("DELETE", target.accountId, {
      qrHash: invite.qrHash,
    }).catch(() => {
      // Offline entries expire in Cloud. The local grant is already consumed.
    });
    return true;
  }
}
