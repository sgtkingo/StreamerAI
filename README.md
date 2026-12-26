<p align="center">
  <a href="https://sgtkingo.github.io/StreamerAI/"><img src="site/banner.jpg" width="100%" alt="StreamerAI — your home cinema, powered by your server" /></a>
</p>

<p align="center">
  <a href="https://github.com/sgtkingo/StreamerAI/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/sgtkingo/StreamerAI?color=e50914&label=release" /></a>
  <a href="https://github.com/sgtkingo/StreamerAI/actions/workflows/ci.yml"><img alt="Windows and Linux CI" src="https://github.com/sgtkingo/StreamerAI/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
  <a href="https://github.com/sgtkingo/StreamerAI/releases"><img alt="Release downloads" src="https://img.shields.io/github/downloads/sgtkingo/StreamerAI/total?color=595c66" /></a>
  <a href="LICENSE"><img alt="Apache License 2.0" src="https://img.shields.io/badge/license-Apache--2.0-2571ad" /></a>
  <a href="CONTRIBUTING.md"><img alt="Contributions welcome" src="https://img.shields.io/badge/contributions-welcome-25845b" /></a>
</p>

<h1 align="center">StreamerAI</h1>
<p align="center">
  Find a film by describing the evening you have in mind.<br />
  Run the library, profiles and player on your own home server.
</p>

<p align="center">
  <a href="https://sgtkingo.github.io/StreamerAI/">Website</a> ·
  <a href="https://github.com/sgtkingo/StreamerAI/releases/latest">Downloads</a> ·
  <a href="https://marketplace.streamer-ai.workers.dev/">Marketplace</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="#contributing">Contribute</a>
</p>

## What can I watch tonight?

> A quiet sci-fi film under two hours. Something like Arrival, but with a happier ending.

Type a request or use the microphone. StreamerAI uses local AI to interpret
the request, looks up titles and checks your connected sources. If the best
source disappears, the player can try another match. You supply your own
media and authorized provider accounts.

- **Discover by mood.** Refine the suggestions in conversation. Run [StreamerAI Inference](docs/INFERENCE.md) or Ollama and optional speech recognition on your home server.
- **Share a server.** Up to five profiles keep separate libraries, watch histories and playback preferences. Pick up on another paired device.
- **Bring your library.** Add local folders, connect TMDB for metadata and configure supported providers in Administration.
- **Choose where to connect.** Use the local network, set up private remote access with [Cloudflare One](docs/CLOUDFLARE_TUNNEL.md), or link [StreamerAI Cloud](docs/ACCOUNTS.md) for sync and encrypted backups.

## Get started

Choose one home server. It needs to be running while you watch.

| Where                   | What to use                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64 home server | Download the **combined Windows setup** from the [latest release](https://github.com/sgtkingo/StreamerAI/releases/latest). Select the server and optionally the desktop app. |
| Docker host             | Build from this repository using the [Compose instructions](#docker-compose).                                                                                                |
| Another Windows PC      | Choose the **Client** installer from the same release.                                                                                                                       |
| Android or Android TV   | Install the **Client APK**. See [client requirements](apps/client/README.md).                                                                                                |
| Browser                 | Open the home server's web address. Use HTTPS or localhost for microphone access.                                                                                            |

1. Open **/admin** on the home server. Create a household and an eight-digit Master PIN, or restore a backup with its original PIN.
2. In **Services**, connect your sources. In **Configuration → Agent**, enable **Voice search** to download the multilingual model once (about 190 MB).
3. Open the viewing app, select a profile and try a search. On another device, select the discovered server or enter its address, then approve pairing in Administration.

### Docker Compose

With Docker Compose and Node.js 24 installed, run the following from a new checkout.
Generate the encryption key only on the first installation.

```sh
git clone https://github.com/sgtkingo/StreamerAI.git
cd StreamerAI
node scripts/generate-master-key.mjs
node scripts/docker-up.mjs
```

The launcher checks NVIDIA access in a disposable container and selects the CUDA override when available. Use `--cpu` to skip GPU access or `--gpu` to require it. Choose the local model’s compute backend during household setup or in Administration → Agent.

Open [Administration](http://localhost:8080/admin) or the [viewing app](http://localhost:8080/).
For LAN discovery, set `STREAMERAI_ADVERTISE_URL` to an address other devices can reach.
For AI search, open **Configuration → Agent** and choose **Discover** to check the server or **Auto** to download and verify a local model. You can also keep an existing Ollama connection, use a custom server, or [connect an external agent](docs/AGENT_INTEGRATION.md).
See [Docker and runtime configuration](docs/DEVELOPMENT.md).

**Back up the Docker volume and keep a separate copy of
`.secrets/streamerai_master_key`.** Restoring the volume alone cannot recover
the encrypted provider credentials. Keep a separate backup of your media too.

## Interface language

StreamerAI supports Czech, English and German. The profile chooser and household administration use the first supported browser language and fall back to English. Their language selector remembers your choice in this browser for this server. Select a profile and open **Settings → Language** to save a separate preference for that viewer. Audio and subtitle preferences are independent.

The desktop connection window and Windows server tray follow the system language. On Android you can also use the system's per-app language setting where available. Provider metadata, third-party plugin descriptions and user-entered names stay in their original language.

## How it fits together

| Component                     | Responsibility                                                                     |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| [Home server](apps/server)    | Fastify API, SQLite, discovery, integrations, FFmpeg playback and household access |
| [Web app](apps/web)           | React interface for watching and administering the server                          |
| [Native clients](apps/client) | Discover and pair with the server on desktop and Android                           |
| [Shared packages](packages)   | Data contracts, database repositories and LAN discovery                            |
| [Optional cloud](apps/cloud)  | Cloudflare Worker and D1 for identity, synchronization and project reports         |

See [household architecture](docs/HOUSEHOLD_SERVER_CLIENT.md), [playback](docs/PLAYER.md),
[offline backups](docs/OFFLINE_BACKUP.md) and [cloud deployment](docs/CLOUD_AUTH.md).

## Contributing

Start with the [contribution guide](CONTRIBUTING.md) or
[browse open issues](https://github.com/sgtkingo/StreamerAI/issues).
Reproduction steps on a real TV, keyboard navigation fixes, documentation and tests all help.

For local development, install Node.js 24.7–25, pnpm 10.17.1, FFmpeg and FFprobe.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [the development app](http://localhost:5173). Vite proxies API requests
to port 4400. See the [development guide](docs/DEVELOPMENT.md) for configuration
and [CONTRIBUTING.md](CONTRIBUTING.md) for checks before opening a pull request.

## Support and privacy

- [Report a bug or suggest a feature](https://github.com/sgtkingo/StreamerAI/issues/new/choose). GitHub issues are public.
- In the app, **Report a bug** saves a copy in household administration. Official builds use a linked Cloud account to send reports to the project. Automatic publishing is the default on new installations. Descriptions and filtered diagnostics can become public. Screenshots stay on your server. [Publishing settings and forks](docs/BUG_REPORTS.md)
- For a suspected security issue, follow [private reporting instructions](SECURITY.md).

## License

StreamerAI source code is available under the [Apache License 2.0](LICENSE).
Third-party software, models and media retain their respective licenses.
