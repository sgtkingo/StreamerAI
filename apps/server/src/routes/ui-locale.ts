import {
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "@streamer-ai/contracts";
import type { FastifyRequest, FastifyReply } from "fastify";

/** A shared server can serve several languages at once, even before sign-in. */
export function uiLocale(
  request: FastifyRequest,
  reply: FastifyReply,
): SupportedLocale {
  let language: SupportedLocale = "en";
  let best = 0;
  for (const entry of (request.headers["accept-language"] ?? "").split(",")) {
    const match =
      /^\s*([a-z]{2})(?:-[a-z0-9-]+)?\s*(?:;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(
        entry,
      );
    if (!match) continue;
    const tag = match[1]!.toLowerCase();
    const locale = SUPPORTED_LOCALES.find((value) => value === tag);
    const quality = Number(match[2] ?? 1);
    if (locale && quality > best) {
      language = locale;
      best = quality;
    }
  }
  reply.header("Vary", "Accept-Language").header("Content-Language", language);
  return language;
}
