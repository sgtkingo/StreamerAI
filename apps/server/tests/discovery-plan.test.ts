import { describe, expect, it } from "vitest";
import { DiscoveryPlanSchema } from "@streamer-ai/contracts";
import { planDiscovery } from "../src/services/discovery-plan.js";
import { movieCollection } from "../src/services/movie-collection.js";

describe("named movie collections", () => {
  it.each([
    ["Filmy s Vetřelcem", "Vetřelec"],
    ["Filmy s Rambem", "Rambo"],
    ["Filmy o Rambovi", "Rambo"],
  ])("tries alternate Czech base forms for %s", (message, name) => {
    const query = movieCollection(message)!;
    expect([...query.names, ...query.variants]).toContain(name);
  });
  it.each([
    "Všechny filmy s Asterixem a Obelixem do hloubky",
    "Hledej do hloubky všechny filmy s Asterixem a Obelixem",
  ])("keeps explicit depth separate for %s", (message) => {
    expect(planDiscovery(message)).toEqual({
      question: null,
      searchDepth: "deep",
    });
    expect(movieCollection(message)?.names).toEqual(["Asterix", "Obelix"]);
  });
  it.each([
    ["Najdi mi všechny filmy s Asterixem a obelixem", ["Asterix", "obelix"]],
    ["vsechny filmy s asterixem a obelixem", ["asterix", "obelix"]],
    ["Filmy s Batmanem", ["Batman"]],
    ["Find Batman movies", ["Batman"]],
    ["Najdi mi Batman filmy", ["Batman"]],
    ["Find me Star Wars movies", ["Star Wars"]],
    ["všechny filmy s batmanem", ["batman"]],
    ["All Batman movies please", ["Batman"]],
    ["all harry potter movies", ["harry potter"]],
    ["Finde alle Filme mit Batman", ["Batman"]],
    ["Zeig mir alle Filme mit Batman", ["Batman"]],
    ["Alle Harry-Potter-Filme", ["Harry Potter"]],
    ["All Fast and Furious movies", ["Fast and Furious"]],
    ["Filmy s Godzillou", ["Godzilla"]],
    ["Filmy s Harrym Potterem", ["Harry Potter"]],
    ["Všechny filmy o Shrekovi", ["Shrek"]],
    ["Ukaž mi všechny filmy ze série Harry Potter", ["Harry Potter"]],
    ["Show me all Star Wars movies", ["Star Wars"]],
    ["All movies with Astérix and Obélix", ["Astérix", "Obélix"]],
    ["Zeige mir alle Filme mit Tom und Jerry", ["Tom", "Jerry"]],
  ] as const)("extracts catalog names from %s", (message, names) => {
    expect(movieCollection(message)?.names).toEqual(names);
    expect(planDiscovery(message).question).toBe("depth");
  });

  it.each([
    "Find two films",
    "Could you recommend some movies",
    "Find me some action movies",
    "movies about time travel",
    "War movies",
    "Show me French movies",
    "Scary movies",
    "Movies about Vietnam",
    "Andere Filme",
    "More movies",
    "Filmy o válce",
    "Filme über Vietnam",
    "Všechny filmy s Asterixem a Obelixem bez animovaných",
    "Filmy s Batmanem z roku 1989",
    "Filmy podobné Asterixovi",
    "Najdi film s názvem Asterix a Obelix",
    "Asterix a Obelix: Mise Kleopatra",
    "Asterix S01E01",
    "Seriály s Asterixem a Obelixem",
  ])("preserves other discovery routes for %s", (message) => {
    expect(movieCollection(message)).toBeNull();
  });
});

describe("discovery questions", () => {
  it.each([
    ["Doporuč mi film na večer", "depth", "top"],
    ["Rád bych se dnes večer trochu bál", "format", "any"],
    ["Pamatuji si jen scénu s červeným balónkem a klaunem", "depth", "deep"],
    ["Najdi mi film", "depth", "top"],
    ["Find me a movie", "depth", "top"],
    ["Suche eine Serie", "depth", "top"],
    ["Najdi mi komedii", "format", "any"],
    ["Hledám sci-fi", "format", "any"],
    ["Chci film jako Matrix", "depth", "balanced"],
    ["Doporuč mi něco jako „Duna“", "depth", "balanced"],
    ["Hledám film s Tomem Hanksem", "depth", "balanced"],
    ["an autumn movie with Sandra Bullock", "depth", "balanced"],
    ["Hledám film o robotech", "depth", "deep"],
    ["Hledám film o cestování časem", "depth", "deep"],
    ["Hledám film o dívce, jejíž rodiče se promění v prasata", "depth", "deep"],
    ["A movie where time moves backwards", "depth", "deep"],
    ["A warm 90s comedy", "format", "any"],
    ["něco sci-fi", "format", "any"],
    ["anime", "format", "any"],
    ["Empfiehl mir eine Serie", "depth", "top"],
    ["A complete sci-fi series", "depth", "balanced"],
    ["Something like LOTR", "depth", "balanced"],
    ["Doporuč mi film s Tomem Hanksem", "depth", "balanced"],
  ])("asks one relevant question for %s", (message, question, recommended) => {
    expect(DiscoveryPlanSchema.parse(planDiscovery(message))).toEqual({
      question,
      recommended,
      ...(question === "format" && { recommendedDepth: "balanced" }),
    });
  });
  it.each([
    "LOTR",
    "Lotr",
    "Top Gun",
    "Kde se dá pustit film Pelíšky?",
    "Najdi mi Matrix",
    "Hledám film Duna",
    "Něco na té Mary je",
    "Something About Mary",
    "Deep Impact",
    "Deep",
    "Fast",
    "Rychle a zběsile",
    "Najdi Rychle a zběsile",
    "Horror Express",
    "The Lord of the Rings",
    "Some Like It Hot",
    "Dark S01E02",
    "Dune (2021)",
    "film s názvem Anime",
    "něco, co jsem neviděl",
    "a movie I haven't seen",
    "“Anime”",
    "„Deep Search“",
  ])("skips a redundant question for %s", (message) => {
    expect(planDiscovery(message)).toEqual({ question: null });
  });
  it.each([
    ["Chci jen top favority, komedie", "top"],
    ["Hledej do hloubky film o robotech", "deep"],
    ["Co nejhlouběji", "deep"],
    ["Hledej co nejhlouběji filmy o ponorkách", "deep"],
    ["Zkus to ještě hlouběji", "deep"],
    ["Ne, hlouběji", "deep"],
    ["Nechci to do hloubky", "top"],
    ["Doporuč film, ale nemusíš hledat do hloubky", "top"],
    ["Doporuč mi komedii, vyváženě", "balanced"],
    ["Hledej do hloubky něco jako „Duna“", "deep"],
    ["Hledej něco podobného jako „Deep Search“, rychle", "top"],
    ["Rychle", "top"],
    ["Něco na večer, ale rychle", "top"],
    ["Nechci hledat do hloubky, jen top favority", "top"],
    ["Rychle mi něco doporuč, prosím", "top"],
    ["Najdi mi rychle nějakou komedii", "top"],
    ["Hledej vyváženě sci-fi", "balanced"],
    ["Balanced search for comedy movies", "balanced"],
    ["So gründlich wie möglich", "deep"],
    ["Just the best comedies", "top"],
    ["Nejlepší tipy na filmy", "top"],
    ["Bitte gründlich suchen", "deep"],
  ])("respects an explicit preference in %s", (message, searchDepth) => {
    expect(planDiscovery(message)).toEqual({ question: null, searchDepth });
  });
});
