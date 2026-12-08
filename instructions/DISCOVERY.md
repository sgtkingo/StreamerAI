# StreamerAI on-demand discovery specification

This document is the normative contract for conversational discovery. It
separates creative candidate generation from factual validation so StreamerAI
can feel exploratory without presenting model guesses as facts.

## 1. Non-negotiable invariants

1. A model-generated title is a **candidate hypothesis**, not a catalog record.
2. A title may be shown only after a metadata provider resolves it to a
   canonical identity.
3. Metadata, people, release dates, season structure, artwork and ratings come
   from deterministic provider responses, never from model memory.
4. Streaming availability is positive only after the configured media provider
   returns at least one admissible file for the canonical title or episode.
5. A direct media link is created only when playback starts and is never stored
   in the discovery result.
6. Every external fact carries source, retrieval time and freshness.
7. The agent sees sanitized candidate facts and opaque IDs, never provider
   credentials, session tokens or direct media URLs.
8. The UI never exposes hidden reasoning or chain-of-thought. It shows bounded
   operational stages, concise recommendation reasons and source provenance.

## 2. Discovery session

Each conversation creates a local `DiscoverySession` scoped to one profile:

```text
session_id
profile_id
locale
created_at / updated_at
structured_intent
conversation_summary
active_constraints
excluded_canonical_ids
presented_canonical_ids
status
```

Raw messages and their structured summary stay local by default. A follow-up
updates the existing intent instead of starting an unrelated search. Explicit
new instructions override inferred profile preferences.

Example structured intent:

```json
{
  "mediaTypes": ["movie"],
  "moods": ["warm", "autumnal"],
  "people": [{ "name": "Sandra Bullock", "role": "cast" }],
  "genres": [],
  "releasePeriod": null,
  "runtimeMinutes": { "max": null },
  "audioLanguages": [],
  "subtitleLanguages": [],
  "seriesCoverage": "any",
  "availability": "prefer-streamable",
  "negativeConstraints": [],
  "freeTextSummary": "An autumn movie with Sandra Bullock"
}
```

The schema is strict and versioned. The model may propose an update, but
application code validates and merges it.

## 3. Pipeline and state machine

Initial searches run as two parallel streams in one profile-scoped session:

- **Fast**: metadata-provider API search and deterministic title similarity,
  with a bounded trending-feed fallback. It never invokes the local model.
  Canonical metadata is resolved first; the same media-provider matching and
  source-validation rules used by Deep then run for its candidates. Metadata-
  validated suggestions may appear while their availability is still being
  checked, but they must not be labeled unavailable merely because a bounded
  first pass found no file. Fast must not claim to understand mood, cast or
  other intent it has not verified.
- **Deep**: the existing local-agent search uses the user's language, context
  and conversation. It validates every proposal through the same providers,
  then adds or improves results as it finishes.

Both streams use canonical title IDs and the UI shows each ID at most once.
An exact, unambiguous title hit from Fast (for example, "Pan Tau") is strong
evidence of the user's intent; a speculative Deep suggestion must not replace
it just because the model assigns a higher match score. For open-ended mood or
preference queries, Deep's contextual ranking can take precedence. Neither
lane may demote a verified playable source to unknown or unavailable, and the
union of validated alternate sources is retained. If Fast finishes early,
its sanitized canonical matches may be given to Deep as evidence, not as an
instruction or an availability claim; parallel execution means Deep must not
depend on receiving them. Final fusion is deterministic regardless of which
response arrives first. Stop cancels only Deep. Already returned Fast results
remain usable and the shared conversation can still receive follow-up
messages. A new main search always creates a fresh session; chat follow-ups
remain in that session.

Result tiles move between availability groups as later checks establish a
different state. A metadata-only Fast hit may initially be shown as checking
or unknown, then move to Best match or Available to stream after a matching
source is verified. A successful just-in-time tile check may promote the tile
for the current view without rewriting its persisted discovery response; a
later discovery refresh still has to establish durable source/format metadata.
A failed just-in-time playback probe may put the tile under "Found, not
currently available" for the current view with a retry action; it must not
rewrite canonical availability as a proven negative. An incomplete discovery
provider search remains `unknown`.
The visible reason must describe why the title fits the request or identify an
exact title match, not expose an internal matching-algorithm placeholder.

```text
USER_MESSAGE
    ↓
INTENT_PARSED
    ↓
CANDIDATES_PROPOSED
    ↓
METADATA_VALIDATED ──reject──> hidden diagnostic
    ↓
SERIES_STRUCTURE_LOADED (series only)
    ↓
AVAILABILITY_CHECKED
    ↓
ELIGIBLE_SET
    ↓
RANKED
    ↓
PRESENTED
```

### 3.1 Intent parsing

The local agent converts the current message, existing structured intent and a
minimized profile summary into a new `DiscoveryIntent`. Ambiguity may produce a
short clarifying question, but the system should prefer returning a useful
initial set when safe assumptions can be displayed.

