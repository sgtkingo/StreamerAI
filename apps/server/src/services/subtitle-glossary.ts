import type { CatalogTitle, MediaLanguage } from "@streamer-ai/contracts";
import type { PlaybackTicketRecord } from "./playback-ticket-store.js";

type Metadata = Pick<
  CatalogTitle,
  | "kind"
  | "title"
  | "originalTitle"
  | "year"
  | "synopsis"
  | "metadataProvider"
  | "metadataProvenance"
>;

export function subtitleWork(
  title: Metadata | null,
  ticket: PlaybackTicketRecord,
) {
  // Library placeholders and direct file matches can contain private filenames.
  if (
    !title ||
    title.metadataProvider === "local-files" ||
    title.metadataProvenance?.validationState !== "verified"
  )
    return;
  const clean = (text: string, limit: number) =>
    text
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, limit);
  const name = clean(title.title, 160);
  if (!name) return;
  return {
    title: name,
    originalTitle:
      title.originalTitle && title.originalTitle !== title.title
        ? clean(title.originalTitle, 160)
        : undefined,
    year: title.year ?? undefined,
    kind: title.kind,
    synopsis: clean(title.synopsis, 480) || undefined,
    season: ticket.seasonNumber ?? undefined,
    episode: ticket.episodeNumber ?? undefined,
  };
}

export type SubtitleWork = NonNullable<ReturnType<typeof subtitleWork>>;
export type Term = { source: string; target: string };
export type SubtitleContextSource = {
  work(ticket: PlaybackTicketRecord): SubtitleWork | undefined;
  custom?(
    ticket: PlaybackTicketRecord,
    from: MediaLanguage,
    to: MediaLanguage,
  ): Term[];
  offline?(
    ticket: PlaybackTicketRecord,
    from: MediaLanguage,
    to: MediaLanguage,
  ): Term[];
  lookup(
    work: SubtitleWork,
    from: MediaLanguage,
    to: MediaLanguage,
    signal: AbortSignal,
  ): Promise<Term[]>;
};

// Short subtitle forms take precedence over long encyclopedic article titles.
// Scoped to the work and language pair, never applied as text replacements.
const czechNames: [RegExp, Record<string, string>][] = [
  [
    /^(?:Harry Potter\b|Fantastic Beasts\b|Fantastická zvířata)/i,
    {
      Hogwarts: "Bradavice",
      "Hogwarts is": "Bradavice jsou",
      "Hogwarts was": "Bradavice byly",
      "Hogwarts Express": "Bradavický expres",
      Quidditch: "famfrpál",
      Dumbledore: "Brumbál",
      "Albus Dumbledore": "Albus Brumbál",
      "Diagon Alley": "Příčná ulice",
      Gryffindor: "Nebelvír",
      Slytherin: "Zmijozel",
      Hufflepuff: "Mrzimor",
      Ravenclaw: "Havraspár",
      Muggle: "mudla",
      Muggles: "mudlové",
      "Golden Snitch": "zlatonka",
      "Sorting Hat": "Moudrý klobouk",
      "Death Eaters": "Smrtijedi",
      "Dark Lord": "Pán zla",
      "Ministry of Magic": "ministerstvo kouzel",
    },
  ],
  [
    /^(?:(?:The )?(?:Lord of the Rings|Hobbit)\b|Pán prstenů|Hobit\b)/i,
    {
      "Middle-earth": "Středozem",
      Rivendell: "Roklinka",
      "the Shire": "Kraj",
      Baggins: "Pytlík",
      "Frodo Baggins": "Frodo Pytlík",
      "Bilbo Baggins": "Bilbo Pytlík",
      "Mount Doom": "Hora osudu",
      "One Ring": "Jeden prsten",
      Treebeard: "Stromovous",
    },
  ],
  [
    /^(?:Star Wars\b|Hvězdné války)/i,
    {
      "Death Star": "Hvězda smrti",
      "the Force": "Síla",
      lightsaber: "světelný meč",
      "Jedi Order": "Řád Jedi",
    },
  ],
  [
    /^(?:The Chronicles of Narnia|Letopisy Narnie)/i,
    {
      Narnia: "Narnie",
      "White Witch": "Bílá čarodějnice",
    },
  ],
];

export function subtitleNames(
  work: SubtitleWork,
  from: MediaLanguage,
  to: MediaLanguage,
) {
  if (from !== "en" || to !== "cs") return [];
  const match = czechNames.find(([pattern]) =>
    pattern.test(work.originalTitle || work.title),
  );
  return Object.entries(match?.[1] ?? {}).map(([source, target]) => ({
    source,
    target,
  }));
}

const name = /^[\p{L}][\p{L}\p{M}・’'-]*(?: [\p{L}][\p{L}\p{M}・’'-]*){0,6}$/u;
function valid(text: unknown): text is string {
  return (
    typeof text === "string" &&
    text.length >= 2 &&
    text.length <= 56 &&
    name.test(text)
  );
}

function validTerm({ source, target }: Term) {
  return (
    valid(source) &&
    valid(target) &&
    source !== target &&
    target.length <= 2 * source.length + 8
  );
}

