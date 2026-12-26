/**
 * A small, deterministic route for requests that describe a type of title
 * rather than naming a title. Genre names match catalog metadata names.
 */
export interface ThematicDiscoveryIntent {
  kind: "movie" | "series" | null;
  genres: string[];
  excludeGenres?: string[];
  yearFrom?: number;
  yearTo?: number;
  person?: string;
  completeOnly: boolean;
}

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const GENRES = [
  [
    "Science fiction",
    /\b(?:sci fi|sci fy|scifi|scify|science fiction|sciencefiction|vedecka fantastika|vedeckofantastick\w*|wissenschaftsfiktion)\b/,
  ],
  [
    "Mystery",
    /\b(?:mystery|mysteries|mysterium|mysterios\w*|zahad\w*|detektiv\w*)\b/,
  ],
  ["Comedy", /\b(?:comedy|comedies|komedi\w*|komod\w*)\b/],
  ["Crime", /\b(?:crime|criminal|krimi\w*|kriminal\w*|zlocin\w*)\b/],
  ["Thriller", /\b(?:thriller\w*|napinav\w*)\b/],
  ["Drama", /\b(?:drama\w*|dram\w*)\b/],
  ["Fantasy", /\b(?:fantasy|fantasie|fantazia|fantastick\w*)\b/],
  ["Horror", /\b(?:horror\w*|horor\w*)\b/],
  ["Romance", /\b(?:romance|romantic\w*|romantik\w*|romantick\w*)\b/],
  [
    "Animation",
    /\b(?:animation|animated|animace|animovan\w*|zeichentrick\w*)\b/,
  ],
  ["Adventure", /\b(?:adventure|dobrodruz\w*|abenteuer\w*)\b/],
  ["Action", /\b(?:action|akcni|aktionsfilm\w*)\b/],
  ["Documentary", /\b(?:documentar\w*|dokument\w*)\b/],
] as const;

const MOVIE_WORDS =
  /\b(?:movie|movies|film|films|filmy|filmu|filme|spielfilm\w*)\b/;
const SERIES_WORDS =
  /\b(?:series|serial\w*|serie|serien|miniseries|mini series|tv show|tv shows|tv serie\w*)\b/;
const COMPLETE_WORDS =
  /\b(?:complete|completed|finished|concluded|ended|all seasons|all episodes|dokoncen\w*|dokoncov\w*|uzavren\w*|kompletni|komplet\w*|abgeschlossen\w*|beendet\w*|vollstandig\w*|alle staffeln)\b/;

// Explicitly named titles belong in catalog title search, even if their names
// contain a genre word. Quotes and "called" are strong signals across languages.
const TITLE_SIGNALS =
  /\b(?:called|titled|named|entitled|s nazvem|jmenem|ktery se jmenuje|namens|heisst|mit dem titel)\b/;

