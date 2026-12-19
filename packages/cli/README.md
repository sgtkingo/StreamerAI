# StreamerAI service CLI

Use Node 24.7 or later with the workspace dependencies installed (`pnpm install --frozen-lockfile`).
The CLI uses [@streamer-ai/sdk](../sdk/README.md). It works directly from
a checkout, without an npm account, deployment credentials or a running server.

## Start with an offline subtitle pack

Run from the root of your StreamerAI checkout. This PowerShell example keeps
the project under the ignored `tmp` directory and prepares a local contribution.

```powershell
$cli = (Resolve-Path packages/cli/src/cli.mjs).Path
New-Item -ItemType Directory -Force tmp | Out-Null
Set-Location tmp
node $cli create river-captions --author "River Studio"
Set-Location river-captions
node $cli validate
node $cli test
node $cli build
node $cli publish
```

For Bash or zsh, start with `cli="$PWD/packages/cli/src/cli.mjs"`, run
`mkdir -p tmp && cd tmp` and use `node "$cli"` for each command.

Edit the version, name and description in `manifest.json`. Replace the
example in `adapter.json` with captions you have permission to share.
Set season and episode together for a series. Use the actual release name.

| Command       | Result                                                                                               |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `create <id>` | Creates a new directory with a manifest and an English SRT sample for an original short film.        |
| `validate`    | Checks JSON, SDK compatibility, fields and permissions.                                              |
| `test`        | Also checks package serialization, byte size and at least one timed cue with text per offline track. |
| `build`       | Runs the local checks, writes `dist/<id>-<version>.streamer.json` and prints its SHA-256 digest.     |
| `dev`         | Rebuilds when either input changes. Stop with Ctrl+C or pass `--once` for one run.                   |
| `publish`     | Prepares `dist/contribution/plugins/community/<id>.streamer.json` for review.                        |

## Serve metadata or captions over HTTPS

Supply a public endpoint you control. Choose `subtitle` for an external
caption service or `metadata` for title lookup.

```sh
node "$cli" create river-db --category metadata --endpoint https://service.example/v1 --author "River Studio"
cd river-db
node "$cli" test
```

The example creates a standalone `worker.mjs` you can adapt and deploy with
`manifest.json` on your own infrastructure. The starter handles the film
_River_ (2026) in memory. Change the sample data and replace its health check
when you add upstream dependencies. The CLI packages only `manifest.json`
and `adapter.json` and does not execute project code or contact the endpoint.

The server sends a JSON POST with `schemaVersion: 1`, `operation`, `request`
and `locale`. Return the normalized operation result as JSON. Keep the provider
ID and connector version consistent with the manifest in every reference
and provenance record. See [provider contracts](../contracts/src/providers.ts)
and the [shared health schema](../contracts/src/provider-common.ts).
Only use the exact origin declared in the manifest. Credentials, query strings
and redirects are unsupported.

Send the generated `health.request.json` to your own endpoint with a JSON
client. Save its response and run `node "$cli" test --health-response health.json`
to check for a healthy result matching the package version.

## Maintain a media package

The IDs `webshare` and `hellspy` are reserved for the two
[host media protocols](../sdk/README.md#media-packages). To check an update,
save the package's `manifest` and `adapter` as `manifest.json` and
`adapter.json` in a working directory. Run `validate`, `test` and `build`
there. The CLI only scaffolds subtitle and metadata services. Media packages
are accepted as community contributions to the main catalog only.

## Submit a community package

Choose a unique ID and set a public author name. Review the generated files.
For a local checkout of [StreamerAI-Marketplace](https://github.com/sgtkingo/StreamerAI-Marketplace)
use the following command.

```sh
node "$cli" publish --marketplace /path/to/StreamerAI-Marketplace
```

This writes only the community package under `plugins/community` in the
specified checkout. For an update, increment the version in the manifest,
review the previous package and add `--update`. The ID and category must
stay unchanged. Check the diff, run marketplace validation and open a pull
request with a link to the source, release tag, license, privacy notes,
permission changes and testing instructions. The CLI never commits, pushes,
uploads, signs or publishes a release.
