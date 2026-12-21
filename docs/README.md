# StreamerAI developer documentation

This directory describes the implementation in this repository. Product rules
and approved future decisions remain authoritative in [`../instructions`](../instructions/).

## Start here

- [`DEVELOPMENT.md`](DEVELOPMENT.md) - install, run, test and debug the workspace.
- [`DEPLOYMENT.md`](DEPLOYMENT.md) - portable Docker profile, encrypted secrets and host Ollama.
- [`DEPLOY_PLAN.md`](DEPLOY_PLAN.md) - target Windows/Linux distribution, LAN pairing, updates, recovery, bug reporting and public website.
- [`DEPLOY_IMPLEMENTATION.md`](DEPLOY_IMPLEMENTATION.md) - implementation status, opt-in device pairing and remaining release gates.
- [`OFFLINE_BACKUP.md`](OFFLINE_BACKUP.md) - encrypted single-file offline backup and restore CLI.
- [`ENCRYPTED_HOUSEHOLD.md`](ENCRYPTED_HOUSEHOLD.md) - portable encrypted profile/credential recovery and cloud checkpoint format.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) - boundaries, data flow and invariants.
- [Modular services](MODULAR_SERVICES_PLAN.md) and [Marketplace](MARKETPLACE_PLAN.md) - package, distribution and installation plans.
- [`API.md`](API.md) - currently implemented HTTP endpoints.
- [`ACCOUNTS.md`](ACCOUNTS.md) - Google login, TV pairing, account/profile migration, PINs and sync.
- [`ACCOUNT_MODES_PLAN.md`](ACCOUNT_MODES_PLAN.md) - implemented local/e-mail entry and optional cloud sync; remaining Google Drive design and acceptance checks.
- [`CLOUD_AUTH.md`](CLOUD_AUTH.md) - Cloudflare Worker/D1 setup and operations.
- [`TITLE_DETAILS.md`](TITLE_DETAILS.md) - film details, progressive episode discovery, and exact-episode playback.
- [`PLAYER.md`](PLAYER.md) - audio outputs, subtitles, seek timing and series autoplay.
- [`SUBTITLES_PLAN.md`](SUBTITLES_PLAN.md) - Webshare lookup, additional providers and the proposal for subtitle translation and speech transcription (Czech).
- [`PROFILES.md`](PROFILES.md) - viewer onboarding, appearance and device context.
- [`ADAPTIVE_THEMES_PLAN.md`](ADAPTIVE_THEMES_PLAN.md) - implemented seasonal,
  weather-aware day/night themes, ambient backgrounds and appearance/time settings.
- [`INTEGRATIONS.md`](INTEGRATIONS.md) - how to add metadata, media, subtitle,
  search, agent and sync providers.
- [`HARNESS_PLAN.md`](HARNESS_PLAN.md) - planned local-model harness improvements,
  web search and the model test results behind them.
- [`HARNESS_HANDOFF.md`](HARNESS_HANDOFF.md) - implementation brief for that work,
  starting with AI source selection.
- [`VALIDATION.md`](VALIDATION.md) - second-sight findings, verified invariants
  and external release gates.
- [`FIRST_FLIGHT.md`](FIRST_FLIGHT.md) - observed Docker, Ollama and responsive UI
  acceptance results.

## Current milestone

The repository contains a working local vertical slice:

- conversational Home with populated default sections;
- validated-result layout with a best match, playable results and visibly
  unavailable results;
- Library, editable Watch History and playback membership only after a live
  just-in-time media recheck;
- SQLite canonical-title cache and provider ID mappings;
- guided TMDB and Webshare credential verification with sanitized public responses;
- shared adaptive themes across onboarding, chooser and application chrome,
  with per-profile appearance and optional device-local weather/time context;
- durable conversational sessions and idempotent replay;
- full local Ollama capability preflight and a structured-agent adapter;
- provider-neutral contracts, family registries, TMDB normalization, portable
  encrypted secret storage and a Webshare authentication/media/ticket adapter.

Production now uses `LiveContentCoordinator`: a bounded API/similarity lane
returns provisional validated titles without Ollama while the local agent
explores the same request in parallel. TMDB validates canonical identity,
ratings and explicitly named people; Webshare deterministically verifies
availability and formats. The two lanes merge by canonical title ID. The
preview provider remains a development/test fallback and cannot start
playback. Real Webshare search and format inspection have passed; the final
playback/Range/seek acceptance spike, subtitle retrieval and web search remain
open. Cloudflare identity and user-state sync are implemented; real Google/TV
acceptance remains a rollout check.

## Specification map

| Topic | Normative specification |
| --- | --- |
| Product behavior and limits | [`../instructions/CONCEPT.md`](../instructions/CONCEPT.md) |
| Conversational discovery pipeline | [`../instructions/DISCOVERY.md`](../instructions/DISCOVERY.md) |
| UI and interaction behavior | [`../instructions/UI.md`](../instructions/UI.md), [`../instructions/DESIGN.md`](../instructions/DESIGN.md) |
| Provider rules | [`../instructions/INTEGRATIONS.md`](../instructions/INTEGRATIONS.md) |
| Local model choice and runtime | [`../instructions/LOCAL_AGENT.md`](../instructions/LOCAL_AGENT.md) |
| Deployment and staged gates | [`../instructions/DEPLOY.md`](../instructions/DEPLOY.md) |

When implementation and specification differ, do not silently change the
product rule. Record the mismatch, add a test for the intended behavior, and
update both documents only after the decision is approved.
