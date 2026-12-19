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
