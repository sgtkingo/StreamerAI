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

// Only a standalone instruction can amend a previous query in chat.
export function depthOnly(message: string): SearchDepth | undefined {
  if (namesTitle(message)) return;
  const normalized = words(message);
  // A single word can be a literal title. Require a cue like “deep search”.
  if (/^(?:fast|deep|quick|standard)$/.test(normalized)) return;
  const text = normalized
    .replace(
      /^(?:(?:prosim|please|bitte|chci|zkus|hledej|hledat|hledani|najdi|to|search|look|suche|such|jeste|radsi|radeji) )+/,
      "",
    )
    .replace(/ (?:prosim|please|bitte|hledani|search|suche)$/, "");
  if (
    /^(?:rychl[ey]|co nejrychleji|jen top favority|quick|quickly|fast|top picks|schnell|nejlepsi tipy)$/.test(
      text,
    )
  )
    return "top";
  if (
    /^(?:vyvazene|vyvazeny|normalne|balanced|standard|ausgewogen)$/.test(text)
  )
    return "balanced";
  if (
    /^(?:(?:co )?nejhloubeji|hloubeji|do hloubky|dukladne|co nejdukladneji|deep|deeper|as deep as possible|thoroughly|grundlich|so grundlich wie moglich)$/.test(
      text,
    )
  )
    return "deep";
}

export function explicitDepth(message: string): SearchDepth | undefined {
  if (namesTitle(message)) return undefined;
  const standalone = depthOnly(message);
  if (standalone) return standalone;
  // Ignore a negated instruction without dropping a positive alternative.
  const text = words(message)
    .replace(
      /\b(?:ne|nechci|nehledej|not|nicht) (?:(?:hledat|a|eine) )?(?:do hloubky|co nejhloubeji|dukladne|rychle|vyvazene|(?:quick|deep|balanced) search|grundlich|schnell)\b/g,
      " ",
    )
    .trim();
  if (
    /\b(?:doporuc\w*|najdi|hledej|neco|film|serial)\b.*\brychle(?: prosim)?$/.test(
      text,
    )
  )
    return "top";
  if (
    /\b(?:vyvazene hledani|hledej vyvazene|balanced search|ausgewogene suche)\b/.test(
      text,
    )
  )
    return "balanced";
  if (
    /\b(?:co nejhloubeji|co nejdukladneji|hledej hloubeji|do hloubky|do detailu|dukladne|podrobne hledani|deep search|as deep as possible|search in depth|search thoroughly|so grundlich wie moglich|grundlich suchen|grundliche suche)\b/.test(
      text,
    )
  )
    return "deep";
  if (
    /\b(?:top (?:[1-3]|favorit\w*|tipy|picks|matches|filmy|movies|serien|treffer)|jen (?:par (?:tipu|filmu)|favorit\w*|nejlepsi\w*)|nejlepsi tipy|co nejrychleji|rychle (?:mi )?(?:hledani|najdi|vyber|doporuc|hledej|neco|film|serial)|(?:najdi|doporuc|hledej|vyber) (?:mi )?rychle(?! a )|just (?:the )?best|(?:quick|fast) (?:picks|search)|quickly (?:find|recommend)|schnell suchen|nur (?:die )?besten)\b/.test(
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

// Limits apply per provider and query variant. Do not bypass cache or
// weaken release matching when changing the number of files inspected.
export function sourceBudget(
  depth: SearchDepth | undefined,
  route: "proposal" | "thematic" | "complete",
) {
  if (route === "complete") return { inspect: 30, playable: 30 };
  if (depth === "top") return { inspect: 4, playable: 2 };
  if (depth === "deep")
    return { inspect: 20, playable: route === "thematic" ? 6 : 12 };
  return { inspect: 12, playable: route === "thematic" ? 3 : 12 };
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
  const detailed = plot || text.split(" ").length >= 12;
  const constrained =
    thematic ||
    genreOnly?.genre ||
    /\b(?:jako|like|similar|wie|bez|without|ohne|starring|with|mit|s|se)\b/.test(
      text,
    );
  const recommended = detailed ? "deep" : constrained ? "balanced" : "top";
  if (
    kind === "any" &&
    !/\b(?:film\w*|movie\w*|serial\w*|series|serie\w*)\b/.test(text) &&
    !/\b(?:like|similar|jako|wie)\b/.test(text)
  )
    return {
      question: "format",
      recommended: "any",
      recommendedDepth: recommended,
    };
  return { question: "depth", recommended };
}
