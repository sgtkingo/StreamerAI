import { describe, expect, it } from "vitest";
import { DiscoveryPlanSchema } from "@streamer-ai/contracts";
import { planDiscovery } from "../src/services/discovery-plan.js";

describe("discovery questions", () => {
  it.each([
    ["Doporuč mi film na večer", "depth", "top"],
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
