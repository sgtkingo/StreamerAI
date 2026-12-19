# Modular services

Decision record and implementation order, 2026-12-19. See also the
[marketplace plan](MARKETPLACE_PLAN.md) and [connector contract](INTEGRATIONS.md).

## Boundaries

- The home server owns installation. All profiles use the same installed
  versions. Keep profiles, identity, encrypted storage, library, history, media
  proxy, backups and every `AgentProvider` in the application.
- Ship Cloud Sync and Local folders and data with the app, even offline.
  Their presence grants no cloud consent or folder access. Allow the owner to
  disconnect them. Keep encryption, local path policy and account recovery in
  core. Preserve the existing IDs and setup screens.
- TMDB is official. Webshare and Hellspy are community services. Publisher,
  distribution method and enabled state are separate attributes. A third
  party cannot claim an existing ID or obtain built-in privileges via a label.
- Keep credentials, playback tickets and local paths on the server. Impose
  request and response budgets. No downloaded JavaScript, npm install scripts,
  shell commands or third-party UI in the server or admin origin.

## Work sequence

1. Define v1 package and catalog schemas and SDK. Supply a CLI for scaffolding,
   developing, testing, building and preparing a contribution. Verify
   round trips, rejected capabilities, unknown fields and signatures.
2. Implement owner-only installation with signed repository snapshots,
   durable version and permission tracking, verification before activation,
   revocation, disable, rollback and uninstall. Exercise replay, corruption,
   outages, conflicting IDs and concurrent changes.
3. Use declarative subtitle packs and a restricted HTTPS JSON protocol for
   community services. Authors can implement their own remote adapters in any
   language. Project validated results onto the existing provider interfaces.
   Confirm new installations are visible without restarting and disabled
   versions stop receiving requests. Verify with a real subtitle search.
4. Preserve Installed and add Marketplace and Updates. Validate explicit
   owner confirmation, publisher, origin permissions, failure and retry.
5. Extract existing provider-specific operations (especially Webshare download,
   subtitle discovery and ticket renewal) behind capabilities. Migrate
   connection forms and credential references without exposing secrets or
   losing existing registrations. Keep the current implementations working
   until equivalent packages pass playback, recovery and migration tests.
6. Expand to additional families only with a reviewed permission contract.
   A future general-purpose local extension runtime needs OS isolation and
   resource budgets across all supported platforms before use.

## Verification

For each step run focused tests, review the final diff twice and commit only
the relevant files. Build Docker images for integrated milestones and verify
the packaged runtime without replacing running services. Check that offline
startup, existing service connections and disconnected deployments still work.
Record completed scope and any remaining release gates here.

## Implementation checkpoint

- Steps 1–4 have a working v1 path. See the [CLI guide](../packages/cli/README.md)
  and [SDK contract](../packages/sdk/README.md). Supported packages are
  offline SRT/VTT packs and remote HTTPS subtitle or metadata providers.
  The remote adapter receives whitelisted inputs for its operation, locale
  and the contract version. A credential grant, local file access, third-party
  scripts, direct media URLs and remote artwork are outside this version.
- The home server verifies signed catalogs, prevents revision rollback, and
  stores reviewed releases and one previous version in SQLite. Updates
  require owner confirmation. Disabling a version aborts its active calls.
  Revocation is sticky for the configured repository and prevents rollback
  to the withdrawn version. Budget limits are 1 MiB per package, eight
  additional repositories and 32 installed external packages.
- Webshare and Hellspy have trusted server factories in
  [bundled-media-services.ts](../apps/server/src/integrations/bundled-media-services.ts).
  Direct Search and offline storage use registered download capabilities.
  Shipped services remain installed on upgrade. Disconnect TMDB, Webshare or
  Hellspy to remove them locally. Their distribution files stay in the
  server image, allowing offline reinstallation. Local folders and Cloud Sync
  stay installed. Users still control their connections and data access.
- Remaining work in step 5 includes separately released media implementations,
  generic credential setup and migrations. Step 6 requires an enforceable
  network and playback boundary before accepting third-party media sources.
  The SDK reserves the media category, but v1 publishing and installation
  intentionally exclude external media packages. Search/enrichment, new
  sync implementations and executable extensions remain future work.