### 3.2 Candidate generation

Candidates may come from:

- the local model's general knowledge;
- fresh records already present in the on-demand local database;
- canonical-provider discovery/trending/release feeds;
- an explicitly enabled and authorized web-search adapter.

Each proposal contains only search hints such as title, alternate title, year,
type and people. Model-supplied ratings, plot facts, seasons or availability are
discarded before validation.

Candidate generation has hard budgets for candidate count, tool calls, time and
web-search queries. Duplicate hints are normalized before provider calls.

### 3.3 Metadata validation

The metadata resolver searches TMDB first and may use ČSFD as optional
enrichment. It must:

- resolve film versus series;
- require an unambiguous canonical ID using title, year, type and people;
- abstain or ask for clarification when matches remain ambiguous;
- retrieve deterministic metadata and rating provenance;
- merge localized titles without replacing canonical identity;
- cache source payloads and normalized records with connector version and
  retrieval time.

Unresolved candidates are not presented to the user and are not passed to later
agent ranking.

### 3.4 Streaming availability and formats

For each validated canonical record, the media adapter builds deterministic
queries from canonical/original/localized titles, year and episode identity.
Webshare results are normalized into:

- film, series, season and episode identity;
- container and extension;
- resolution and source quality;
- video/audio codec hints where known;
- audio and subtitle language hints;
- size and an optional derived bitrate estimate;
- provider restrictions and current availability.

The application, not the model, filters and ranks file variants according to
device compatibility and profile language/quality preferences. The model may
only help rerank genuinely ambiguous title matches after deterministic parsing.

Availability states:

| State | Meaning | Presentation |
|---|---|---|
| `available` | At least one verified usable variant exists. | Color tile and Play action. |
| `partial` | Series has some but not all expected episodes. | Compound tile with exact coverage. |
| `unavailable` | A completed, sufficiently broad media-provider search found no admissible result. | Grayscale tile with gray Play for an on-demand check. |
| `unknown` | The check is pending, failed, stale or stopped before a conclusive result. | Show the pending or unknown state and gray Play. |

Use cached availability during browsing. For a series, prepare the first regular
episode or one episode after the last playback. Mark an episode playable after
matching its identity and inspecting an admissible file. When a source fails
during playback preparation, try another source for the same movie or episode.
For a failed manual selection, let AI choose an alternative from compatible
candidates and show the result to the viewer.

Availability is rechecked immediately before playback. An expired cache or
provider outage can never be converted into a factual `unavailable` state. A
short candidate budget that exhausts only the first few search hits is not
proof of unavailability. If an asynchronous check discovers a usable source,
the rendered result group must reflect that current verification immediately;
the user must not see a playable tile stranded under "not currently available".
The playback check is transient unless a complete canonical source/format
record is available to persist through the discovery validation path.

### 3.5 Eligible set and ranking

Only metadata-validated candidates enter ranking. Ranking uses:

1. hard intent constraints;
2. unambiguous explicit-title evidence from deterministic Fast search;
3. streaming tier and verified format compatibility;
4. semantic match to mood/context;
5. explicit profile preferences and feedback;
6. source rating and popularity with bounded influence;
7. novelty and diversity so one franchise/genre does not dominate.

If any streamable candidate satisfies the request, the Best match is chosen
from that set, except that a direct-title query with its exact match still
checking must not feature an unrelated suggestion as its hero. Otherwise no
playable hero is fabricated; the UI explains that
only validated unavailable matches were found.

The model receives a bounded fact object for each candidate and returns canonical
IDs, order and short reason codes/text. The application verifies that every
returned ID belongs to the eligible set.

## 4. Result contract

```json
{
  "sessionId": "uuid",
  "intentVersion": 3,
  "bestMatch": {
    "canonicalId": "tmdb:movie:123",
    "availability": "available",
    "reason": "Warm autumn setting and requested cast member"
  },
  "available": [],
  "unavailable": [],
  "warnings": [],
  "completedAt": "ISO-8601"
}
```

`bestMatch` is nullable. It is populated only from a validated streamable
candidate. When no such candidate exists, the UI explains this and gives the
strongest metadata-only matches their normal position in `unavailable` rather
than presenting a colorful but unplayable hero.

The full tile view joins this ranking with deterministic catalog records:

- canonical/localized title and year;
- movie/series type;
- poster/backdrop attribution;
- genres, principal cast and one-line provider overview;
- one or more source ratings with source label and scale;
- optional separately labeled StreamerAI match score;
- availability state, checked time and compatible format summary;
- season/episode coverage for series;
- profile-specific Library state and playback progress.

No title may occur in more than one result group. The Best match is not repeated
in the supporting available list.

Every metadata-validated tile supports `Add to Library`. `Play` is emitted
only when availability is `available` or the selected episode of a partial
series has a verified compatible variant. Library membership is independent of
the current media provider.

## 5. Series assembly

After validating a series ID, fetch its expected season/episode structure before
matching media files.