function contains(line: string, term: string, fold = false) {
  if (!fold && !line.includes(term)) return false;
  // The whitelist excludes regex syntax. Japanese does not require word separators.
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(term)
    ? line.includes(term)
    : new RegExp(
        "(?<![\\p{L}\\p{M}\\p{N}])" + term + "(?![\\p{L}\\p{M}\\p{N}])",
        fold ? "iu" : "u",
      ).test(line);
}

export class SubtitleGlossary {
  private readonly terms = new Map<string, Term>();
  private readonly seen = new Map<string, number>();
  private readonly preferred = new Set<string>();
  private readonly overrides: Set<string>;

  constructor(
    pairs: Term[],
    preferred: Term[] = [],
    local: Term[] = [],
    custom: Term[] = [],
  ) {
    const overrides = new Set(custom.map((pair) => pair.source.toLowerCase()));
    this.overrides = overrides;
    // Pack entries are full names only. Shared surnames can have different
    // Czech forms, for example Lily Potter and Harry Potter.
    const exact = new Map<string, Term>();
    for (const pair of local) {
      if (validTerm(pair)) exact.set(pair.source.toLowerCase(), pair);
    }
    const aliases: Term[] = [];
    const ambiguous = new Set<string>();
    for (const pair of pairs) {
      if (
        !validTerm(pair) ||
        exact.has(pair.source.toLowerCase()) ||
        overrides.has(pair.source.toLowerCase())
      )
        continue;
      const { source, target } = pair;
      if (this.terms.has(source) && this.terms.get(source)?.target !== target)
        ambiguous.add(source);
      this.terms.set(source, { source, target });
      // Infer surnames from aligned personal names, not from arbitrary phrases.
      const [first, last, ...extra] = source.split(" ");
      const [given, family, ...rest] = target.split(" ");
      if (
        !extra.length &&
        !rest.length &&
        first === given &&
        last &&
        family &&
        last !== family &&
        /^\p{Lu}\p{Ll}{4,}$/u.test(last) &&
        /^\p{Lu}\p{Ll}+$/u.test(family)
      )
        aliases.push({ source: last, target: family });
    }
    for (const pair of aliases) {
      const current = this.terms.get(pair.source);
      if (current && current.target !== pair.target) ambiguous.add(pair.source);
      else this.terms.set(pair.source, pair);
    }
    for (const key of ambiguous) this.terms.delete(key);
    for (const pair of exact.values()) this.terms.set(pair.source, pair);
    for (const pair of preferred) {
      const key = pair.source.toLowerCase();
      if (!overrides.has(key)) this.preferred.add(key);
    }
    for (const source of this.terms.keys()) {
      if (
        this.preferred.has(source.toLowerCase()) ||
        overrides.has(source.toLowerCase())
      )
        this.terms.delete(source);
    }
    for (const pair of preferred) {
      if (!overrides.has(pair.source.toLowerCase()))
        this.terms.set(pair.source, pair);
    }
    // Admin entries have already passed SubtitleDictionarySchema. Keep exact
    // case and never infer surnames or send scope IDs to the translator.
    for (const { source, target } of custom)
      this.terms.set(source, { source, target });
  }

  // Require the same pair in separate aligned cues. An overlapping window
  // or a retry at the same timestamp is not independent confirmation.
  learn(
    suggestions: unknown[],
    lines: { source: string; target: string; start: number }[],
  ) {
    for (const pair of suggestions) {
      if (!pair || typeof pair !== "object") continue;
      const { source, target } = pair as Partial<Term>;
      if (
        !valid(source) ||
        !valid(target) ||
        source === target ||
        this.terms.has(source) ||
        this.overrides.has(source.toLowerCase()) ||
        this.preferred.has(source.toLowerCase()) ||
        !/^[\p{Lu}\p{Lo}]/u.test(source) ||
        !/^[\p{Lu}\p{Lo}]/u.test(target) ||
        source.length < 3
      )
        continue;
      for (const line of lines) {
        if (!contains(line.source, source) || !contains(line.target, target))
          continue;
        const key = source + "\n" + target;
        const old = this.seen.get(key);
        if (old === undefined) {
          if (this.seen.size < 128) this.seen.set(key, line.start);
        } else if (old !== line.start && this.terms.size < 640)
          this.terms.set(source, { source, target });
      }
    }
  }

  relevant(text: string) {
    const custom = (pair: Term) =>
      this.overrides.has(pair.source.toLowerCase());
    const matches = [...this.terms.values()]
      .filter((pair) =>
        contains(
          text,
          pair.source,
          this.preferred.has(pair.source.toLowerCase()),
        ),
      )
      .sort(
        (a, b) =>
          Number(custom(b)) - Number(custom(a)) ||
          b.source.length - a.source.length,
      );
    const hints: Term[] = [];
    for (const pair of matches) {
      // Keep the most specific phrase unless an admin explicitly chose
      // a shorter term inside it, such as “Hogwarts” in “Hogwarts is”.
      if (
        hints.some(
          (earlier) =>
            contains(earlier.source, pair.source, true) ||
            (custom(earlier) &&
              !custom(pair) &&
              contains(pair.source, earlier.source, true)),
        )
      )
        continue;
      hints.push(pair);
      if (hints.length === 4) break;
    }
    return hints;
  }
}
