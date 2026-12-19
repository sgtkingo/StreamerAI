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
5. Bind the website to a user-entered home server origin in that browser.
   Open `/admin?tab=services&plugin=ID&version=VERSION&repo=official` for
   review. Resolve the exact offer locally. Require administrator consent
   before installation. Never accept a package URL, credential or key from
   the link. Verify invalid, stale and missing links.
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

The server always lists the services shipped with the app locally. To turn
on the remote official feed, set `STREAMERAI_MARKETPLACE_PUBLIC_KEY` to the
reviewed base64 SPKI DER public key, and optionally set
`STREAMERAI_MARKETPLACE_URL` to a different HTTPS catalog location. Only
the public key belongs on a household server. Additional sources are added
with their URL and public key in **Services → Marketplace → Manage repositories**.
The host must be a public DNS name over HTTPS. Refresh runs shortly after
server startup and daily. The owner can also refresh manually. Removing a
source requires uninstalling its packages first.

Open the public web catalog, choose **Set server**, and enter the base URL
of the Streamer web interface. Saving it on that device is optional.
The installation link opens the selected release in the owner's Services
page. A missing or stale catalog requires a refresh, and the owner must
review the source and permissions. A shipped service can open its own card
with `/admin?tab=services&bundle=webshare`. The home server supplies its
local version for setup or restore. Bundle links cannot select a download.
Cloud Sync opens Cloud settings directly.

### Offline verification across both repositories

From the Streamer root in PowerShell, with the reviewed Marketplace checkout
next to it and `docker compose build` completed, run the following check.
It uses the real publication generator with a temporary key, substitutes
local files for HTTPS, installs the package, restarts on a temporary SQLite
database, reads the timed captions through a playback grant, and uninstalls
the package. No production key or live account is required.

```powershell
$catalog = (Resolve-Path ../StreamerAI-Marketplace).Path
$smoke = (Resolve-Path scripts/distribution/marketplace-smoke.mjs).Path
docker run --rm --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m `
  -e NODE_ENV=test -e STREAMERAI_DATA_DIR=/tmp/streamer `
  --mount "type=bind,source=$catalog,target=/catalog,readonly" `
  --mount "type=bind,source=$smoke,target=/app/marketplace-smoke.mjs,readonly" `
  --entrypoint node streamer-ai-server:latest marketplace-smoke.mjs
```

### Verify the live deployment

Use the same isolated Docker command with network access by removing
`--network none`. Pass `-e STREAMERAI_MARKETPLACE_PUBLIC_KEY` before the
image name after setting the reviewed public pin in the shell. Append
`--live` after `marketplace-smoke.mjs`. Only forward the public pin.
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
