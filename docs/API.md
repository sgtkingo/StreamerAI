# HTTP API

## Service packages

Use the existing installation owner session. On a paired server, viewers
cannot inspect or manage the plugin repositories. Trusted-local production
servers restrict management to loopback. AI providers are managed separately.

- `GET /api/v1/plugins` returns the local snapshot with `repositories`,
  `available`, `installed`, and `bundled`. It never accepts a package location
  from a link. The existing `GET /api/v1/integrations` includes active
  external services marked `managed: true` and omits removed bundles.
- `POST /api/v1/plugins/actions` requires JSON with an `action` and the
  fields below. A successful response contains the updated snapshot.

| Action | Additional fields |
| --- | --- |
| `refresh` | Optional `repo` slug |
| `add-repository` | `repo`, `url`, `publicKey` |
| `remove-repository` | `repo` |
| `install` (including updates) | `repo`, `id`, `version`, `sha256` |
| `enable`, `disable`, `uninstall` | `id`, installed `version`, `sha256` |
| `rollback` | `id`, installed `version`, `sha256`, reviewed `rollbackVersion` |
| `install-bundled`, `uninstall-bundled` | `id`, server `version` |

Webshare and Hellspy use the ordinary package actions on servers configured
with the official signing key. An offer with `legacyConnected: true` can
adopt previously connected profiles. Installed media packages expose
`connected` across profiles. An integration that is disabled but still
connected for this profile has `managed: true` and `disabled: true`.
The profile can disconnect with `DELETE /api/v1/integrations/{id}`.
Owner-confirmed uninstall disconnects the service for all profiles and deletes
its stored account credentials. Disabling a package keeps those credentials.

Conflicts or revocations return 409. Invalid input returns 400, and catalog
or package retrieval and verification failures return 502. An owner should
refresh before retrying a stale selection. See [marketplace setup](MARKETPLACE_PLAN.md).

## Network storage

The owner installs `ftp`, `ftps`, `sftp` or `nas` with `install-bundled`
before configuring the connection. For each installed service, use the
following actions under `/api/v1/integrations/{id}`.

| Method and suffix | Input |
| --- | --- |
| `POST /connect` | JSON with `host`, integer `port`, `username`, `password`, absolute folder `path` and optional `profileId`. FTP requires `allowInsecure: true`, SFTP requires the public `hostKey`, NAS requires `share` and accepts `domain`. |
| `POST /recheck` | JSON with optional `profileId`. Refresh the index using saved credentials. |
| `DELETE` | Optional `profileId` query parameter. Disconnect and cancel playback. |

