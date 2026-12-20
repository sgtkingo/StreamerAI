# StreamerAI Marketplace

Decision record and implementation order, 2026-12-19. Related work lives in
[modular services](MODULAR_SERVICES_PLAN.md) and the separate public
[marketplace repository](https://github.com/sgtkingo/StreamerAI-Marketplace).

1. Maintain one public catalog for official and community publishers. Include
   the publisher and author on every card. Mark Cloud Sync and Local folders
   and data as shipped with Streamer, Webshare and Hellspy as community.
   Keep AI providers outside the catalog.
2. Accept versioned packages through reviewed pull requests. Check schemas,
   unique IDs, publisher ownership and compatibility. Keep untrusted PR
   execution separate from release credentials. Store packages in GitHub
   Releases with versioned URLs and publish a signed `/v1/catalog.json` plus
   static website on Cloudflare Workers Static Assets. Keep this deployment
   independent of household accounts and D1.
3. Verify with a pinned Ed25519 public key on the server. Sign the JSON
   payload including revision, expiry, revoked versions, package size, digest
   and permissions. Keep the signing key separate from server release keys.
   Never assume trust on first download. Cache a verified snapshot for local
   browsing and preserve installed plugins during outages.
4. Support additional HTTPS repositories with owner-supplied public keys.
   Use local search. No cloud account, device list or installed inventory is
   needed for catalog browsing. Prevent a custom publisher from taking over
   official IDs or another source's installations.
5. Return the selection to the StreamerAI tab that opened the catalog.
   Resolve the exact offer locally. Require administrator consent before
   installation. Never accept a package URL, credential or key from a link.
   Verify invalid, stale and missing links.
6. Validate SDK → CLI → signed catalog → server → Installed in local tests.
   Before production rollout provision a signing key and Cloudflare deploy
   credentials, verify the release URLs and refresh schedule, and test
   recovery from key rotation, revoked versions and repository downtime.
   Publish only on explicit request. Consider optional ratings and statistics
   separately, after the static catalog has shipped.

## Deployment on 2026-12-19

The [public Marketplace](https://marketplace.streamer-ai.workers.dev/) launched
from revision `fb66438` with [Caption Check 1.0.0](https://github.com/sgtkingo/StreamerAI-Marketplace/releases/tag/caption-check-v1.0.0).
The GitHub workflow verifies package downloads before updating the signed
catalog on the generated `published` branch. It renews the signature each
Tuesday. The Cloudflare Worker verifies the feed before serving it. The
storefront is deployed separately with Wrangler until a dedicated deployment
token is configured. The SDK and CLI remain available from the source checkout.

The address-free storefront first went live as Cloudflare version
`2ac8094f-e4e6-4e67-851b-32cfe0980024`. Its static files combine the
`fb66438` catalog with `site/` and `scripts/build.js` from
[the media release](https://github.com/sgtkingo/StreamerAI-Marketplace/pull/1).
Publish the three-package storefront only after the release workflow has
verified all three assets and the public feed lists the matching digests.

The server always lists the services shipped with the app locally. To turn
on the remote official feed, set `STREAMERAI_MARKETPLACE_PUBLIC_KEY` to the
reviewed base64 SPKI DER public key, and optionally set
`STREAMERAI_MARKETPLACE_URL` to a different HTTPS catalog location. Only
the public key belongs on a household server. Additional sources are added
with their URL and public key in **Services → Marketplace → Manage repositories**.
The host must be a public DNS name over HTTPS. Refresh runs shortly after
server startup and daily. The owner can also refresh manually. Removing a
source requires uninstalling its packages first.

### Planned services and reservations

The public site lists work in progress in `catalog/planned.json`. Keep the IDs
and categories aligned with the planned integration descriptors in StreamerAI.
A link such as `/admin?tab=services&reserve=imdb` opens a review. Only the
household owner can confirm or cancel a reservation. The server stores it
locally with the official repository and its signing key. Changing the pinned
source invalidates prior reservations.

While reservations are pending, the server checks the official catalog every
15 minutes. A manual refresh also checks for releases. The first compatible
official package with the same ID and category goes through the normal
signature, withdrawal, version and package verification checks. Installation
and removal of the reservation share a single settings write. A failed
download leaves the reservation in place for another attempt. Network access
requires an explicit **Enable** review in **Installed**. Later updates need
owner approval. Removing an installed service does not reserve it again.

The current SDK supports downloadable metadata and subtitle services.
Search and sync integrations need a compatible server release. A matching
official bundle can fulfill a reservation when the upgraded server starts.
Keep the original ID and category when promoting a planned service.

The green time beside **Refresh catalog** records the last successful
official check on this server. Each repository retains its own timestamp.
**Update available** on a local Marketplace card and the **Updates** tab
use the same version comparison. The public website has no household inventory.

### Selecting a service without entering a server address

Choose **Services → Marketplace → Open public marketplace**. The public
site opens with the fragment `#streamer`. The two tabs exchange a readiness
message and bind the selection to the opening window. StreamerAI verifies
the exact marketplace origin, window and relative path. The catalog closes
after the app acknowledges the selection. No server address is saved or
passed in a query parameter. Review the source and permissions locally and
confirm installation. Refresh a stale or missing offer before retrying.

Direct visitors can use **Open on this computer** for
`http://localhost:8080`. On other devices use **Copy installation link**,
then **Services → Marketplace → Open installation link** in StreamerAI.
This also works if a browser blocks the popup or separates the two tabs.
The link contains only a relative path such as
`/admin?tab=services&plugin=caption-check&version=1.0.0&repo=official`.
Shipped services use a local selection such as
`/admin?tab=services&bundle=tmdb`. Cloud Sync opens Cloud settings directly.
Older clients need an update to receive a selection from another tab.

The optional **Network storage** cards use `bundle=ftp`, `bundle=ftps`,
`bundle=sftp` and `bundle=nas`. They require a server build with the trusted
storage drivers. The Marketplace only selects the service. Enter connection
details in the home server's Installed tab. See [storage setup](INTEGRATIONS.md#network-storage).

### Offline verification across both repositories

From the Streamer root in PowerShell, with the reviewed Marketplace checkout
next to it and `docker compose build` completed, run the following check.
It uses the real publication generator with a temporary key, substitutes
local files for HTTPS, installs all three packages, restarts on a temporary
SQLite database, reads the timed captions through a playback grant, checks
the media setup screens' API, disables the media services and uninstalls
the packages. No production key or live account is required.

```powershell
$catalog = (Resolve-Path ../StreamerAI-Marketplace).Path
$smoke = (Resolve-Path scripts/distribution/marketplace-smoke.mjs).Path
docker run --rm --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  -e NODE_ENV=test -e STREAMERAI_DATA_DIR=/tmp/streamer `
  --mount "type=image,source=streamer-ai-data-init:latest,target=/app/dist/media-drivers,readonly,image-subpath=media-drivers" `
  --mount "type=bind,source=$catalog,target=/catalog,readonly" `
  --mount "type=bind,source=$smoke,target=/app/marketplace-smoke.mjs,readonly" `
  --entrypoint node streamer-ai-server:latest marketplace-smoke.mjs --media
```

### Verify the live deployment

Use the same isolated Docker command with network access by removing
`--network none`. Pass `-e STREAMERAI_MARKETPLACE_PUBLIC_KEY` before the
image name after setting the reviewed public pin in the shell. Append
`--live` after `--media` once the signed feed lists both media packages.
Omit `--media` to check only Caption Check. Only forward the public pin.
This tests the Cloudflare endpoint, the GitHub asset redirect and the
package digest against the reviewed checkout. The restart and playback
steps reject any further network requests. The production household and
its installed services are untouched.

### Release gates

Follow `docs/OPERATIONS.md` in the Marketplace checkout to provision
signing, protected publication and Cloudflare. Confirm the production public
key out of band. Validate the first release and GitHub asset redirect against
a staging household before enabling the official feed by default. A fresh
catalog is needed for new downloads. Outages do not remove installed versions.
Use `docs/COMMUNITY.md` in that checkout to export an independent static feed.
