import type {
  CanonicalTitlePayload,
  MetadataCandidate,
} from "@streamer-ai/contracts";
import {
  namesTitle,
  parseThematicDiscoveryIntent,
} from "./thematic-discovery-intent.js";

export interface MovieCollection {
  names: string[];
  variants: string[];
  all: boolean;
  checkCredits: boolean;
  completeOnly: false;
}

// These are search hints only. Providers still have to confirm each title.
function baseForms(name: string, preposition: string) {
  if (!/^(?:s|se|o)$/i.test(preposition)) return [name];
  const base = name
    .replace(/(?:em|ovi|(?<=y)m)(?= |$)/giu, "")
    .replace(/ou$/iu, "a");
  const forms = [base];
  if (/cem$/iu.test(name)) forms.push(name.slice(0, -3) + "ec");
  else if (/b(?:em|ovi)$/iu.test(name)) forms.push(base + "o");
  return forms;
}

// A capitalized adjective, topic or continuation is not evidence of a series.
const generic =
  /^(?:more|other|another|some|two|best|good|great|new|latest|top|popular|classic|scary|funny|war|western|family|history|historical|christmas|french|american|british|indian|japanese|chinese|korean|german|italian|spanish|czech|weitere|andere|mehr|beste|neue|deutsche|franzosische|dalsi|jine|nejlepsi|ceske|valecne)\b/i;
const modifier =
  /(?:^| )(?:like|similar|jako|wie|bez|without|ohne|starring|featuring|hercem|hereckou|reziserem|except|excluding|krome|not|jen|only|nur|from|before|after|about|with|mit|uber|podobn\w*)(?: |$)/;

export function movieCollection(message: string): MovieCollection | null {
  if (message.length > 200 || namesTitle(message)) return null;
  const text = message
    .trim()
    .replace(/[.?!]+$/, "")
    .replace(/\s+/g, " ")
    .replace(
      /^(?:(?:pros[ií]m|please|bitte|rychle|quickly|schnell|do hloubky)[, ]+)?(?:(?:najdi|vyhledej|hledej|uka[zž]|vypi[sš]|chci|hled[aá]m|find|show|list|suche?|finde|zeige?)(?: mi| me| mir)? )?/iu,
      "",
    )
    .replace(
      /^(?:rychle|vyv[aá][zž]en[eě]|(?:co )?nejhloub[eě]ji|do hloubky|d[uů]kladn[eě]|quickly|in depth|schnell|gr[uü]ndlich) /iu,
      "",
    )
    .replace(
      /(?:,? (?:pros[ií]m|please|bitte|rychle|vyv[aá][zž]en[eě]|(?:co )?nejhloub[eě]ji|do hloubky|d[uů]kladn[eě]|quickly|in depth|schnell|gr[uü]ndlich))+$/iu,
      "",
    );
  const list = text.replace(
    /^(?:v[sš]echny|ve[sš]ker[eé]|all(?: the)?|alle) /iu,
    "",
  );
  const all = list !== text;
  const after =
    /^(?:filmy|movies|films|filme) (s|se|with|mit|o|ze s[eé]rie|z [řr]ady|in the series|der reihe) (.+)$/iu.exec(
      list,
    );
  const prep = after?.[1] ?? "";
  const name =
    after?.[2] ??
    /^(.+) (?:movies|films|filme|filmy)$/iu.exec(list)?.[1] ??
    /^(.+)-filme$/iu.exec(list)?.[1]?.replaceAll("-", " ") ??
    (all ? /^filmy (.+)$/iu.exec(list)?.[1] : undefined);
  if (!name || (prep.toLowerCase() === "o" && !/ovi$/iu.test(name)))
    return null;
  const key = normalized(name).trim();
  if (
    key.length < 3 ||
    generic.test(key) ||
    modifier.test(key) ||
    parseThematicDiscoveryIntent(name) ||
    (!all && !/^\p{Lu}/u.test(name) && !/^\S+em a \S+em$/iu.test(name))
  )
    return null;

  // Keep a franchise such as Fast and Furious intact. Only a request
  // *with* two characters asks for their individual names.
  const withNames = /^(?:s|se|with|mit)$/iu.test(prep);
  const parts = withNames ? name.split(/ (?:a|and|und|&) /iu) : [name];
  if (
    parts.length > 2 ||
    parts.some(
      (part) =>
        !/^\p{L}[\p{L}'-]*(?: (?:&|\p{L}[\p{L}'-]*)){0,5}$/u.test(part) ||
        (withNames && part.split(" ").length > 3) ||
        (!all &&
          part
            .split(" ")
            .slice(1)
            .some(
              (word) =>
                !/^\p{Lu}/u.test(word) &&
                !/^(?:the|of|to|in|on|der|des|von|und|and|&|a|o|ze|z)$/u.test(
                  word,
                ),
            )),
    )
  )
    return null;
  const forms = parts.map((part) => baseForms(part, prep));
  const names = forms.map((group) => group[0]!);
  if (names.some((term) => term.length < 3)) return null;
  return {
    names,
    variants: forms.flatMap((group) => group.slice(1)),
    all,
    checkCredits: withNames || !prep,
    completeOnly: false,
  };
}

function normalized(text: string) {
  return (
    " " +
    text
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^\p{L}\d]+/gu, " ")
      .replace(/\b(?:and|und|et|a)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim() +
    " "
  );
}

function titleNames(title: Pick<MetadataCandidate, "title" | "originalTitle">) {
  return [title.title, title.originalTitle].map((name) =>
    normalized(name ?? ""),
  );
}

function terms(collection: MovieCollection) {
  return collection.names.length === 1
    ? [...collection.names, ...collection.variants]
    : collection.names;
}

export function collectionTitleScore(
  collection: MovieCollection,
  title: MetadataCandidate,
) {
  if (title.kind !== "movie" || title.ref.entityType !== "movie") return 0;
  const titles = titleNames(title);
  return terms(collection).filter((name) =>
    titles.some((t) => t.includes(normalized(name))),
  ).length;
}

// A proposal without a shared title must be grounded in the synopsis,
// unless the catalog itself established membership via credits or collection ID.
export function matchesCollection(
  collection: MovieCollection,
  metadata: CanonicalTitlePayload,
) {
  if (metadata.kind !== "movie") return false;
  const titles = [
    ...titleNames(metadata),
    ...metadata.localizedTitles.map((t) => normalized(t.value)),
  ];
  const synopsis = normalized(metadata.synopsis);
  const appears = (name: string) => {
    const term = normalized(name);
    return (
      titles.some((t) => t.includes(term)) ||
      ["", "em", "ovi", "e", "a", "ou"].some((suffix) =>
        synopsis.includes(term.trimEnd() + suffix + " "),
      )
    );
  };
  if (collection.names.length === 1) return terms(collection).some(appears);
  return (
    collection.names.every(appears) ||
    (!metadata.synopsis.trim() && collection.names.some(appears))
  );
}
