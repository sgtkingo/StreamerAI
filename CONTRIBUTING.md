# Contributing to StreamerAI

Small, focused changes are easiest to review. A bug reproduction, a documentation
fix or testing on a device you own is a good place to start.

## Before you code

1. Search [existing issues](https://github.com/sgtkingo/StreamerAI/issues). For a larger change, describe the user problem and proposed behavior first.
2. Fork the repository, clone your fork and create a branch from the latest `main`.
3. Keep private data out of examples. Use fictional titles, mock accounts and temporary databases. Send security findings through [private reporting](SECURITY.md).

## Run the application

Install Node.js 24.7 or later (below 26), pnpm 10.17.1, FFmpeg and FFprobe.
The exact Node version used in CI is in [.node-version](.node-version).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://localhost:5173>. Vite forwards API calls to the Fastify server
on port 4400. Set provider credentials through guided setup. For local voice
search, run `pnpm speech:runtime` before enabling the model. Linux builds need
Git, CMake, Make and a C++ compiler. [Development guide](docs/DEVELOPMENT.md)

For a website-only change, serve `site/` with a static HTTP server. Check a narrow
screen, keyboard navigation and reduced motion. Keep asset URLs relative so the
page also works at `/StreamerAI/`.

## Make a change

- Start in [apps/web](apps/web) for the UI, [apps/server](apps/server) for server behavior or [apps/client](apps/client) for device discovery and pairing.
- Update shared [contracts](packages/contracts) when a request or response changes. Consider households upgrading from an earlier release.
- Keep provider requests and credentials on the server. Use mocks for external services in tests.
- Where a regression is easy to miss, add a test that demonstrates the failing behavior. Run the relevant package first, for example `pnpm --filter @streamer-ai/web test`.

## Submit a pull request

Run the workspace checks used by CI for application changes.

```sh
pnpm check
pnpm distribution:test
```

Describe the user-visible change, link related issues and list the checks you ran.
Include before and after screenshots for visual changes with personal details
removed. Document any untested platforms. For user-facing changes, add a short
entry under **Unreleased** in [RELEASE_NOTES.md](RELEASE_NOTES.md).

Leave version numbers, tags and release markers in commit subjects to maintainers.
The [release workflow](docs/RELEASING.md) interprets those markers on pushes to main.

Discuss code and behavior respectfully. Ask for clarification when a report is
ambiguous and give contributors time to reply. Please follow the
[community guidelines](CODE_OF_CONDUCT.md).

## License

StreamerAI uses the [Apache License 2.0](LICENSE). Section 5 covers submissions
to this project. Include the source and license for any third-party material
you contribute.
