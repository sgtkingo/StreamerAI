# Bug reports

The server saves the report and optional screenshot in the household inbox.
New installations default to automatic publishing. Change **Administration →
Reports and bugs → Publishing mode** to review reports before publication.
Existing review preferences remain in effect. The reporter sees whether the
issue was published. If delivery fails, the owner can retry **Publish to GitHub**
from the inbox. Screenshots remain on the household server.

## Official server packages

The runtime builder sets the public repository in the packaged server manifest
when GitHub Actions builds `sgtkingo/StreamerAI`. A linked household uses its
cloud device credential to submit reports through the StreamerAI Worker.
The Worker authenticates the device, limits submissions per account and
stores a reference to each issue so retries and closure stay with that account.
The GitHub token lives only in the Worker secret store.

Before enabling this in production, apply the D1 migration
`0012_report_issues.sql` using the regular cloud migration process. In
`apps/cloud`, use `pnpm exec wrangler secret put STREAMERAI_ISSUES_PAT` to
supply an Issues read/write token restricted to the official repository.
Deploy the Worker with the migration in place. A disconnected household
can keep reports local or configure its own repository.

## Custom servers

Set `STREAMERAI_GITHUB_REPO=owner/repository` and
`STREAMERAI_ISSUES_PAT` in the server environment. Use a fine-grained token
with Issues read/write for that repository only. Restart the service.
The server uses the local configuration first. Keep tokens out of published
packages, container images and browser code.
