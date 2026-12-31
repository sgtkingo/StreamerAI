import { t } from "./i18n.js";
import { randomUUID } from "node:crypto";
import { readFile, rename, mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseAnnouncement, validWarpTeam } from "@streamer-ai/discovery";
import type { ClientState, WarpConfiguration } from "./types.js";

export function savedGrantFor(
  grant: ClientState["microphone"],
  selected: ClientState["selected"],
) {
  if (!selected || !grant) return;
  const { url, serverId, householdId } = selected;
  if (
    grant.url === url &&
    grant.serverId === serverId &&
    grant.householdId === householdId
  )
    return { url, serverId, householdId };
}

export async function loadClientState(filename: string): Promise<ClientState> {
  try {
    const value = JSON.parse(
      await readFile(filename, "utf8"),
    ) as Partial<ClientState>;
    if (
      typeof value.clientId !== "string" ||
      !/^[a-f0-9-]{36}$/.test(value.clientId)
    )
      throw new Error(t("Invalid client identity"));
    const selected = parseAnnouncement(value.selected);
    const warp = value.warp;
    return {
      clientId: value.clientId,
      selected,
      location: savedGrantFor(value.location, selected),
      microphone: savedGrantFor(value.microphone, selected),
      ...(selected?.url.startsWith("https://") &&
      warp &&
      typeof warp === "object" &&
      (warp.team === undefined || validWarpTeam(warp.team))
        ? {
            warp: {
              team: warp.team,
              autoConnect: !!warp.team && warp.autoConnect === true,
            },
          }
        : {}),
    };
  } catch {
    return { clientId: randomUUID(), selected: null };
  }
}

// Only an ordinary reopening of the saved origin inherits its settings.
// Fresh pairing links (including direct ones) always carry their own policy.
export function savedWarpFor(
  state: ClientState,
  input: string,
  url: string,
  expected?: string,
) {
  return !input.startsWith("streamerai://") &&
    state.selected?.url === url &&
    (!expected || expected === state.selected.serverId)
    ? state.warp
    : undefined;
}
export function configureWarp(
  state: ClientState,
  config: WarpConfiguration,
): ClientState {
  if (
    !config ||
    !state.selected?.url.startsWith("https://") ||
    state.selected.url !== config.url ||
    state.selected.serverId !== config.serverId
  )
    throw Error(
      t("The selected server changed. Check its connection settings again."),
    );
  const { team, autoConnect } = config;
  if (
    (team !== null && team !== "" && !validWarpTeam(team)) ||
    typeof autoConnect !== "boolean"
  )
    throw Error(t("Check the team name and saved HTTPS server."));
  return {
    ...state,
    warp:
      team === null
        ? undefined
        : { team: team || undefined, autoConnect: !!team && autoConnect },
  };
}
export async function saveClientState(
  filename: string,
  value: ClientState,
): Promise<void> {
  await mkdir(dirname(filename), { recursive: true });
  const temporary = filename + ".tmp";
  await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
  await rename(temporary, filename);
}
