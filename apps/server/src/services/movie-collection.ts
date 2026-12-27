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
  all: boolean;
  completeOnly: false;
}

// Only accept a whole list request. A plot, comparison, actor's full name
// or extra constraint still needs the ordinary filter and proposal paths.
export function movieCollection(message: string): MovieCollection | null {
  if (message.length > 200 || namesTitle(message)) return null;
  const text = message
    .trim()
    .replace(/[.?!]+$/, "")
    .replace(/\s+/g, " ")
    .replace(
      /^(?:(?:pros[ií]m|please|bitte) )?(?:(?:najdi|vyhledej|uka[zž]|vypi[sš]|chci|hled[aá]m|find|show|list|suche|zeige)(?: mi| me| mir)? )?/iu,
      "",
    );
  const list = text.replace(
    /^(?:v[sš]echny|ve[sš]ker[eé]|all(?: the)?|alle) /iu,
    "",
  );
  const all = list !== text;
  const after =
    /^(?:filmy|movies|films|filme) (s|se|with|mit|o|about|[uü]ber|ze s[eé]rie|z [řr]ady|in the series|der reihe) (.+)$/iu.exec(
      list,
    );
  const name =
    after?.[2] ??
    /^(.+) (?:movies|films|filme)$/iu.exec(list)?.[1] ??
    (all ? /^filmy (.+)$/iu.exec(list)?.[1] : undefined);
  if (
    !name ||
    // "Find two films" and "movies about time travel" are not names.
    (!/^\p{Lu}/u.test(name) &&
      !/^filmy (?:s|se) \S+em a \S+em$/iu.test(list)) ||
    parseThematicDiscoveryIntent(name) ||
    /\b(?:like|similar|jako|wie|bez|without|ohne|starring|featuring|hercem|here[cč]kou|re[zž]is[eé]rem)\b/iu.test(
      name,
    )
  )
    return null;

  const names = name.split(/ (?:a|and|und|&) /iu);
  const withPerson = /^(?:s|se|with|mit)$/iu.test(after?.[1] ?? "");
  if (
    names.length > 2 ||
    names.some(
      (part) =>
        !/^[\p{L}][\p{L}'-]*(?: [\p{L}][\p{L}'-]*){0,4}$/u.test(part) ||
        (withPerson && part.includes(" ")) ||
        part
          .split(" ")
          .slice(1)
          .some(
            (word) =>
              !/^\p{Lu}/u.test(word) &&
              !/^(?:the|of|to|in|on|der|des|von|und|a|o|ze|z)$/u.test(word),
          ),
    )
  )
    return null;
  const terms = names.map((part) => {
    if (/^(?:s|se)$/iu.test(after?.[1] ?? ""))
      return part.replace(/em$|(?<=y)m$/iu, "");
    if (after?.[1]?.toLowerCase() === "o") return part.replace(/ovi$/iu, "");
    return part;
  });
  if (terms.some((term) => term.length < 3)) return null;
  return {
    names: [...new Set(terms)],
    all,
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
      .trim() +
    " "
  );
}

function titleNames(title: Pick<MetadataCandidate, "title" | "originalTitle">) {
  return [title.title, title.originalTitle].map((name) =>
    normalized(name ?? ""),
  );
}

// Prefer films naming both characters even if the catalog ranks spin-offs first.
export function collectionTitleScore(
  collection: MovieCollection,
  title: MetadataCandidate,
) {
  if (title.kind !== "movie" || title.ref.entityType !== "movie") return 0;
  const titles = titleNames(title);
  return collection.names.filter((name) =>
    titles.some((t) => t.includes(normalized(name))),
  ).length;
}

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
  let named = false;
  for (const name of collection.names) {
    const term = normalized(name);
    if (titles.some((t) => t.includes(term))) named = true;
    else if (
      !["", "em", "ovi", "e", "a"].some((suffix) =>
        synopsis.includes(term.trimEnd() + suffix + " "),
      )
    )
      return false;
  }
  return named;
}