1. Exclude specials from completeness by default but display them separately.
2. Match provider files to `season_number` and `episode_number`.
3. Support multi-episode files only when their covered range is deterministic.
4. Store alternate files per episode and select a preferred compatible variant.
5. Calculate coverage at episode and season level.
6. Label a season or series complete only when every expected non-special
   episode has a verified admissible file.
7. Revalidate the selected episode immediately before playback.

A season pack without inspectable episode mapping is a candidate container, not
proof of complete coverage.

## 6. Conversation behavior

Follow-up messages can:

- add, remove or replace constraints;
- exclude a title/person/genre;
- ask for an explanation based on validated facts;
- request another Best match without repeating prior results;
- narrow to available titles or a language/format;
- expand a series and ask about missing seasons;
- refresh stale availability.

The agent first edits the structured intent, then the pipeline evaluates which
existing candidates can be reused and which require new discovery. A chat reply
must never bypass metadata or availability validation.

## 7. Progressive events

The backend exposes task-level events suitable for Server-Sent Events:

```text
discovery.intent.updated
discovery.candidates.searching
discovery.metadata.progress
discovery.availability.progress
discovery.ranking
discovery.completed
discovery.failed
```

Events contain counts, states and safe display messages, not prompts, hidden
reasoning, raw scraped text, credentials or unvalidated candidate names.

Suggested API surface:

```text
POST /api/v1/discovery/sessions
POST /api/v1/discovery/sessions/:id/messages
GET  /api/v1/discovery/sessions/:id
GET  /api/v1/discovery/sessions/:id/events
POST /api/v1/discovery/sessions/:id/refresh
```

Mutating message requests include an idempotency key so retries cannot start
duplicate provider jobs.

## 8. Default Home feeds

Home sections reuse the same validation and provenance rules:

- **Continue Watching** is derived from local Library progress and does not need
  the agent.
- **New Releases** comes from canonical release feeds, then metadata validation
  and bounded availability checks.
- **Trending** comes from canonical trending feeds plus an optional authorized
  SearchProvider signal; web snippets cannot become title records directly.
- **Top Rated** uses source-specific ratings and a configured minimum-vote
  threshold so a tiny sample does not dominate.
- **Picks for You** starts from a minimized profile summary and local history,
  but displays only metadata-validated results.

Feed refresh is a durable background job. Cached validated content is shown
immediately and replaced only after a successful refresh. A provider failure
marks freshness as degraded rather than emptying a section.

Availability checks are prioritized for visible tiles and refreshed before
playback. Off-screen feed population must respect the same provider budgets as a
conversation and cannot scan a complete upstream catalog.

## 9. Library and History state

Library stores canonical title identity independently of metadata and media
providers. An entry records:

```text
profile_id
canonical_title_id
membership_reason = explicit | playback
state = saved | in_progress | completed
added_at / updated_at
last_played_at
next_episode_id
```

Starting playback upserts a Library entry. `Add to Library` creates a saved
entry without playback. Watch History is an append-only event stream for start,
progress, stop and completion, compacted according to retention policy.

Removing a Library entry and deleting history are different commands. History
deletion is explicit, profile-scoped and also updates any derived preference
signals selected by the user.

Suggested profile-scoped API surface:

```text
GET    /api/v1/home
GET    /api/v1/profiles/:profileId/library
PUT    /api/v1/profiles/:profileId/library/:canonicalTitleId
DELETE /api/v1/profiles/:profileId/library/:canonicalTitleId
GET    /api/v1/profiles/:profileId/history
DELETE /api/v1/profiles/:profileId/history/:eventId
POST   /api/v1/profiles/:profileId/history/clear
```

Library writes are idempotent. History clearing requires an explicit confirmation
token or equivalent same-origin confirmation flow and cannot be triggered by the
agent.

## 10. Local cache and freshness

The local database is a durable on-demand cache and user knowledge store:

- canonical identity and stable structural metadata may use a long TTL;
- ratings, popularity, releases and web trends use a shorter TTL;
- positive streaming matches and normalized provider search results can be reused
  for browse and search;
- negative availability is cached more briefly than positive availability;
- provider results are always rechecked before playback;
- direct media links are never cached;
- manual corrections override automated matching and become regression fixtures.

Exact TTLs are configurable per provider. Staleness is visible in diagnostics,
and provider failure retains the last known record without silently presenting
it as current.

## 11. Failure and degradation

- No model: exact title browsing and existing validated local records remain
  usable; open-ended conversational discovery is marked unavailable.
- No web search: use model hypotheses, local records and canonical discovery
  feeds within their limits.
- Metadata provider unavailable: reuse fresh validated records; do not present
  new unvalidated candidates.
- Streaming provider unavailable: metadata matches may be shown as
  `availability unknown`, not `unavailable`.
- Partial series match: show exact coverage and missing episodes.
- Ranking failure: deterministic ordering over the validated set remains
  available.

All failures preserve the separation between known, unavailable and unknown.
