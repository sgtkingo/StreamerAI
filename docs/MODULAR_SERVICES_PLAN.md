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

- Steps 1–5 have a working v1 path. See the [CLI guide](../packages/cli/README.md)
  and [SDK contract](../packages/sdk/README.md). Community authors can build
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
- With the official signing key configured, Webshare and Hellspy are
  separately versioned community packages. They select one of two trusted
  [media drivers](../apps/server/src/media-drivers/index.ts). Each installed
  version retains its signed catalog proof for offline verification. Only
  the official repository can supply these reserved IDs. See the
  [media protocol limits](../packages/sdk/README.md#media-packages).
- Compose mounts the drivers read-only from the matching data-init image.
  Use a Docker Engine and Compose that support image mounts with a subpath.
  A standalone server image without the mount still starts and omits the
  drivers. Native builds include the compiled drivers. Servers without an
  official key retain the legacy bundles until adoption. A previously
  adopted service can never be re-enabled by removing the signing key.
- Already connected profiles keep working until the owner accepts the
  package. Credentials stay in the same local vault. Disabling or revoking a
  package cancels provider operations and invalidates playback tickets.
  Uninstalling disconnects all profiles automatically. Local folders and Cloud Sync
  stay installed. TMDB remains a removable shipped service.
- FTP, explicit FTPS, SFTP and NAS over SMB are optional official services.
  Their trusted drivers ship with the host and require an explicit install.
  Network access starts only when the owner connects a folder. The service
  uses a local vault and the playback broker. See [network storage](INTEGRATIONS.md#network-storage).
- Further work includes additional media protocols, generic credential setup,
  search and enrichment, and new sync implementations. Executable
  extensions require a sandbox and resource limits.
