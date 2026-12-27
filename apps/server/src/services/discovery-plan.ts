import type { DiscoveryPlan, SearchDepth } from "@streamer-ai/contracts";
import {
  namesTitle,
  parseThematicDiscoveryIntent,
  requestedKind,
  shortSearchModifier,
} from "./thematic-discovery-intent.js";
import { movieCollection } from "./movie-collection.js";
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

// Quoted names can contain words like "Deep Search". A request can still
// specify the depth outside those quotes, e.g. 'quick picks like "Heat"'.
function outsideTitles(message: string) {
  return message.replace(/["„“«\x60][^"“”»\x60]*["“”»\x60]/gu, " ");
}

function preference(text: string): SearchDepth | undefined {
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

// Match negation before searching for positive cues. "Ne, hlouběji"
// corrects a prior choice, whereas "ne do hloubky" rules it out.
const negativeDepth =
  /\b(?:ne|nechci|nehledej|nemusis|neni treba|nemusime|not|no need to|don t|nicht) (?:(?:to|mi|tak|hledat|hledani|jit|chodit|search|a|eine) )*(do hloubky|(?:co )?nejhloubeji|hloubeji|dukladne|rychle|vyvazene|(?:quick|deep|balanced) search|grundlich|schnell)\b/g;
function depthInstruction(message: string) {
  return words(message.replace(/^\s*(?:ne|no|nein)\s*[,!.…-]+\s*/i, ""));
}

function excludedChoice(phrase: string): SearchDepth {
  return /^(?:rychle|quick search|schnell)$/.test(phrase) ? "balanced" : "top";
}

export function depthOnly(message: string): SearchDepth | undefined {
  if (namesTitle(message)) return;
  const normalized = depthInstruction(message);
  if (/^(?:fast|deep|quick|standard)$/.test(normalized)) return;
  const text = normalized
    .replace(
      /^(?:(?:prosim|please|bitte|chci|zkus|hledej|hledat|hledani|najdi|to|search|look|suche|such|jeste|radsi|radeji) )+/,
      "",
    )
    .replace(/ (?:prosim|please|bitte|hledani|search|suche)$/, "");
  const negative = [...text.matchAll(negativeDepth)][0];
  return negative?.[0] === text
    ? excludedChoice(negative[1]!)
    : preference(text);
}

export function explicitDepth(message: string): SearchDepth | undefined {
  const unquoted = outsideTitles(message);
  if (namesTitle(unquoted)) return;
  const standalone = depthOnly(unquoted);
  if (standalone) return standalone;
  let alternative: SearchDepth | undefined;
  const text = depthInstruction(unquoted)
    .replace(negativeDepth, (_, phrase: string) => {
      alternative = excludedChoice(phrase);
      return " ";
    })
    .trim();
  if (
    /\b(?:vyvazene hledani|hledej vyvazene|balanced search|ausgewogene suche|vyvazene(?: prosim)?$)\b/.test(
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
    /\b(?:doporuc\w*|najdi|hledej|neco|film|serial)\b.*\brychle(?: prosim)?$/.test(
      text,
    ) ||
    /\b(?:top (?:[1-3]|favorit\w*|tipy|picks|matches|filmy|movies|serien|treffer)|jen (?:par (?:tipu|filmu)|favorit\w*|nejlepsi\w*)|nejlepsi tipy|co nejrychleji|rychle (?:mi )?(?:hledani|najdi|vyber|doporuc|hledej|neco|film|serial)|(?:najdi|doporuc|hledej|vyber) (?:mi )?rychle(?! a )|just (?:the )?best|(?:quick|fast) (?:picks|search)|quickly (?:find|recommend)|schnell suchen|nur (?:die )?besten)\b/.test(
      text,
    )
  )
    return "top";
  return alternative;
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

// A playback question names a title, unlike a plot clue such as "film, kde …".
// Keep the original spelling, including accents, for both search paths.
export function playbackTitle(message: string) {
  const match =
    /^(?:kde (?:se d[aá]|si m[uů][zž]u|mohu|m[uů][zž]u) (?:pustit|sledovat|p[rř]ehr[aá]t|vid[eě]t)|where can i (?:watch|stream)|wo kann ich)\s+(?:(?:film|seri[aá]l|movie|series|den film)\s+)?(.+?)(?:\s+(?:sehen|streamen))?\s*[?!.]*$/iu.exec(
      message.trim(),
    );
  // A short, explicitly named request ("Najdi mi Matrix") needs no model.
  const named =
    /^(?:najdi(?: mi)?|hled[aá]m|find(?: me)?)\s+(?:(?:film|movie)\s+)?(.+?)\s*[?!.]*$/iu.exec(
      message.trim(),
    )?.[1];
  const title =
    match?.[1]?.trim() ??
    (named &&
    /^\p{Lu}[\p{L}\d'-]*(?:\s+[\p{L}\d'-]+){0,2}$/u.test(named) &&
    !/\b(?:film|films|filmy|filme|serial|movies?|series|podobn\w*|jako|like|rychle|vyvazene|dukladne)\b/.test(
      words(named),
    ) &&
    !parseThematicDiscoveryIntent(named)
      ? named
      : undefined);
  if (
    !title ||
    /^(?:neco|nejak\w*|something|etwas|o|s|kde|jako|like|about|with)\b/.test(
      words(title),
    ) ||
    shortSearchModifier(title)
  )
    return;
  return title;
}

export interface PlanningDecision {
  fallback: DiscoveryPlan;
  analyze?: boolean;
  checkTitle?: boolean;
  // Do not let a guess discard explicit recommendation/format cues.
  recommendation?: boolean;
  fixedFormat?: boolean;
}

function ask(format: boolean, recommended: SearchDepth): DiscoveryPlan {
  return format
    ? { question: "format", recommended: "any", recommendedDepth: recommended }
    : { question: "depth", recommended };
}

// The local decision is also the fallback if inference is off or too slow.
export function decideDiscovery(message: string): PlanningDecision {
  const skip: PlanningDecision = { fallback: { question: null } };
  if (
    requestsUnseenTitles(message) ||
    playbackTitle(message) ||
    /\b(?:s\d{1,2}e\d{1,3}|\d{1,2}x\d{1,3})\b/i.test(message)
  )
    return skip;
  const searchDepth = explicitDepth(message);
  if (searchDepth) return { fallback: { question: null, searchDepth } };
  const collection = movieCollection(message);
  if (collection)
    return { fallback: ask(false, collection.all ? "deep" : "balanced") };
  const text = words(outsideTitles(message));
  const compare = /\b(?:jako|podobn\w*|like|similar to|ahnlich wie|wie)\b/.test(
    text,
  );
  const recommend =
    /\b(?:doporuc\w*|navrhni|tip na|na vecer|co si pustit|mam chut na|recommend\w*|suggest\w*|tonight|what (?:to|should i) watch|empfiehl\w*|heute abend)\b/.test(
      text,
    );
  if (
    (namesTitle(message) || /\(\d{4}\)\s*$/.test(message)) &&
    !compare &&
    !recommend
  )
    return skip;
  const kind = requestedKind(text);
  const formatGiven =
    kind !== "any" ||
    /\b(?:film\w*|movie\w*|serial\w*|series|serie\w*)\b/.test(text);
  const thematic = parseThematicDiscoveryIntent(message);
  const modifier = shortSearchModifier(message);
  const request =
    /^(?:prosim |please |bitte )?(?:hledam|najdi|chci|vyber|pust|find|looking for|suche) (?:mi |si |me |mir )?/;
  const category = request.test(text)
    ? shortSearchModifier(
        text.replace(request, "").replace(/^(?:a|an|ein|eine|einen) /, ""),
      )
    : modifier;
  const generic = /\b(?:neco|something|etwas)\b/.test(text);
  const actor =
    /\b(?:starring|featuring|directed by|reziser\w*|hercem|hereckou)\b/.test(
      text,
    ) ||
    /\b(?:s|se|with|mit)\s+\p{Lu}[\p{L}'-]+\s+\p{Lu}/u.test(message) ||
    (/\b(?:s|with|mit) [a-z]+ [a-z]+/.test(text) &&
      (formatGiven ||
        generic ||
        !!thematic ||
        request.test(text) ||
        recommend));
  const similar =
    compare &&
    (recommend ||
      generic ||
      formatGiven ||
      request.test(text) ||
      /^(?:podobn\w*|similar to|ahnlich wie) /.test(text));
  const plot =
    /\b(?:kde|ktery|ktera|ve kterem|nepamatuji|nepamatuju|where|in which|trying to remember|in dem|in der)\b/.test(
      text,
    );
  const about = /\b(?:film|serial|movie|series|serie) (?:o|about|uber) .+/.test(
    text,
  );
  const wordCount = text.split(" ").length;
  const detailed = wordCount >= 12;
  if (
    !similar &&
    !recommend &&
    !actor &&
    (plot || formatGiven) &&
    (about || isDescription(message))
  )
    return {
      fallback: ask(false, "deep"),
      analyze: !plot && wordCount <= 6,
      fixedFormat: true,
    };

  const knownCategory = !!(
    category ||
    (thematic &&
      (formatGiven ||
        generic ||
        request.test(text) ||
        /^(?:a |an |some |nejak|eine? )|\b\d{2}s\b/.test(text)))
  );
  const mood =
    /^(?:chci se|chtel\w* bych|rad\w* bych|i want to|i d like|ich mochte) /.test(
      text,
    );
  const recall = /^(?:pamatuj\w* si|i remember|ich erinnere mich) /.test(text);
  const clear = recommend || actor || similar || knownCategory;
  const ambiguous =
    !clear &&
    (generic ||
      mood ||
      recall ||
      /^(?:hledam|najdi mi) /.test(text) ||
      (wordCount >= 5 && isDescription(message)));
  if (!clear && !ambiguous) return skip;
  // A weak cue inside a name ("Něco na té Mary je") is insufficient.
  // Check a possible literal against the catalog before consulting the agent.
  const possibleTitle =
    !clear &&
    !thematic &&
    !formatGiven &&
    generic &&
    !request.test(text) &&
    message.length <= 100 &&
    !/[@\r\n]|https?:|\d{7}/i.test(message) &&
    !detailed;
  const named = possibleTitle && /\s\p{Lu}\p{Ll}+/u.test(message);
  const constrained =
    thematic ||
    category?.genre ||
    similar ||
    actor ||
    /\b(?:bez|without|ohne)\b/.test(text);
  const depth =
    plot || detailed || recall
      ? "deep"
      : constrained || mood
        ? "balanced"
        : "top";
  const fixedFormat = formatGiven || similar || recall;
  return {
    fallback:
      named || (!clear && !generic && !mood && !recall)
        ? { question: null }
        : ask(!fixedFormat, depth),
    analyze:
      !named &&
      (ambiguous ||
        actor ||
        similar ||
        (recommend && !knownCategory && !formatGiven && !generic)),
    checkTitle: possibleTitle,
    recommendation: clear || !!thematic,
    fixedFormat,
  };
}

export function planDiscovery(message: string): DiscoveryPlan {
  return decideDiscovery(message).fallback;
}

export function resolveAnalysis(
  local: PlanningDecision,
  analysis: {
    intent: "title" | "recommendation" | "plot";
    question: "none" | "depth" | "format";
    depth: SearchDepth;
  },
): DiscoveryPlan {
  if (local.recommendation && analysis.intent !== "recommendation")
    return local.fallback;
  if (analysis.intent === "title") return { question: null };
  if (analysis.intent === "plot") return ask(false, "deep");
  if (analysis.question === "none") return local.fallback;
  const depth =
    analysis.depth === "top" &&
    local.fallback.question === "depth" &&
    local.fallback.recommended === "balanced"
      ? "balanced"
      : analysis.depth;
  return ask(
    !local.fixedFormat &&
      (analysis.question === "format" || local.fallback.question === "format"),
    depth,
  );
}
