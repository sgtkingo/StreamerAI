import { describe, expect, it } from "vitest";
import {
  discoveryWording,
  resolveFollowUp,
} from "../src/services/discovery-follow-up.js";

const request = {
  profileId: "default",
  sessionId: "session",
  message: "TDKR",
  idempotencyKey: "request",
};
const createdAt = "2026-12-26T10:00:00Z";
function history(second: string) {
  return {
    sessionId: request.sessionId,
    messages: [
      { role: "user" as const, content: { message: "Batman" }, createdAt },
      {
        role: "assistant" as const,
        content: {
          reply: "Is this what you had in mind?",
          titles: ["Temný rytíř povstal", second],
          titleIds: ["a", "b"],
          titleDetails: [
            {
              originalTitle: "The Dark Knight Rises",
              kind: "movie",
              year: 2012,
            },
          ],
        },
        createdAt,
      },
      {
        role: "user" as const,
        content: { message: request.message },
        createdAt,
      },
    ],
  };
}

describe("discovery wording", () => {
  it("binds unique initials to the visible original title, respecting the visible subset", () => {
    const chat = history("The Dark Knight Returns");
    expect(resolveFollowUp(request, chat)).toBeNull();
    expect(
      resolveFollowUp({ ...request, visibleTitleIds: ["a"] }, chat),
    ).toMatchObject({
      catalogId: "a",
      selection: { originalTitle: "The Dark Knight Rises", year: 2012 },
    });
    expect(
      resolveFollowUp({ ...request, visibleTitleIds: ["unknown"] }, chat),
    ).toBeNull();
    expect(resolveFollowUp(request, history("TDKR"))).toBeNull();
  });
  it.each([
    ["GOT S01E02", "Game of Thrones S01E02"],
    ["LOTR (2001)", "The Lord of the Rings (2001)"],
    ["lotr (2001)", "The Lord of the Rings (2001)"],
    ["Hledám film, kde lotr unese vlak", "Hledám film, kde lotr unese vlak"],
    ["něco jako LOTR", "něco jako The Lord of the Rings"],
    ["seriál TLOU", "seriál The Last of Us"],
    ["like HOTD", "like House of the Dragon"],
    ["film s názvem LOTR", "film s názvem LOTR"],
    ["I GOT YOU", "I GOT YOU"],
    ["I got mail", "I got mail"],
    ["PLOTR", "PLOTR"],
    ["ŽLOTR", "ŽLOTR"],
    ["IT", "IT"],
    ["„LOTR“", "„LOTR“"],
  ])("interprets %s without rewriting the session", (message, expected) => {
    expect(discoveryWording({ ...request, message }).query).toBe(expected);
  });
  it.each([
    ["ne horor", "any", [], ["Horror"]],
    ["ne hororový film", "movie", [], ["Horror"]],
    ["ne animace", "any", [], ["Animation"]],
    ["ne seriál", "movie", [], []],
    ["ne film", "series", [], []],
    ["nechci komedii", "any", [], ["Comedy"]],
    ["not a series", "movie", [], []],
    ["kein Horror", "any", [], ["Horror"]],
    ["ne, spíš horor", "any", ["Horror"], []],
    ["ne, anime", "any", ["Animation"], []],
  ])(
    "interprets the correction %s with its polarity",
    (message, kind, includeGenres, excludeGenres) => {
      const chat = history("other");
      chat.messages.pop();
      const result = discoveryWording({ ...request, message }, chat);
      expect(result.filters).toMatchObject({
        kind,
        includeGenres,
        excludeGenres,
      });
      expect(result.refinement).toContain("Batman");
    },
  );

  it("keeps an exclusion across format corrections and lets the viewer change their mind", () => {
    const chat = history("other");
    chat.messages.pop();
    chat.messages.push(
      { role: "user", content: { message: "ne horor" }, createdAt },
      chat.messages[1]!,
    );
    expect(
      discoveryWording({ ...request, message: "film" }, chat).filters,
    ).toMatchObject({
      kind: "movie",
      includeGenres: [],
      excludeGenres: ["Horror"],
    });
    expect(
      discoveryWording({ ...request, message: "spíš horor" }, chat).filters,
    ).toMatchObject({ includeGenres: ["Horror"], excludeGenres: [] });
  });

  it("does not recover a stale topic or accept invalid visible IDs after a failed turn", () => {
    const chat = history("other");
    chat.messages.pop();
    chat.messages.push({
      role: "user",
      content: { message: "seriál" },
      createdAt,
    });
    const retry = { ...request, message: "komedie" };
    expect(
      discoveryWording({ ...retry, visibleTitleIds: ["forged"] }, chat)
        .refinement,
    ).toBeNull();
    chat.messages.push({
      role: "user",
      content: { message: "An unrelated new search" },
      createdAt,
    });
    expect(discoveryWording(retry, chat).refinement).toBeNull();
  });

  it("distinguishes a new genre search, a standalone style and a literal title", () => {
    expect(
      discoveryWording({ ...request, message: "comedy" }).refinement,
    ).toBeNull();
    expect(
      discoveryWording({ ...request, message: "anime" }).refinement,
    ).toContain("Japanese animation");
    for (const message of [
      '"Anime"',
      "film s názvem Anime",
      "Anime Supremacy!",
      "Anime (2019)",
    ]) {
      expect(
        discoveryWording({ ...request, message }, history("other")).refinement,
      ).toBeNull();
    }
  });
});