Each operation returns `configured`, `fileCount` and `checkedAt` (null on
disconnect). Omitting the profile selects `default`. The profile identifies
the owning account. The server never returns the saved connection details.
Invalid input returns 400, an uninstalled service 404, concurrent changes
409, a failed remote check 502 and a missing rclone executable 503.
See [connection examples](INTEGRATIONS.md#network-storage).

## Request conventions

The current API prefix is `/api/v1`. During local development Vite proxies this
prefix to the Fastify server. JSON requests with a body must send
`Content-Type: application/json`; requests without a body should not send an
empty JSON content type.

When Google accounts are enabled, application routes require the local account
session and enforce profile ownership. Protected profiles return 423 until the
browser unlocks their PIN. Account, pairing and PIN endpoints are documented in
[ACCOUNTS.md](ACCOUNTS.md); the hosted identity API lives in `apps/cloud`.

## Health and setup

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health/live` | Process liveness. |
| `GET` | `/health/ready` | Secret and integration-state store readiness. |
| `GET` | `/setup/status` | Required onboarding steps and storage durability. |
| `POST` | `/setup/complete` | Save the default profile and preferences. |
| `GET` | `/integrations` | Sanitized public integration catalog/status. |
| `GET` | `/inference/agent` | Configured local runtime and model name. |
| `POST` | `/inference/agent/connect` | Verify and activate a local Ollama API address and model. |
| `POST` | `/inference/discover` | Probe the local runtime for the supported installed agent model. |
| `POST` | `/inference/detect` | Bounded local Ollama detection. |

`POST /inference/agent/connect` accepts a local or private HTTP(S) API address
and model name. It runs the full Ollama compatibility check before saving the
selection. The selected address and model are persisted in application settings
and used by subsequent agent requests.

`POST /setup/complete` accepts:

```json
{
  "profile": {
    "name": "Viewer",
    "locale": "cs",
    "preferences": ["mystery", "comedy"],
    "appearance": {
      "mode": "auto",
      "ambientMotion": true,
      "seasonalMode": "auto",
      "weatherOverride": "auto",
      "daylightOverride": "auto"
    }
  },
  "localAiEnabled": true
}
```

`appearance` is optional and defaults to automatic composition on all three
appearance axes, with ambient motion enabled.
An existing viewer's unrelated preference fields are preserved when rerunning
setup.

## Environment and appearance

These optional environment endpoints work before profile selection and do not
require catalog integrations or Ollama:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/environment/locations?q=Prague&language=en` | Search up to five normalized city locations with coarse coordinates and an IANA timezone. `q` is 2–100 characters; `language` is a two-letter code. |
| `GET` | `/environment/weather?latitude=50.08&longitude=14.42` | Return normalized current conditions and absolute sunrise/sunset instants for a coarse location. Coordinates must be in latitude/longitude range. |

Location responses contain `items: [{ id, label, latitude, longitude, timezone }]`.
Items can also include `name`, `address`, `country` and `countryCode` when
supplied by city geocoding. `address` is the administrative area, not a street
address. Missing metadata remains absent, and older saved locations remain
valid. Device geolocation retains coarse coordinates; no reverse-geocoding
provider is enabled or contacted.
An upstream city-search failure returns HTTP 503 with the stable code
`ENVIRONMENT_LOCATIONS_UNAVAILABLE` and `Retry-After`; a successful search with
no matches returns HTTP 200 with an empty `items` array.
Weather responses contain `status: "fresh" | "stale" | "unavailable"`, a nullable
`weather`, optional `retryAfterSeconds`, and `attribution: { name, url,
licenseUrl }`. A non-null snapshot contains `condition`, `precipitation`,
`cloudCover`, `observedAt`, `fetchedAt`, `isDay`, `timezone` and
`solar: [{ date, sunrise, sunset }]`. Instants are ISO strings; absent polar
sunrise/sunset values are `null`. Conditions normalize to `clear`, `cloudy`,
`fog`, `rain`, `snow`, `storm` or `unknown`.

Freshness uses the real observed instant, independently of a viewer's manual
appearance clock. Conditions expire after two hours; a retained snapshot can
then contain neutral `unknown` weather while keeping solar intervals for their
valid location dates. `unavailable` also covers an empty cache during provider
failure. These routes return `Cache-Control: private, no-store`; responses in
backoff can include `Retry-After`. The server adapter bounds upstream requests,
cache entries, queues and installation-wide request budgets. Query strings and
coordinates are excluded from application request logs.

Weather uses the server-side [Open-Meteo forecast API](https://open-meteo.com/en/docs)
and [city geocoding API](https://open-meteo.com/en/docs/geocoding-api).
It is an opt-in environmental service, separate from metadata/media connectors.
See [`INTEGRATIONS.md`](INTEGRATIONS.md#environmental-weather) for attribution
and free-service usage constraints.

Profile responses expose `appearance: { mode, ambientMotion, seasonalMode,
weatherOverride, daylightOverride }`. Missing preferences resolve to `mode:
"auto"`, `ambientMotion: true` and `"auto"` for each added field. The existing
mode union remains `auto`, `cinematic`, `spring`, `summer`, `autumn`, `winter`,
`christmas` and `new-year`.

`seasonalMode` accepts the same values except `cinematic`; it remembers the
non-Cinematic selection for the compact Seasonal/Cinematic control. Older
records infer it from their existing non-Cinematic `mode`, or `auto` when the
existing mode is Cinematic. `weatherOverride` accepts `auto`, `clear`, `cloudy`,
`fog`, `rain`, `snow`, `storm`; `daylightOverride` accepts `auto`, `day`, `night`.
The latter two fields default to `auto` on older records. Manual overrides are
visual choices independent of location permissions and the environment API.

`PATCH /profiles/:profileId` accepts partial nested appearance changes, for example:

```json
{
  "appearance": {
    "mode": "autumn",
    "weatherOverride": "rain",
    "daylightOverride": "night"
  }
}
```

Changing one field preserves all other appearance fields and unrelated
preferences. A non-Cinematic `mode` patch also updates `seasonalMode` unless
that field is explicitly provided. Entering Cinematic preserves the remembered
season; restoring Seasonal sends that remembered mode. Fix current appearance
persists the resolved base, weather effect (`none` becomes `clear`) and lighting
through these existing fields; it does not introduce a locked-snapshot API.
Returning to automatic resets `mode`, `weatherOverride` and `daylightOverride`
to `auto`.
Device clock, timezone, weather enablement and coarse location remain validated
browser context; they are not part of this profile PATCH.

## Home and discovery

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/home?profileId=default` | Populated Home sections for one profile. |
| `POST` | `/discovery/plan` | Check whether a new search would benefit from a quick question. |
| `POST` | `/discovery/fast` | Bounded metadata/media lookup without an agent; returns provisional validated titles for a shared session. |
| `POST` | `/discovery/sessions` | Run or continue conversational discovery. |
| `POST` | `/discovery/cancel` | Cancel the deep discovery request by `profileId` and `idempotencyKey`; a parallel fast request continues. |

Discovery request:

```json
{
  "profileId": "default",
  "message": "I want an autumn movie with Sandra Bullock",
  "idempotencyKey": "client-generated-stable-key",
  "sessionId": "shared-session-for-parallel-initial-search",
  "createSession": true
}
```

The initial fast request uses the same `sessionId` and `idempotencyKey` but
omits `createSession`. Chat follow-ups use the existing session and omit
`createSession`.

A completed response contains `mode`, `bestMatch`, `available`, `unavailable`
and `unverified` groups. `unknown` availability belongs only in `unverified`;
it is never silently reported as factual unavailability. Live responses also
require metadata, rating and availability provenance. The best match is always
playable. The default coordinator returns `mode: "preview"`, an explicit
warning, and no Play action.

Sessions and messages are durable SQLite records. `idempotencyKey` is scoped to
the profile for the deep request: replaying the same body returns its stored
response, while reusing the key for different input returns
`IDEMPOTENCY_CONFLICT`. A supplied unknown or closed `sessionId` returns
`DISCOVERY_SESSION_NOT_FOUND` unless an initial parallel request explicitly
sets `createSession: true`.

Before a new live Home search, the client can send `profileId`, `message` and
an optional `idempotencyKey` to `POST /discovery/plan`. Use the same key for the
subsequent search. Planning creates no session or chat message. Chat replies
skip planning, as do searches with the harness turned off.

Local rules handle clear titles, explicit depth and straightforward requests.
If a short phrase could be a title, an exact catalog match takes precedence
over a question. This check has a 900 ms limit. For ambiguous requests, the
configured agent can identify the intent, choose a question and extract filters
in one structured response when filter parsing is enabled and integrations
are ready. Planning uses no tools or Wikipedia. If the agent fails or takes
more than 3.5 seconds, the server uses the local decision. Home proceeds with
the search if the endpoint is unavailable or takes more than six seconds.

The server can reuse the result for up to two minutes in memory, scoped to
the profile, language, model, message and request key. This avoids repeating
the same filter step after a choice or a timeout. The response has one of
three shapes.

- `question: "depth"` recommends `top` for quick picks, `balanced` for specific preferences or `deep` for complex clues.
- `question: "format"` recommends `any` and offers movies or series. Viewers can also change the suggested `recommendedDepth` on this card, which restarts the countdown.
- `question: null` skips the question and can carry an explicit `searchDepth`.

Home accepts the recommended option after eight seconds. Viewers can pause
the countdown or return to editing. Tabbing between options or hiding the
page also pauses the countdown.
After a choice or an explicit depth, Home sends the original message once to
`POST /discovery/sessions` with optional `searchKind` (`movie` or `series`,
omitted for either) and `searchDepth` (`top`, `balanced` or `deep`). Both fields count
toward request identity. A format choice carries over to short corrections
until the viewer changes it. Depth stays in effect for the session until the
viewer asks to change it, for example with `rychle` or `Ne, hlouběji`.
Top picks limit suggestions to three and skip
Wikipedia and retries. For ordinary genre searches the three modes consider
up to 4, 8 or 12 catalog entries respectively. Each provider can inspect up
to 4, 12 or 20 matching files per query variant. Complete series retain their
dedicated episode checks. Model, time and Wikipedia settings still apply.

Other live Home searches start `POST /discovery/fast` and `POST /discovery/sessions`
in parallel with the same client-generated `sessionId`, message and request
key. The fast route uses only metadata/media adapters, persists newly validated
titles, and does not invoke Ollama. Its bounded candidate shortlist passes
through the same source-matching and format validation as Deep. Media lookup
tries original and localized title variants, with and without release year,
and inspects up to 12 file candidates per query until it finds three verified
sources. If the provider search limit is reached or file inspection is
truncated without a usable source, availability is `unknown`; only exhausted
bounded queries without a match are `unavailable`. The deep request sets
`createSession: true`; either route may create the shared session first, while
the initial user message is stored only once. The client merges results by
canonical ID, retaining verified streams and alternate sources from either
lane. An unambiguous exact-title Fast hit takes priority over an unrelated
model suggestion, while contextual Deep rankings can improve broader queries.
The merged response contains each title once. Later successful `playback/check`
calls promote tiles into the playable group for the current view rather than
leaving them in "Found, not currently available". This does not rewrite the
stored discovery response or canonical title. A pending check remains unknown.
Stop cancels only the deep request; fast results already shown (or still in
flight) remain usable.
The floating result chat sends the current session's ID and the optional
`visibleTitleIds` array with each follow-up. Send up to 100 canonical IDs
in display order, starting with the featured card if shown. The server
checks the IDs against the preceding Fast and Deep results in this session.
Unknown or repeated IDs prevent automatic selection. The ordering is part
of the deep request's idempotency check. For a known exact selection, only
the original active metadata provider is queried. A still-pending initial
Fast request is discarded when the user starts a chat
refinement, so its late response cannot replace newer conversation results. A fast
reply is retained in the conversation for follow-up context; validated Fast
matches can also inform Deep when timing permits, but correct merging never
depends on that race. Each successful deep reply
ends with a question inviting feedback. A cancellation that arrives before
the deep request is registered is remembered briefly, so it cannot start
afterward.

With the harness enabled, short genre and format replies such as `anime`,
`sci-fi` or `seriál` refine the preceding search in the same session. Deep
keeps the earlier clues and checks the requested format and genre against the
catalog. Unanswered corrections and replies listing watched titles do not
replace the search. The watched titles remain exclusions. For example,
`ne horor` excludes horror and `ne seriál` asks for a movie.

If a searched title appeared in the results, both paths check up to 12 catalog
matches for the right version before probing playback for up to two versions.
An explicit Anime genre or Animation with Japanese as the original language
can confirm an anime match. For animation with no language data, Deep relies
on the agent's assessment. Excluding anime still allows other animation.

Both paths expand known title abbreviations such as `LOTR` and `BTTF`.
Lowercase `lotr` expands only as a standalone query, optionally with a year.
Use quotes for a literal title, for example `"LOTR"` or `"Anime"`.
In chat, other uppercase initials can select a unique visible title or
original title when no literal title competes. Stored messages stay unchanged.

Deep discovery can parse complex requests into genres, exclusions, date
ranges, a person and a comparison title. It uses TMDB discovery or person
credits when available. Comparisons use title suggestions. Unsupported TV
genres such as Thriller remain hints. Fast results stay provisional and do
not apply the model's filters.

The owner manages [StreamerAI Inference](INFERENCE.md) on the server.

- `GET /admin/inference` returns hardware, supported backends, download sizes,
  detected models, verification state, current job, loaded model and queue depth.
  The optional `auto` field reports the automatic setup stage, provider, model and message.
- `POST /admin/inference/auto` with `{"profileId":"default"}` starts hardware detection and setup.
  To require a specific local family, also pass `provider` and `model`, e.g. `"builtin"` and `"qwen3.5-2b"`.
  A 202 starts a job. Poll `GET /admin/inference` until `auto.stage` is `ready`, `failed` or `cancelled`.
  Use `DELETE /admin/inference/prepare` to cancel. Concurrent starts and selection changes return 409.
  When Auto chooses the provider and model, `GET /inference/selection` includes `automatic: true`.
  Preserve that flag when saving other preferences for the same selection. Omit it for a manual model choice.
- When `auto.stage` is `confirmation`, display the steps in `auto.confirmation.downloads`.
  Each has an `action`, a byte count (`bytes`) and an optional `estimated` flag.
  Send the user's decision to `POST /admin/inference/auto/confirm` with `{"id":"…","accepted":true}`
  using the current `auto.confirmation.id`. A refusal or five minutes without a response cancels setup.
  Each approval is single-use. A stale ID returns 409. A fallback can require a new decision.
- `POST /admin/inference/recommend` accepts `{"provider":"codex"}` or `{"provider":"claude"}`.
  The CLI's default model recommends a model and effort. A valid catalog entry that passes a test turn returns
  `{"model":"…","reasoningEffort":"low"}`. The client applies the result with `PUT /inference/selection` and `mode` set to `local`.
- `GET /admin/inference/keep-alive` returns the household's local model idle
  time. `PUT /admin/inference/keep-alive` accepts and returns an object such
  as `{"minutes":15}`. Valid values are 1, 5, 10, 15, 30, 60, 120 and 240.
  The default is 15. Invalid input returns 400. The built-in runtime applies
  changes to the current idle interval. Ollama receives the value on the
  next generation or model verification.
- `POST /admin/inference/prepare` takes `{"model":"qwen3.5-4b","backend":"auto"}`.
  The UI includes `approvedBytes` to cap the download, using zero for verification only.
  Supported choices depend on the host. A 202 starts one job, a 409 means
  another preparation is active or the download exceeds the cap and a 400 indicates an invalid choice. Poll
  the status until `ready`, `failed` or `cancelled`. Use
  `DELETE /admin/inference/prepare` to cancel.
- `GET /inference/models?provider=builtin` returns verified models.
  `PUT /inference/selection` with
  `{"mode":"api","provider":"builtin","model":"qwen3.5-4b"}` activates one.
  The optional `contextTokens` is 2048–32768, default 4096. Reasoning is off.

`GET /admin/harness` and `PUT /admin/harness` read and replace the household's
AI harness settings under **Configuration → Agent → Harness**.
PUT requires all four booleans. Optional `enabled` defaults to true. Setting it to false
disables the harness for all providers, including AI source selection, while keeping
the structured output contract and catalog checks. Sending the following defaults restores just
the harness without changing the model.

```json
{
  "wikipedia": true,
  "parseFilters": true,
  "retrySuggestions": true,
  "playbackFallback": true
}
```

`parseFilters` controls the optional model call for complex filters.
`retrySuggestions` allows one more set of suggestions when no initial titles
resolve. With `playbackFallback` disabled, the server tries replacement sources
in ranked order. Manual AI pick remains available when the harness is enabled.

`POST /discovery/sessions` accepts an optional `useWikipedia: false` to skip
Wikipedia for one request. A client cannot override a household restriction.
Eligible initial plot descriptions or recent releases allow up to two searches on
English Wikipedia using derived keywords, potentially including names and
years. No credentials, session history or profile ID go to Wikipedia.
Selection uses only candidate IDs. The server validates suggestions against
metadata and media services. Timeouts or unavailable search leave the local
suggestions in place. Fast and follow-up requests skip Wikipedia.
Use a new idempotency key when changing request options.

## Library, History and playback

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/profiles` | List up to five viewer profiles with non-secret playback, taste and appearance preferences, including `onboardingComplete`. |
| `POST` | `/profiles` | Create an incomplete viewer profile from `{ "name": "Alex", "locale": "cs" }`; returns `409 PROFILE_LIMIT_REACHED` after five. |
| `PATCH` | `/profiles/:profileId` | Update display name, interface locale, genre list, taste prompt, playback or partial appearance preferences. |
| `PUT` | `/profiles/:profileId/titles/:titleId/languages` | Set both language choices for a movie or series, e.g. `{"audio":"ja","subtitles":"cs"}`. Each field accepts a supported media language or `null` to follow the profile. Subtitles also accept `"off"`. Two nulls remove the override. Title details and playback grants include `titleLanguages` when set. |
| `GET` | `/profiles/:profileId/library` | List the profile Library. |
| `GET` | `/profiles/:profileId/titles/:titleId` | Open a validated film/series detail. A series response includes a progressively updated season/episode guide; poll while `series.status` is `searching`. Related titles come only from the validated local catalogue. |
| `PUT` | `/profiles/:profileId/library/:titleId` | Explicitly save a validated title. |
| `DELETE` | `/profiles/:profileId/library/:titleId` | Remove Library membership. |
| `GET` | `/profiles/:profileId/history` | List newest playback events. |
| `DELETE` | `/profiles/:profileId/history/:eventId` | Remove one history event. |
| `POST` | `/profiles/:profileId/history/clear` | Clear history after an explicit confirmation token. |
| `POST` | `/profiles/:profileId/playback/check` | Verify a tile or selected episode asynchronously without issuing a grant or recording History; return detected audio and playable subtitle languages when media probing succeeds. Optional `sourceId` checks exactly one known file. |
| `POST` | `/profiles/:profileId/playback/prepare` | Recheck the source and issue a short lived grant without changing Library or History. For a series episode, send `{ "titleId": "...", "seasonNumber": 1, "episodeNumber": 2 }`; both episode fields are required together. Optional `sourceId` selects exactly one file belonging to that title and episode. |
| `POST` | `/profiles/:profileId/playback/start` | Legacy one-call prepare and start for clients that do not use the two-stage flow. |
| `GET` | `/playback/grants/:grantId/manifest` | Probe playback tracks and look up missing preferred subtitles. When `subtitleLookup` is `audio` or `audio-and-manual`, repeat with `?audioStreamIndex=2` after switching to a probed audio track. With `audio-and-manual`, opening the subtitle menu can request `?subtitles=manual` for the issuing service. Use the returned external file IDs only within this grant. |
| `GET` | `/playback/grants/:grantId/media?audio=2&start=31.500` | Stream browser-compatible fragmented MP4 with selected audio and a start offset. First request records playback once. `refresh=1` obtains a fresh private provider link for an explicit retry. |
| `POST` | `/playback/grants/:grantId/progress` | Save the progress percentage, position and duration for the selected film or episode. Requires a started ticket, except a zero-percent reset before playback. |
| `GET` | `/playback/grants/:grantId/thumbnail?at=30` | Generate a small JPEG preview near the requested second. |
| `GET` | `/playback/grants/:grantId/subtitles/:streamIndex/window?startMs=120000&durationMs=120000` | Return an aligned JSON window with absolute millisecond cues for one embedded text track. |
| `GET` | `/playback/grants/:grantId/subtitles/external/:fileId/window?startMs=120000` | Return a JSON window from a discovered and authorized external subtitle file. |
| `DELETE` | `/playback/grants/:grantId` | Stop/revoke the active ticket. |

Playback body:

```json
{
  "titleId": "sai:canonical:title-id"
}
```

Playback is disabled in preview mode. Live tiles call `check` automatically;
Play becomes available only after that check succeeds. `prepare` reinspects
the selected file, obtains a Webshare VIP link and requires a successful
one-byte HTTP Range response (`206`) with a valid `Content-Range`. The browser opens the in-app player and
requests the manifest, then the media endpoint. The server uses FFmpeg to
remux or transcode the chosen source; the direct Webshare URL remains only in
the in-memory ticket store and never reaches the browser. A first media
request records History and extends the active session for a film-length
window. Seeking or switching audio restarts the media response at the chosen
position. The server refreshes the private provider link for later media
requests, so an expired direct link does not break a seek. Local subtitle files
are converted to WebVTT in browser memory.
Only text-based embedded subtitles can be extracted; bitmap tracks are omitted.
The player fetches canonical two-minute subtitle windows and renders normalized cues against the absolute playback position,
including resume/seek offsets. Profile playback preferences include an output
device ID and subtitle size, color and font. Multichannel source audio is
downmixed to stereo in the browser stream for compatibility; selecting a
different output device depends on `setSinkId` support and permission.

`check` reports current playback readiness and optional track languages, not
a replacement catalog title. The client may use a successful check to
reclassify a tile in the visible search result; durable availability and source
metadata are still updated through validated discovery/upsert. `prepare`
performs a fresh source check even when the earlier tile check succeeded.

Title details include `sourceProviderOrder` for display, independent of the
playback ranking. Downloaded files share the local service's position.
`downloadLinks` pairs each managed `localSourceId` with its `originSourceId`.
Only the profile that saved the file receives its `downloadId` for deletion.
`localSourceGroups` lists sets of local source IDs with matching SHA-256
content for the same movie or episode. Clients display one playable row per
group, preferring the viewer's saved copy. Other files stay on disk.

Live title objects may include `sources`: inspected provider files with stable
32-character IDs, provider candidate references, quality/language hints and
episode coordinates. Direct playback URLs are never included. Without
`sourceId`, playback can fall back through the ranked candidates; an explicit
`sourceId` never falls back. The current player handles one selected file per
grant and does not merge tracks from multiple files.

A successful `check` returns `{ "ok": true, "audioLanguages": ["ces", "eng"],
"subtitleLanguages": ["cs"] }` when track inspection succeeds. The language
arrays describe the checked source or episode, not every release of a series.
If track inspection times out, the availability check can still succeed with
`{ "ok": true }`; the tile may then use catalogue format hints. Tiles order
audio by the viewer's primary and secondary playback preferences, show `(sub)`
for an alternative language with embedded text subtitles, and show `(!)` when
the checked audio is outside those preferences and has no playable subtitles.
Issuing a new grant revokes the previous one. Errors use stable codes such as
`PLAYBACK_GRANT_EXPIRED` and `PLAYBACK_MEDIA_UNAVAILABLE`.

Playback diagnostics are structured server logs (`docker compose logs -f --tail=200 server`):
manifest readiness/failure, stream start/finish/failure,
thumbnail and subtitle failures. They include only fixed event/failure codes,
processing phase, counts and numeric FFmpeg exit/byte values. Raw FFmpeg
stderr, provider URLs, exception messages and playback grant IDs are never
logged. The server masks grant IDs in request paths, and Nginx disables route
access/error logging for playback-grant routes. A browser-side media error remains visible
in the player but is not persisted as a client log.

History clear accepts `{ "confirmationToken": "clear-history" }`. Clearing
History never removes Library membership.

## TMDB connection

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/integrations/tmdb/check` | Verify a read token without saving it. |
| `POST` | `/integrations/tmdb/connect` | Verify, then save through `SecretStore`. |
| `DELETE` | `/integrations/tmdb` | Delete the token and disable the connection. |

Both accept `{ "token": "..." }`. Public responses are an allow-listed shape:

```json
{
  "integrationId": "tmdb",
  "ok": true,
  "status": "connected",
  "messageCode": "CONNECTED",
  "persistence": "memory"
}
```

No response contains the token, an internal secret reference, upstream body or
sensitive header. Expected failure codes include `CREDENTIAL_REQUIRED`,
`CREDENTIAL_REJECTED`, `RATE_LIMITED`, `TIMEOUT`, `INVALID_RESPONSE`,
`PROVIDER_UNAVAILABLE` and `SECURE_STORAGE_UNAVAILABLE`.

## Webshare connection

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/integrations/webshare/connect` | Exchange local username/password for WST, then store only WST through `SecretStore`. |
| `DELETE` | `/integrations/webshare` | Delete WST and disable the connection. |

Connect accepts `{ "username": "...", "password": "..." }`. The password is
used only during the request to calculate Webshare's documented legacy
`SHA1(MD5_CRYPT(password))` value; it is not persisted. Responses use the same
allow-listed connection result as TMDB and never contain the password, digest,
salt, WST or account identifier.

## Audio transcription

Installation owners can read `GET /admin/transcription` and explicitly start
`POST /admin/transcription/prepare` (202). Poll the status endpoint for
`state` (`idle`, `downloading`, `installing`, `verifying`, `ready`, `error`),
`receivedBytes` and `totalBytes`. Repeated requests share the same installation.

A manifest without subtitles may include `transcription` set to `setup` or
`ready`. The optional `savedTranscriptions` lists audio stream indices with a
saved transcript for this source, even if other subtitles have since appeared.
`POST /playback/grants/:grantId/subtitles/transcribe` with `{"audioStreamIndex":1}`
reuses the saved copy when present. Optional `"mode":"saved"` reads only,
even without a ready model. `"mode":"regenerate"` bypasses the saved copy.
New work requires a ready offer for that track. A successful nonempty transcript
replaces the previous file. The response is
`application/x-ndjson`. Each `progress` event contains `through` in seconds
and a batch of `cues` with absolute `start`, `end` in seconds and `text`.
The last event is `complete` or `failed`. Closing the request cancels work.
If persistence fails, `complete` includes `"saved":false` and the streamed
subtitles remain usable in the player.
Invalid grants return 404, unavailable tracks 409 and concurrent jobs 429.

## AI subtitle translation

Household owners can read or replace settings at `GET` and `PUT /admin/subtitle-translation`.
New installations start with `{"engine":"agent","enabled":false,"model":"","batchSize":8}`.
An omitted `engine` preserves the legacy dedicated `ollama` connection.
An empty local model uses the configured Ollama model. Valid batch sizes range from 1 to 16.
Optional `manualOnly: true` disables automatic translation with dedicated Ollama.
The selected agent always requires manual activation. Its provider may receive
subtitle text and charge for usage. Disabled and MCP modes cannot translate.

Optional `titleContext` defaults to true for dedicated Ollama and false for
the shared agent. When enabled, the server can send verified catalog titles,
year, kind, a shortened synopsis and season/episode numbers to the translator.
The playback grant determines the work. Direct file names are excluded.
The model can propose name pairs alongside translated lines. Repeated pairs
must occur in corresponding source and target cues at different timestamps.

Optional `wikipedia` defaults to false. It also requires title context,
an enabled harness and its Wikipedia permission. The server queries English
Wikipedia for the title and year and requests linked article titles in the
relevant languages. It sends no subtitle text or synopsis to Wikipedia.
The first lookup has a 6.5 second budget within the translation timeout.
Missing or ambiguous matches fall back to local terminology. Transient errors
allow another attempt after one minute. Glossaries live in memory for the
playback grant and are separate for each work, language pair and model.

When a preferred language is missing, the grant manifest may include
`subtitleTranslation` with `trackId`, `from` and `to`. Append `&translate=cs`
to a subtitle window query for the offered track to request Czech when
`to` is `cs`. The response preserves the source timing and track identity.
Omitting the parameter always reads the original. A `manualOnly` offer must
only be requested after the viewer selects the translation. If the manifest
includes an `agent`, also send its exact provider ID as `&agent=...`. Changes
to agent selection invalidate the previous offer. Clients cannot supply
text or a model endpoint through the playback API.

## Optional subtitle connections

Install each service from **Subtitle sources** first. All four routes accept
an optional `profileId` in the POST body or DELETE query. Credentials belong
to the household. Uninstalling a service removes its own credentials.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/integrations/webshare-subtitles/connect` | Verify `username` and `password` and save a dedicated subtitle session. |
| `DELETE` | `/integrations/webshare-subtitles` | Disconnect subtitle lookup while preserving the Webshare video account. |
| `POST` | `/integrations/opensubtitles/connect` | Verify a consumer API key in `token` with a search and store it in the server vault. |
| `DELETE` | `/integrations/opensubtitles` | Forget the API key and disconnect OpenSubtitles. |

OpenSubtitles setup returns 401 for a rejected key and 429 for a rate limit.
The browser receives only the connection result. Downloads use the existing
[grant-scoped subtitle window](PLAYER.md#external-subtitles).

## Integration preparation boundaries

- `POST /inference/detect` runs the bounded Ollama version, installed-model,
  metadata, structured-output, tool-call and residency checks. It does not
  expose an arbitrary inference proxy.
- Production composes Ollama, TMDB and Webshare into the live discovery
  coordinator. The model proposes bounded candidates; TMDB verifies canonical
  facts and explicitly named people, then Webshare verifies playable files and
  formats before a title reaches the response.
- The Webshare transport, guided `salt`/`login` exchange, normalized
  `MediaProvider` adapter and FFmpeg media gateway are implemented. A real-account
  browser playback and seek trial remains a release gate; no endpoint accepts a
  caller-supplied WST or returns it to the browser.

## Source correctness feedback

These routes use the normal account ownership and unlocked-profile checks:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` / `PUT` | `/profiles/:profileId/source-feedback-settings` | Read/save `{ "enabled": true }` for this profile; defaults to enabled. |
| `GET` | `/profiles/:profileId/titles/:titleId/source-feedback` | Return `{ enabled, items }` from the profile owner's shared account votes. Each item includes the voting profile's sync ID and `isOwn`. Disabled profiles receive no items. |
| `PUT` | `/profiles/:profileId/titles/:titleId/source-feedback` | Save `{ "sourceId": "…", "vote": "up" }`; vote also accepts `"down"` or `null` to clear it. |

The server resolves provider/file/episode identity from a source currently in
the validated title cache. Unknown sources return 404; disabled profiles return
409 on a vote write. Callers cannot submit arbitrary provider IDs or playback
URLs. Each profile has one vote per source; votes are shared across the account and are separate from provider file
quality/popularity votes. Sync uses the reserved `$account` scope and
`source-feedback` operation kind independently of profile lifecycle.

## Versioning rules

`POST /api/v1/profiles/:profileId/titles/:titleId/ai-pick` accepts
`{ sources: TitleSource[], episode?: EpisodeSelection }` from the displayed
source menu. Series require an exact episode, and all sources must belong to
that episode (movies require null episode coordinates). It calls the selected
agent without personal preferences or tools and returns
`{ sourceId: string | null, reason: string, applied: boolean }`. A successful
choice becomes the remembered source unless a manual choice changed while
inference was pending. The server discards conflicting explicit episodes,
orders up to 1,000 supplied files by title similarity and ranking score, and
checks up to three batches of eight within one 60-second deadline. It stops
at the first batch with validated matches. For episodes, an exact series
name before the episode marker takes priority both when building the shortlist
and when choosing a validated match. Higher resolution and then shortlist
order break ties within the batch. A null result covers only the checked
files. The server writes the explanation in the profile language.

Concurrent requests for one profile return 409. A 413 means an individual
batch exceeds the configured context estimate. A long list alone no longer
triggers that check. Unavailable, incomplete or invalid agent output
(including missing, repeated or unknown batch IDs) returns 503.
The existing `GET .../preferred-source` response additionally includes optional
`aiPick: { sourceId, reason }` metadata. Both routes use normal profile access
checks. Playback continues to revalidate the selected source.

Shared request and response shapes live in `packages/contracts`. Additive
changes should remain backward compatible inside `/api/v1`. Breaking changes
require a new versioned route and a migration window for the web client.
