import type { DiscoveryFilters, TitleSource } from "@streamer-ai/contracts";
import type { IntentEvalCase } from "./harness-eval-cases.js";
import { createHash } from "node:crypto";
const NOW = "2026-12-06T12:00:00.000Z";
export function normalized(title: string | null) {
  return (
    title
      ?.normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/^(the|an|a) /, "") ?? null
  );
}
export function correct(item: IntentEvalCase, actual: DiscoveryFilters) {
  const near = (a: number | null, b: number | null) =>
    a === b || (a !== null && b !== null && Math.abs(a - b) <= 1);
  return (
    item.kind === actual.kind &&
    near(item.yearFrom, actual.yearFrom) &&
    near(item.yearTo, actual.yearTo) &&
    normalized(item.similarTo) === normalized(actual.similarTo) &&
    normalized(item.person) === normalized(actual.person) &&
    item.includeGenres.length === actual.includeGenres.length &&
    item.includeGenres.every((group) =>
      actual.includeGenres.some((g) => group.includes(g)),
    ) &&
    item.excludeGenres.length === actual.excludeGenres.length &&
    item.excludeGenres.every((g) =>
      actual.excludeGenres.some((actual) => actual === g),
    )
  );
}
export function titleSource(releaseName: string, index: number): TitleSource {
  return {
    id: createHash("md5").update(`${index}:${releaseName}`).digest("hex"),
    providerId: "webshare",
    candidateId: String(index),
    releaseName,
    sizeBytes: null,
    format: {
      label: "Unknown",
      container: null,
      resolution: /\b\d{3,4}p\b/.exec(releaseName)?.[0] ?? null,
      videoCodec: null,
      audioLanguages: [],
      subtitleLanguages: [],
    },
    seasonNumber: null,
    episodeNumber: null,
    checkedAt: NOW,
  };
}
