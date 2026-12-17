import { requireHousehold, uuid } from "./households.js";
import {
  body,
  enforceRateLimit,
  hash,
  HttpError,
  json,
  record,
} from "./http.js";
import type { Env, Principal } from "./types.js";

const lifetimeMs = 300_000;
const secret = /^[0-9a-f]{64}$/;
const teamName = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function sixDigits() {
  const sample = new Uint32Array(1);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0]! >= 4_294_000_000);
  return String(sample[0]! % 1_000_000).padStart(6, "0");
}

function httpsOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length > 255)
    throw new HttpError(400, "invalid_origin");
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.origin !== value ||
    /^(?:localhost\.?|127\..*|0\.0\.0\.0|\[::1\]|\[::\])$/i.test(url.hostname)
  )
    throw new HttpError(400, "invalid_origin");
  return url.origin;
}

export async function publishConnectionInvite(
  request: Request,
  env: Env,
  principal: Principal,
  now: number,
) {
  const { householdId, deviceId } = principal;
  if (
    principal.method !== "device" ||
    principal.purpose !== "login" ||
    !householdId ||
    !deviceId ||
    principal.mergeAckRequired
  )
    throw new HttpError(403, "household_scope_required");
  const input = record(await body(request, 1024));
  const qrHash = input.qrHash;
  if (typeof qrHash !== "string" || !secret.test(qrHash))
    throw new HttpError(400, "invalid_invite");
  if (request.method === "DELETE") {
    await env.DB.prepare(
      "DELETE FROM cloud_connection_invite WHERE household_id=? AND device_id=? AND qr_hash=?",
    )
      .bind(householdId, deviceId, qrHash)
      .run();
    return json({ stopped: true });
  }
  const origin = httpsOrigin(input.origin);
  if (
    input.requiresWarp !== undefined &&
    typeof input.requiresWarp !== "boolean"
  )
    throw new HttpError(400, "invalid_invite");
  const { serverId, warpTeam } = input;
  if (
    warpTeam != null &&
    (!input.requiresWarp ||
      typeof warpTeam !== "string" ||
      !teamName.test(warpTeam))
  )
    throw new HttpError(400, "invalid_invite");
  if (!uuid(serverId)) throw new HttpError(400, "invalid_invite");
  if (input.householdId !== householdId)
    throw new HttpError(403, "household_scope_forbidden");
  await enforceRateLimit(
    env.DB,
    `connection-publish:${householdId}`,
    10,
    300,
    now,
  );
  const household = await requireHousehold(env, principal, householdId, true);
  if (household.server_id !== serverId || household.merged_into)
    throw new HttpError(409, "server_identity_changed");
  await env.DB.prepare(
    "DELETE FROM cloud_connection_invite WHERE expires_at <= ?",
  )
    .bind(now)
    .run();
  const expiresAt = now + lifetimeMs;
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = sixDigits();
    const invite = await env.DB.prepare(
      `INSERT INTO cloud_connection_invite
       (household_id, device_id, server_id, origin, code, qr_hash, expires_at, requires_warp, warp_team)
       SELECT h.id, d.id, h.server_id, ?, ?, ?, ?, ?, ?
       FROM cloud_household h JOIN cloud_device d ON d.household_id=h.id
       WHERE h.id=? AND h.account_id=? AND h.server_id=? AND h.merged_into IS NULL
         AND d.id=? AND d.account_id=h.account_id AND d.revoked_at IS NULL
         AND d.expires_at>? AND d.merge_ack_required=0
         AND NOT EXISTS (SELECT 1 FROM cloud_connection_invite WHERE code=?)
       ON CONFLICT(household_id) DO UPDATE SET
         device_id=excluded.device_id, server_id=excluded.server_id, origin=excluded.origin,
         requires_warp=excluded.requires_warp, warp_team=excluded.warp_team,
         code=excluded.code, qr_hash=excluded.qr_hash, expires_at=excluded.expires_at
       RETURNING code, expires_at AS expiresAt`,
    )
      .bind(
        origin,
        code,
        qrHash,
        expiresAt,
        input.requiresWarp ? 1 : 0,
        warpTeam ?? null,
        householdId,
        principal.account.id,
        serverId,
        deviceId,
        now,
        code,
      )
      .first<{ code: string; expiresAt: number }>();
    if (invite) return json(invite);
  }
  throw new HttpError(503, "invite_unavailable");
}

export async function resolveConnectionInvite(
  request: Request,
  env: Env,
  now: number,
) {
  const { code, key } = record(await body(request, 1024));
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  let lookup: "code" | "qr_hash";
  let value: string;
  if (typeof code === "string" && /^\d{6}$/.test(code) && key === undefined) {
    await enforceRateLimit(env.DB, `connection-code:${ip}`, 10, 300, now);
    lookup = "code";
    value = code;
  } else if (
    typeof key === "string" &&
    secret.test(key) &&
    code === undefined
  ) {
    await enforceRateLimit(env.DB, `connection-qr:${ip}`, 30, 300, now);
    lookup = "qr_hash";
    value = await hash(key);
  } else {
    throw new HttpError(400, "invalid_invite");
  }
  const invite = await env.DB.prepare(
    `SELECT i.origin, i.server_id AS serverId, i.requires_warp AS requiresWarp,
            i.warp_team AS warpTeam, i.expires_at AS expiresAt
     FROM cloud_connection_invite i
     JOIN cloud_household h ON h.id=i.household_id AND h.server_id=i.server_id
     JOIN cloud_device d ON d.id=i.device_id AND d.household_id=h.id AND d.account_id=h.account_id
     WHERE i.${lookup}=? AND i.expires_at>? AND h.merged_into IS NULL
       AND d.revoked_at IS NULL AND d.expires_at>? AND d.merge_ack_required=0`,
  )
    .bind(value, now, now)
    .first<{
      origin: string;
      serverId: string;
      requiresWarp: number;
      warpTeam: string | null;
      expiresAt: number;
    }>();
  if (!invite) throw new HttpError(404, "invite_expired");
  return json({
    origin: invite.origin,
    serverId: invite.serverId,
    ...(invite.requiresWarp
      ? {
          requiresWarp: true,
          warpTeam: invite.warpTeam ?? undefined,
          // Only a QR grant still needs redemption after WARP setup. A manual
          // lookup starts a separate local approval with its own lifetime.
          expiresAt: lookup === "qr_hash" ? invite.expiresAt : undefined,
        }
      : {}),
  });
}
