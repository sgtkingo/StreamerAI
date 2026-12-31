# Bug reports

The server saves the report and optional screenshot in the household inbox.
New installations default to automatic publishing. Change **Administration →
Reports and bugs → Publishing mode** to review reports before publication.
Existing review preferences remain in effect. The reporter sees whether the
issue was published. If delivery fails, the owner can retry **Publish to GitHub**
from the inbox. Transient failures are retried up to three times, respecting
`Retry-After` and resuming pending retries after a server restart. Selecting
review mode cancels pending automatic retries. Screenshots remain on the household server.

## Official server packages

GitHub Actions builds from `sgtkingo/StreamerAI` include the public repository
name in the server manifest. A household linked to StreamerAI Cloud can
publish to the original repository without setting up a GitHub token. The
server submits reports to the StreamerAI Worker using its household device
credential. The Worker authenticates the device, limits submissions per
account (10 new reports per hour, separate limits for retries and closures),
and stores the issue reference for retries and closure. The
household owner signs in under **Administration → Cloud management**.
Reports saved before sign-in can be published from the reports inbox.

The project maintainer keeps the shared GitHub token in the Worker secret
store. Anyone running the server package controls its process and can read a
token it decrypts locally, including if the package ships only encrypted bytes.

Before enabling this in production, apply the D1 migration
`0012_report_issues.sql` using the regular cloud migration process. In
`apps/cloud`, use `pnpm exec wrangler secret put STREAMERAI_ISSUES_PAT` to
supply an Issues read/write token restricted to the official repository.
Deploy the Worker with the migration in place. A disconnected household
can keep reports local or configure its own repository.

## Forks and custom servers

Fork builds default to saving reports locally. To publish issues, set
`STREAMERAI_GITHUB_REPO=owner/repository` and your own
`STREAMERAI_ISSUES_PAT` in the server's `.env` or service environment. Use a
fine-grained token with Issues read/write for that repository only. Restart the
service. Local credentials also take precedence on an official installation.
Keep tokens out of source control, published packages, container images, and
browser code.
