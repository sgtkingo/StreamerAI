import { t } from "./i18n.js";
import {
  ServerConnectionError,
  type ServerAnnouncement,
} from "@streamer-ai/discovery";
import { connectionError } from "./connection-error.js";

export const LOCAL_SERVER = "https://localhost:8443";
export const LOCAL_SETUP = "--setup-local";

export function launchRequest(argv: string[]) {
  return argv.includes(LOCAL_SETUP)
    ? LOCAL_SETUP
    : argv.find((arg) => arg.startsWith("streamerai://"));
}

export function serverChoices(
  found: ServerAnnouncement[],
  saved: ServerAnnouncement | null,
) {
  const groups = new Map<string, ServerAnnouncement[]>();
  for (const item of found) {
    const choices = groups.get(item.serverId) ?? [];
    if (!choices.some((candidate) => candidate.url === item.url))
      choices.push(item);
    groups.set(item.serverId, choices);
  }
  for (const [id, items] of groups) {
    if (saved?.serverId === id) {
      const compatible = items.filter(
        (item) =>
          item.url !== saved.url &&
          !(saved.url.startsWith("https:") && item.url.startsWith("http:")),
      );
      groups.set(id, [saved, ...compatible]);
    }
  }
  return groups;
}

// Try alternate addresses only after a transport failure. A certificate,
// access or identity error must never cause a silent switch to another origin.
export async function resolveChoice(
  url: string,
  expected: string | undefined,
  choices: ServerAnnouncement[],
  verify: (url: string, id?: string) => Promise<ServerAnnouncement>,
) {
  const urls =
    expected && choices[0]?.url === url
      ? choices
          .filter(
            (item) =>
              item.serverId === expected &&
              !(url.startsWith("https:") && item.url.startsWith("http:")),
          )
          .map((item) => item.url)
      : [url];
  for (const address of urls.slice(0, 4)) {
    try {
      return await verify(address, expected);
    } catch (reason) {
      const error = connectionError(reason);
      if (
        !(error instanceof ServerConnectionError) ||
        error.kind !== "unavailable" ||
        address === urls.at(-1)
      )
        throw error;
    }
  }
  throw new ServerConnectionError(
    t(
      "No matching address responded. Search again or enter the server address.",
    ),
    "unavailable",
  );
}
