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