export function namesTitle(message: string) {
  return /["“”„«»`]/u.test(message) || TITLE_SIGNALS.test(normalize(message));
}

// Require the whole reply to describe a constraint. A genre word inside
// "Horror Express" or "The Comedy of Errors" isn't a correction.
export function shortSearchModifier(message: string) {
  if (message.length > 100 || namesTitle(message)) return null;
  // "Ne, anime" corrects the previous answer. "Ne anime" excludes it.
  const reply = normalize(
    message.replace(/^\s*(?:ne|no|nein)\s*[,!.…-]+\s*/i, ""),
  )
    .replace(
      /^(?:ne|nein|no) (?=spis |spise |radeji |radsi |rather |eher |lieber )/,
      "",
    )
    .replace(
      /^(?:(?:spis|spise|radeji|radsi|myslim|rather|actually|eher|lieber|jen|only|nur|zanr|genre) )+/,
      "",
    )
    .replace(/ (?:prosim|please|bitte)$/, "");
  const text = reply.replace(
    /^(?:ne|nikoli|nechci|zadn[ayeiou]*|bez|not|no|without|kein(?:e|en|er|es)?|nicht|ohne) (?:(?:a|an|ein|eine) )?/,
    "",
  );
  const negative = reply !== text;
  const genre = text.replace(MOVIE_WORDS, "").replace(SERIES_WORDS, "").trim();
  const kind = requestedKind(text);
  const anime = genre === "anime";
  const category = anime
    ? "Animation"
    : GENRES.find(([, pattern]) => pattern.exec(genre)?.[0] === genre)?.[0];
  if (!category && (genre || kind === "any")) return null;
  // Only invert a bare format. "Not a horror movie" still asks for a movie.
  return {
    label: genre || text,
    anime,
    genre: category ?? null,
    negative,
    kind: negative && !genre ? (kind === "movie" ? "series" : "movie") : kind,
  } as const;
}

export function requestedKind(message: string) {
  const text = normalize(message);
  const movie = MOVIE_WORDS.test(text) || /\b\w+film(?:e|en)?\b/.test(text);
  const series = SERIES_WORDS.test(text) || /\b\w+serie(?:n)?\b/.test(text);
  return movie === series ? "any" : movie ? "movie" : "series";
}

export function requestsCompletedSeries(message: string) {
  return COMPLETE_WORDS.test(normalize(message));
}

/** Returns null when the text does not clearly request genre discovery. */
export function parseThematicDiscoveryIntent(
  message: string,
): ThematicDiscoveryIntent | null {
  if (!message.trim()) return null;
  if (namesTitle(message)) return null;
  // Genre discovery cannot enforce a person or a comparison title. Preserve
  // those requests for the agent and its title-level catalog validation.
  if (
    /\b(?:with|starring|featuring|mit|s|se)\s+[A-Z][\p{L}'-]+\s+[A-Z][\p{L}'-]+/u.test(
      message,
    ) ||
    /\b(?:like|similar to|jako|podobn\p{L}*|wie)\s+\S+/iu.test(message)
  )
    return null;

  const text = normalize(message);

  // Coordinated exclusions ("no horror or romance") are not positive genre
  // filters. Leave their full interpretation to the proposal harness.
  const exclusion =
    /\b(?:no|not|without|except|excluding|avoid|bez|zadn\w*|ne|nechci|nikoli|krome|ohne|kein\w*|nicht)\b/.exec(
      text,
    );
  if (
    exclusion &&
    GENRES.some(([, pattern]) => pattern.test(text.slice(exclusion.index)))
  )
    return null;

  const genres = GENRES.filter(([, pattern]) => pattern.test(text))
    .map(([genre]) => genre)
    .slice(0, 3);
  if (genres.length === 0) return null;

  const movie = MOVIE_WORDS.test(text);
  const series = SERIES_WORDS.test(text);
  const kind = movie === series ? null : movie ? "movie" : "series";
  // TMDB does not offer these as TV genres. Let title-level discovery handle
  // the request instead of presenting an empty genre feed as a real result.
  if (
    kind === "series" &&
    genres.some((genre) => ["Horror", "Romance", "Thriller"].includes(genre))
  )
    return null;

  // "Mystery on the Orient Express" and similar phrases are usually names,
  // whereas "a mystery for tonight" describes a category of recommendation.
  const directTitleShape =
    /^(?:find|search|look for|najdi|suche)?\s*(?:the|ten|die|das)?\s*(?:mystery|zahad\w*|sci fi|scifi|scify)\s+(?:of|on|in|at|na|v|im|am)\b/.test(
      text,
    );
  if (directTitleShape && kind === null) return null;

  const titleCaseName =
    /^(?:(?:[Ff]ind|[Ss]earch(?: for)?|[Ll]ook for)\s+)?(?:[Tt]he\s+)?(?:Mystery|Crime|Fantasy|Comedy|Horror|Drama|Thriller|Sci[- ]?Fi)\s+[A-Z][a-z]/.test(
      message.trim(),
    );
  if (
    titleCaseName &&
    kind === null &&
    !/\b(?:for tonight|tonight|something|anything)\b/.test(text)
  ) {
    return null;
  }

  return {
    kind,
    genres,
    completeOnly: kind === "series" && COMPLETE_WORDS.test(text),
  };
}
