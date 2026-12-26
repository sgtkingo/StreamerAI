import type { DiscoveryPlan, SearchDepth } from "@streamer-ai/contracts";
import {
  namesTitle,
  parseThematicDiscoveryIntent,
  requestedKind,
  shortSearchModifier,
} from "./thematic-discovery-intent.js";
import { requestsUnseenTitles } from "./unseen-discovery.js";
import { isDescription } from "./wikipedia-discovery.js";

function words(message: string) {
  return message
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function explicitDepth(message: string): SearchDepth | undefined {
  if (namesTitle(message)) return undefined;
  const text = words(message);
  if (
    /\b(?:do hloubky|do detailu|dukladne|podrobne hledani|deep search|search in depth|search thoroughly|grundlich suchen|grundliche suche)\b/.test(
      text,
    )
  )
    return "deep";
  if (
    /\b(?:top (?:[1-3]|favorit\w*|tipy|picks|matches|filmy|movies|serien|treffer)|jen (?:par (?:tipu|filmu)|favorit\w*|nejlepsi\w*)|nejlepsi tipy|rychle hledani|just (?:the )?best|quick (?:picks|search)|nur (?:die )?besten)\b/.test(
      text,
    )
  )
    return "top";
  return undefined;
}

export function thematicBudget(
  depth: SearchDepth | undefined,
  completeOnly: boolean,
) {
  // Complete series require episode checks, so keep a separate, smaller budget.
  if (depth === "top")
    return { retrieve: 4, validate: 4, playable: completeOnly ? 1 : 2 };
  if (completeOnly)
    return { retrieve: 6, validate: depth === "deep" ? 6 : 4, playable: 1 };
  return depth === "deep"
    ? { retrieve: 12, validate: 12, playable: 4 }
    : { retrieve: 8, validate: 8, playable: 2 };
}

// A lightweight harness decision, before starting either search or waking a
// model. Only ask when the answer changes the work we will do.
export function planDiscovery(message: string): DiscoveryPlan {
  const skip = { question: null };
  if (
    requestsUnseenTitles(message) ||
    namesTitle(message) ||
    /\b(?:s\d{1,2}e\d{1,3}|\d{1,2}x\d{1,3})\b|\(\d{4}\)\s*$/i.test(message)
  )
    return skip;
  const searchDepth = explicitDepth(message);
  if (searchDepth) return { question: null, searchDepth };
  const text = words(message);
  const recommend =
    /\b(?:doporuc\w*|navrhni|neco|tip na|na vecer|co si pustit|mam chut na|podobn\w* jako|recommend\w*|suggest\w*|something|tonight|what (?:to|should i) watch|similar to|empfiehl\w*|etwas|heute abend|ahnlich wie)\b/.test(
      text,
    );
  const plot =
    /\b(?:kde|ktery|ktera|ve kterem|nepamatuji|nepamatuju|where|in which|trying to remember|in dem|in der)\b/.test(
      text,
    );
  const thematic = parseThematicDiscoveryIntent(message);
  const kind = requestedKind(message);
  const genreOnly = shortSearchModifier(message);
  if (!recommend && (plot || kind !== "any") && isDescription(message))
    return { question: "depth", recommended: "deep" };
  // Do not mistake a genre word inside a title for a request for recommendations.
  const category =
    thematic &&
    (kind !== "any" || /^(?:a |an |some |nejak|eine? )|\b\d{2}s\b/.test(text));
  const openRequest =
    /^(?:hledam|najdi|chci|find|looking for|suche) (?:a |an |ein |eine )?(?:film|movie|serial|series|serie)$/.test(
      text,
    );
  if (!recommend && !genreOnly && !category && !openRequest) return skip;
  if (
    kind === "any" &&
    !/\b(?:film\w*|movie\w*|serial\w*|series|serie\w*)\b/.test(text) &&
    !/\b(?:like|similar|jako|wie)\b/.test(text)
  )
    return { question: "format", recommended: "any" };
  return {
    question: "depth",
    recommended: plot || text.split(" ").length >= 12 ? "deep" : "top",
  };
}
