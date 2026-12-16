import { networkInterfaces } from "node:os";
import type { StreamerDatabase } from "@streamer-ai/database";
import { startDiscoveryResponder } from "@streamer-ai/discovery";
import { householdIdKey } from "./household-state.js";

export const lanVisibilityKey = "server.lanDiscoveryVisible";

export function advertisedServerUrl(
  webOrigin: string,
  explicit?: string,
  peer?: string,
  interfaces = networkInterfaces(),
) {
  if (explicit) return new URL(explicit).origin;
  const url = new URL(webOrigin);
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    const candidates = Object.values(interfaces)
      .flatMap((x) => x ?? [])
      .filter((x) => x.family === "IPv4" && !x.internal);
    const remote = peer?.split(".").map(Number);
    const address =
      (remote &&
        candidates
          .filter((item) => {
            const mask = item.netmask.split(".").map(Number);
            return item.address
              .split(".")
              .every(
                (octet, i) =>
                  (Number(octet) & mask[i]!) === (remote[i]! & mask[i]!),
              );
          })
          .sort(
            (a, b) =>
              Number(b.cidr?.split("/")[1] ?? 0) -
              Number(a.cidr?.split("/")[1] ?? 0),
          )[0]) ??
      candidates[0];
    if (address) url.hostname = address.address;
  }
  return url.origin;
}

export function startHouseholdDiscovery(
  database: StreamerDatabase,
  webOrigin: string,
  explicit?: string,
) {
  return startDiscoveryResponder({
    getAnnouncement: (peer) => {
      if (database.settings.get<boolean>(lanVisibilityKey) === false)
        return null;
      const account = database.accounts.getHousehold();
      return {
        serverId: database.settings.get<string>("server.instanceId")!,
        householdId: database.settings.get<string>(householdIdKey(account.id)),
        name: account.name || "StreamerAI household",
        url: advertisedServerUrl(webOrigin, explicit, peer),
      };
    },
  });
}
