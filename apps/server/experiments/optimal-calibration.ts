// Offline PTQ corpus. Keep this independent of benchmarks and user histories.
import { writeFileSync } from "node:fs";
import { discoveryInstructionPolicy } from "../src/services/discovery-instruction-policy.js";

const prompts = {
  cs: [
    "Doporuč mi film",
    "z roku",
    "ale bez hororu",
    "Zkus jiný název se stejnou atmosférou.",
    "Mohlo by se ti líbit",
    "Odpovídá zvolenému žánru i roku.",
  ],
  en: [
    "Find a movie",
    "from",
    "but no horror",
    "Something else with the same mood, please.",
    "You might like",
    "Fits your genre and year.",
  ],
  de: [
    "Ich suche einen Film",
    "aus dem Jahr",
    "ohne Horror",
    "Etwas anderes mit ähnlicher Stimmung bitte.",
    "Vielleicht gefällt dir",
    "Passt zum Genre und zum Jahr.",
  ],
} as const;
const examples = [
  [
    "Adventure",
    "dobrodružný",
    "adventure",
    "Abenteuer",
    1985,
    "The Goonies",
    "The Jewel of the Nile",
  ],
  [
    "Comedy",
    "komedie",
    "comedy",
    "Komödie",
    1993,
    "Groundhog Day",
    "Mrs. Doubtfire",
  ],
  [
    "Drama",
    "drama",
    "drama",
    "Drama",
    2003,
    "Lost in Translation",
    "Mystic River",
  ],
  [
    "Animation",
    "animovaný",
    "animation",
    "Animation",
    2007,
    "Ratatouille",
    "Surf's Up",
  ],
  [
    "Crime",
    "krimi",
    "crime",
    "Krimi",
    1997,
    "Jackie Brown",
    "L.A. Confidential",
  ],
  [
    "Romance",
    "romantika",
    "romance",
    "Liebesfilm",
    1999,
    "Notting Hill",
    "Runaway Bride",
  ],
  [
    "Western",
    "western",
    "western",
    "Western",
    1969,
    "True Grit",
    "The Wild Bunch",
  ],
  [
    "Thriller",
    "thriller",
    "thriller",
    "Thriller",
    2002,
    "Panic Room",
    "Phone Booth",
  ],
] as const;

const output = process.argv[2];
if (!output) throw Error("Supply an unused text file path");
let corpus = "";
function turn(role: string, content: string) {
  corpus += `<|im_start|>${role}\n${content}<|im_end|>\n`;
}
for (const [genre, cs, en, de, year, first, second] of examples) {
  for (const locale of ["cs", "en", "de"] as const) {
    const [find, from, exclude, revision, reply, reason] = prompts[locale];
    const policy = discoveryInstructionPolicy({
      model: "qwen3.5-4b",
      contextTokens: 4096,
      maxOutputTokens: 512,
      locale,
    });
    const query = `${find} (${{ cs, en, de }[locale]}) ${from} ${year}, ${exclude}.`;
    turn(
      "system",
      "Convert the user's film or series request into discovery filters. Return JSON.",
    );
    turn("user", query);
    turn(
      "assistant",
      JSON.stringify({
        kind: "movie",
        includeGenres: [genre],
        excludeGenres: ["Horror"],
        yearFrom: year,
        yearTo: year,
        similarTo: null,
        person: null,
      }),
    );
    turn("system", policy.instruction + "\n" + policy.displayInstruction);
    turn("user", query);
    turn("assistant", `${reply} ${first}. Previously suggested: ${first}.`);
    turn("user", revision);
    turn(
      "assistant",
      JSON.stringify({
        people: [],
        candidates: [
          { title: second, kind: "movie", year, reason, matchPercent: 90 },
        ],
      }),
    );
  }
}
writeFileSync(output, corpus, { flag: "wx" });
