import { INTEGRATION_DESCRIPTORS } from "@streamer-ai/contracts";
import { openStreamerDatabase } from "@streamer-ai/database";
import { it, expect } from "vitest";
import { createApp } from "../src/app.js";

it("negotiates catalog text independently for concurrent viewers and administrators", async () => {
  const database = openStreamerDatabase({ filename: ":memory:" });
  const app = createApp({ database, environment: "test", logger: false });
  const descriptor = INTEGRATION_DESCRIPTORS["local-files"];
  try {
    await Promise.all(
      (
        [
          ["integrations", "fr, de-AT;q=0.4, cs-CZ;q=0.9", "cs"],
          ["integrations", "DE-de, cs;q=0.7", "de"],
          ["plugins", "cs;q=0, de", "de"],
          ["plugins", "cs-CZ", "cs"],
          ["integrations", "fr, de;q=0, cs;q=2", "en"],
        ] as const
      ).map(async ([route, accept, language]) => {
        const response = await app.inject({
          url: "/api/v1/" + route,
          headers: { "accept-language": accept },
        });
        expect(response.statusCode).toBe(200);
        expect(response.headers["content-language"]).toBe(language);
        expect(response.headers.vary).toContain("Accept-Language");
        const body = response.json();
        expect(route === "plugins" ? body.bundled : body.items).toContainEqual(
          expect.objectContaining({
            id: "local-files",
            name: descriptor.name[language],
            description: descriptor.description[language],
          }),
        );
      }),
    );
  } finally {
    await app.close();
    database.close();
  }
});
