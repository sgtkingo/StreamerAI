# StreamerAI SDK

Validate declarative service packages and signed catalogs with Node 24.7+
and the TypeScript declarations in [src/index.d.mts](src/index.d.mts).
The SDK has no runtime dependencies. The [CLI](../cli/README.md) creates a
working subtitle pack or a service backed by an HTTPS endpoint.

```js
import { parsePackage } from "@streamer-ai/sdk";

const service = parsePackage({
  manifest: {
    schemaVersion: 1,
    sdkVersion: 1,
    id: "river-captions",
    version: "1.0.0",
    name: "River captions",
    author: "River Studio",
    description: "English captions for our short film.",
    category: "subtitle",
    permissions: { origins: [] },
  },
  adapter: {
    type: "subtitle-pack",
    tracks: [
      {
        title: "River",
        year: 2026,
        season: null,
        episode: null,
        language: "en",
        releaseName: "River.2026",
        format: "srt",
        content:
          "1\n00:00:00,000 --> 00:00:02,000\nWater laps against the dock.\n",
      },
    ],
  },
});
```

## Packages

Pass decoded JSON to `parseManifest` or `parsePackage`. These functions return
the input on success and throw on unknown fields, unsupported versions and
invalid values. Packages contain only data. Keep credentials and scripts
out of all fields. Publisher status belongs to the reviewed catalog entry.

- Use a permanent lowercase ID starting with a letter, followed by letters,
  digits or hyphens, up to 80 characters. Bump the numeric `X.Y.Z` release
  version for each changed artifact. Each component has at most nine digits.
- Keep the name and author within 120 characters each and the description
  within 500. Use trimmed plain text without control characters.
- For `subtitle-pack`, use the `subtitle` category, no origins, and 1 to 500 SRT
  or WebVTT tracks. Use a matching title and release name. Movies have null
  season and episode. Episodes use season 0 or higher and episode 1 or higher.
  Unknown years are null. Known years range from 1870 to 2200.
- For `http-json`, use `subtitle` or `metadata`. Set
  `adapter` to `{"type":"http-json","endpoint":"https://service.example/v1"}`
  and declare `permissions.origins` as `["https://service.example"]`.
  Only one origin is supported. URLs require HTTPS on the default port,
  DNS hostnames and no credentials, query strings or fragments.
- Cap raw UTF-8 bytes at `MAX_PACKAGE_BYTES` (1 MiB) before parsing.
  `parsePackage` also checks the compact JSON size. Streamer validates
  actual service responses and parses subtitle cues separately.

## Media packages

The `media` category selects one of two protocols implemented by the host.
Use `type: "media-service"` and all four adapter fields below. The package
cannot provide code, a custom endpoint or credentials. Each manifest must
declare the matching ID, name and single origin.

| ID         | Name     | Origin                   | `protocol`    | `searchLimit` | `downloads` | `siblingSubtitles` |
| ---------- | -------- | ------------------------ | ------------- | ------------: | ----------- | ------------------ |
| `webshare` | Webshare | `https://webshare.cz`    | `webshare-v1` |           100 | true        | true               |
| `hellspy`  | Hellspy  | `https://api.hellspy.to` | `hellspy-v1`  |            64 | false       | false              |

The table gives the search limits shipped in version 1.0.0. The SDK accepts
integer limits from 1 to 100. The host can enforce a lower provider limit.
The capability flags are fixed by the protocol.

Catalog consumers must require a community entry in the main signed catalog
before installing either service. `parseManifest` and `parseCatalog` keep
the v1 wire format readable independently of host support. Call
`parsePackage` to validate the actual adapter before activation.

## Catalog consumers

Use `verifyCatalog(envelope, trustedKey, now)` to check the Ed25519 signature
over the exact decoded payload bytes and verify the UTC expiration. The
optional clock is milliseconds since epoch. The envelope contains canonical
base64 `payload` (UTF-8 JSON, up to 1 MiB decoded) and `signature`. Configure
the public key independently as base64 of SPKI DER. `validatePublicKey`
checks its encoding. Treat `parseCatalog` and `parseCatalogEntry` as
structural checks only.

Consumers persist the highest accepted revision per repository, enforce
`isRevoked(catalog, id, version)`, and check each downloaded artifact's
byte count, SHA-256 and exact manifest against its signed entry. Resolve and
pin public addresses at the network boundary, including on redirects.
`assertPublicUrl` checks syntax only. A trusted catalog key identifies a
repository. Only the application's first-party registry can grant official
status in the UI.
