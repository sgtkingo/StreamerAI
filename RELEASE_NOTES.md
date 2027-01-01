# StreamerAI release notes

Write upcoming changes under **Unreleased**. A commit to `main` whose subject
(first line) contains `(major)`, `(minor)` or `(patch)` releases them: the
section moves under the new version and is copied into the GitHub release.

## Unreleased

_Nothing yet._

## v0.33.6 (2027-01-01)

### Added

- Adjust subtitle size and color directly in the player and choose playback
  speeds from 0.5× to 2× in 0.5× steps.
- Set how many consecutive episodes to watch before StreamerAI asks whether
  you are still watching. The default is five. Change or disable the check
  during onboarding or in profile settings.
- Outside playback, press Escape to confirm exit or Backspace to go back in
  the desktop app. The web viewer offers a restart if the browser blocks
  closing the tab after shutdown.

### Changed

- Profile settings save automatically while you stay on the page.
- Search from the magnifying glass beside subtitle settings. It animates
  during lookup and shows a red cross when no matches are found. Search
  stays out of the loading screen.
- Local subtitles share the media library's default folder. Disconnecting
  the source preserves its folder settings.

## v0.33.5 (2026-12-31)

### Added

- Choose automatic subtitle lookup for the whole household during server setup.
- Search for subtitles from the player with the magnifying glass. It animates
  during lookup, and each result shows a five-star rating for how closely it
  matches the video.

### Changed

- Opening the subtitle menu no longer starts a manual search. You can browse
  results without changing the selected track or interrupting playback.
- Manage local subtitle folders on the Local files card. The shared automatic
  lookup switch now appears below the subtitle sources.

## v0.33.3 (2026-12-31)

### Added

- Translate completed AI-generated subtitles from the player, or enable
  automatic translation during transcription using each title's language preferences.
- Manage subtitle lookup for the whole server. Local files are a separate
  subtitle source, and Marketplace is available during setup.
- Select local Codex and Claude executables from the paired desktop client.
  Windows users can remember and revoke location permission for their home server.

### Changed

- Redesigned first-run setup and the Windows installer. Local administration
  opens in the desktop client first when available.
- Local Agent keeps its verified compute device after automatic setup, even
  when available GPU memory changes. Choose installed Ollama models in Settings.
- Translation tools and dictionaries default to enabled in manual mode.

### Fixed

- Detect local port conflicts and remember custom server ports on Windows and
  Linux. Windows registers the server for removal before HTTPS checks finish.
- Improved issue publishing and retries in official builds.
- Installing Webshare no longer installs Hellspy alongside it.

## v0.33.0 (2026-12-27)

### Added

- Find named movie collections and film lists across quick, balanced and deep
  searches. Discovery can use catalog collections and film credits to resolve
  matching titles.

## v0.32.0 (2026-12-27)

### Added

- Set up AI subtitle translation and optional Whisper transcription during
  household onboarding.
- Quit the desktop or Android client directly from the server selection screen.

### Fixed

- Keep full-screen controls accessible while translating subtitles on narrow
  screens.
- Start the web app on HTTP local-network servers where secure browser APIs
  are unavailable.

## v0.31.0 (2026-12-27)

### Added

- Update or remove the Faster-whisper subtitle transcription model from
  settings, with confirmation before either action.
- Enable local weather during profile setup. The desktop app can remember
  microphone permission separately for each server.

## v0.30.0 (2026-12-26)

### Added

- Use StreamerAI in Czech, English or German across the client and server
  administration. Desktop and Android clients follow the system language;
  Android also supports per-app language settings where available.
- Choose quick, balanced or deep discovery, answer follow-up questions and
  keep search context when refining a request.
- Improve AI subtitles with a browsable offline movie glossary, your own CSV
  dictionary and optional title context. The global agent can translate
  subtitles automatically or on request.
- Resume unfinished AI translations and reuse completed SRT files on later
  viewings. Your provider may charge for translating the full subtitle track
  even if you only watch a few seconds.
- Save generated subtitles per source and audio track, reuse them later or
  regenerate them. The player shows subtitle origins and processing status.
- Choose automatic, CPU or GPU inference during setup and review accelerator
  availability and memory use.

### Improved

- Search for preferred subtitles automatically and adjust player volume with
  the mouse wheel. Speech model setup now supports updates and removal.
- WARP pairing and reconnection preserve connection choices and give clearer
  setup guidance. Playback recovery and automatic issue reporting are more
  resilient to temporary failures.

## v0.29.2 (2026-12-25)

### Fixed

- Resume interrupted playback and avoid marking movies or episodes as complete
  when a stream ends early.
- Preserve audio timing when playback starts late or has gaps in fragmented MP4.
- Default new subtitle translation settings to the global agent.

## v0.29.1 (2026-12-22)

### Added

- Find missing subtitles in your preferred languages with the Webshare
  Subtitles and OpenSubtitles add-ons. Webshare subtitle lookup works
  independently of the Webshare streaming add-on.
- Translate existing text subtitles with a dedicated Ollama model or the
  global agent. Use the yellow bolt in the player's Subtitles menu. Only
  dedicated Ollama supports automatic translation.
- When no subtitles are available, use the teal bolt to generate captions
  locally from audio. Enable faster-whisper once in Agents for all devices.

### Improved

- Installed add-ons appear in their own groups. Add More opens the relevant
  Marketplace category.
- Profiles resume the latest unfinished episode even after a short watch.

## v0.28.1 (2026-12-20)

### Improved

- Profile and household settings now explain what each option does, who it
  affects and what to try when something goes wrong.
- Agent settings explain how the sleep timer affects memory use, what gets
  sent to Wikipedia and how to use a model with its own instructions.
- Device pairing explains which code to enter on each screen. Backup guidance
  makes it clearer that older backups still need their original Master PIN.

### Fixed

- The cloud backup status now shows a check mark when your backup is up to date.

## v0.28.0 (2026-12-20)

### Added

- Choose **Auto** in the setup guide or **Configuration → Agent** to set up
  a local agent. StreamerAI checks server memory and GPU availability, picks
  Mini (2B), Optimal (4B) or Large (8B), then tests the model before activating
  it. Auto tries llama.cpp first, then Ollama and a configured custom endpoint.
- Use an installed, signed-in Codex or Claude Code CLI as an external agent.
  CLI Auto checks the available models and tests the recommended choice.
- Reserve upcoming official services in Marketplace. The server checks for
  the first compatible release and verifies it before installation. You can
  cancel a reservation before the service arrives.

### Improved

- Agent setup and voice search show the required downloads and their size
  before asking for approval. Ollama sizes are estimates. Declining stops
  setup and keeps your current agent.
- **Discover** groups installed models by provider and shows the recommended
  model family. Open **Settings** to adjust the automatic selection.
  **Save agent preference** now saves the sleep timer too.
- Manage search and playback rules under **Harness**. Turning off
  **Using our harness** pauses those rules and preserves your preferences.
- Marketplace shows available updates, the last catalog check and a purple
  **Official** badge. Removing a connected service asks for confirmation,
  disconnects its accounts and clears their saved credentials.

## v0.27.0 (2026-12-19)

### Added

- Manage services in **Administration → Services**. Browse bundled services
  and signed Marketplace catalogs, review permissions and install or remove
  add-ons. Bundled services work offline. Remote catalogs require a trusted
  public key on the server.
- Search and play files from FTP, FTPS, SFTP and SMB shares with read-only
  access. Docker Compose includes rclone. For a native server, install
  rclone 1.76.1 on the server's PATH or set `STREAMERAI_RCLONE_PATH`.
- Choose how long a local model stays loaded after a request under
  **Services → Installed → AI agent → Local Agent**. The default is
  15 minutes for both StreamerAI Inference and Ollama.

### Improved

- Follow-ups like “show me the second one” use the order of the cards on
  screen. When you select a known title, StreamerAI checks its original
  catalog directly. You can also correct the year, switch between a film
  and a series, or ask for a sequel.

### Fixed

- Windows, Android and browser clients reload after activating a web update.
  If saving, activation or reloading stalls, the app unlocks and offers a retry
  with an explanation of the failed step.

## v0.26.0 (2026-12-18)

### Added

- Prepare a GGUF model in Administration and run it on the server with
  StreamerAI Inference. Existing Ollama and external connections remain available.
- Compare local models on the same discovery and playback examples with
  `pnpm benchmark`, including latency, memory and per-case changes.

### Changed

- One performance setting now controls seasonal and weather animations in setup
  and profile settings. Search, agent activity, downloads and update progress
  stay animated even when the device requests reduced motion.

## v0.25.0 (2026-12-17)

### Added

- Open Cloudflare One Agent from a QR invitation or six-digit code on
  iPhone, iPad and Android. When the owner shares a team name, the link
  prefills it. The pairing page also links to the App Store or Google Play.
- Check local Cloudflare tunnel connectors and verify the HTTPS gateway
  in Administration. The server checks refresh every 30 seconds and appear
  separately from the WARP status of the current device.

### Improved

- Review a suggested team from the server or import it from Cloudflare One
  on Windows or Linux. Save the team to use it in invitations and the
  device setup guide.
- Show a moving indicator while an update is installing or its download size
  is unknown.

## v0.24.0 (2026-12-17)

### Added

- Share an optional Cloudflare Zero Trust team name with WARP invitations.
  Android, Windows and Linux guide new devices through installation, sign-in
  and a check of the private server.
- Scan a pairing QR directly in the Android app or enter the six-digit
  server code without camera access.
- The Android client has a new launcher icon, a two-column layout for wider
  screens and a separate pairing guide. Open the info button for updates.

### Improved

- Identical local files and saved downloads share one source row per movie or
  episode. The server verifies their contents and keeps every copy on disk.

## v0.23.0 (2026-12-17)

### Added

- Open **Administration → Services → AI agent → Harness** to control search
  filters, Wikipedia, a second attempt at title suggestions and AI selection
  of a replacement source. **Restore defaults** turns all four options on.
- **Wikipedia search is on by default for all profiles.** For plot descriptions
  and new releases, the server may send English keywords, including names and
  years, to English Wikipedia. Turn off **Search Wikipedia** to keep this step
  disabled for the household.
- Choose **Audio & subtitles** next to the close button in movie or series details.
  Each profile can keep its own choices or use profile defaults.

### Improved

- Deep search understands date ranges, excluded genres, people and requests
  for titles similar to a favorite. Quick search still works without AI.
- AI source selection checks individual file names, episode numbers and film
  years before choosing a match.
- Source lists follow your service order in both Auto and By Order. A saved
  copy and its original appear together, with deletion on the local copy.
- Episode selection favors a matching series name over higher resolution from
  a similarly named series.
- Find **Report a bug** next to the theme selector on the profile chooser.

## v0.22.0 (2026-12-16)

### Added

- Turn on **Use WARP for auto-connect** to share the server's private address.
  Devices that scan the QR code or enter the six-digit code see when they need
  to connect through the Cloudflare One app (WARP).

### Improved

- Open **Administration → Device access → Connection** to share a code, approve
  a device and control whether nearby clients can discover the server.
- Check the WARP connection on the current device separately from the server's
  auto-connect setting.
- Server updates show activity while the download size is unknown.

### Removed

- Public Cloudflare Access connections are no longer supported. Before upgrading,
  [set up private WARP access](https://github.com/sgtkingo/StreamerAI/blob/v0.22.0/docs/CLOUDFLARE_TUNNEL.md) or plan to connect
  over the local network.

## v0.21.0 (2026-12-16)

### Added

- Share a Cloud connection link, QR code or six-digit code to start pairing a
  device with a home server. The household owner still approves the device
  locally.
- Disconnect the current device from the profile chooser. The app asks for
  confirmation before removing the pairing.

### Improved

- Manage download storage separately from folders scanned for local media.
  StreamerAI can prioritize titles already downloaded to the home server.

### Fixed

- Rain, snow, storms and seasonal effects resume after pausing. Fog and clouds
  move when theme animations are enabled.
- Appearance settings can allow theme motion on devices that request reduced
  motion. The performance option pauses theme effects only.

## v0.20.6 (2026-12-15)

- Explain Cloud sign-in for sending bug reports to the StreamerAI project and link household owners to Cloud settings.

## v0.20.5 (2026-12-15)

### Fixed

- Server discovery prefers the local network and paired address, checks the
  identity of alternative addresses and offers recovery steps when offline.
- Owners can browse folders on the server, see download locations, track
  update progress and confirm that an installation is up to date.
- Weather animations slow down on busy devices and resume at full speed
  when load drops. Theme optimization only affects theme effects.

### Added

- Open server selection and bug reporting from the profile chooser. Paste
  screenshots into reports. New reports default to GitHub publishing with
  a local copy in administration. Existing review preferences are retained.
- Configuration → Connection contains private WARP setup. The Windows client
  offers a verified Cloudflare One installer and optional team sign-in.

## v0.20.4 (2026-12-13)

The Services guide now walks owners through private Cloudflare One (WARP)
setup and provides a copyable HTTPS address and device connection link.
Existing public Cloudflare Access settings remain available for migration.

## v0.20.3 (2026-12-13)

### Fixed

- Keep audio and video in sync when resuming or seeking in a transcoded
  stream, especially at low frame rates.
- Desktop and Android clients now explain how to check the server address,
  VPN and Cloudflare One (WARP) when a private server cannot be reached.
  The desktop client stops automatic retries if certificate verification
  fails during server discovery.

## v0.20.2 (2026-12-09)

### Fixed

- On Windows, wait for the server to finish closing SQLite before backing up
  for an update. Restart the previous version if the update cannot prepare a
  backup.

## v0.20.1 (2026-12-08)

### Fixed

- StreamerAI reconnects to the saved home server after a network or Cloudflare
  Tunnel outage. Connection messages show the retry state and explain when
  Cloudflare One Client needs attention.

## v0.20.0 (2026-12-08)

### Improved

- Browse using cached source availability. Play validates sources on demand and
  falls back to the next candidate when necessary.
- If a manually selected source fails, AI can choose a replacement and the app
  tells you which selection method it used.
- Series prepare the first episode or the next episode after playback. Favorite
  saves the preference immediately, and search reuses recent provider results.

## v0.19.0 (2026-12-06)

### New

- Enable a faster seasonal theme with a static background and fewer decorative
  effects in Appearance settings.
- Source previews show the provider's like and dislike counts when available.

## v0.18.1 (2026-12-06)

### Fixed

- The desktop client opens server selection in fullscreen on Windows and Linux.

## v0.18.0 (2026-12-06)

### New

- Report a bug with a description, recent diagnostics, and an optional screenshot.
- Review and resolve reports in the administrator inbox or publish them to
  GitHub manually or automatically.

### Fixed

- Docker Compose passes the GitHub reporting settings to the server and accepts
  screenshot uploads up to the application limit.

## v0.17.1 (2026-12-03)

### Improved

- Cloudflare Tunnel setup now provides a guided DNS, tunnel, Access application,
  route and device connection workflow with clearer settings and copy actions.

### Fixed

- Ollama onboarding selects a reasoning level supported by the installed model
  and refreshes the agent settings after activation.

## v0.17.0 (2026-12-03)

### New

- **Cloudflare Tunnel:** configure a Cloudflare Access hostname in Services,
  connect remote devices through Cloudflare One Client and pair them with the
  household. Access assertions are verified before granting server access.
- The remote access guide also covers private Cloudflare routes for playback.

## v0.16.5 (2026-11-30)

### Fixed

- Direct searches such as `The Matrix (1999)` look up the title and release
  year separately and use an exact catalog match before asking the agent for
  recommendations.

## v0.16.4 (2026-11-29)

### Fixed

- The desktop client keeps its active connection when a new server returns an
  error page or fails to load, and waits for Windows to obtain an approximate
  location before reporting that location is unavailable.
- Ollama setup checks the model before switching away from the current agent
  and refreshes available models when the Ollama connection changes.
- The Windows server tray stays responsive while services start or stop and can
  be reopened from the Start menu.

## v0.16.3 (2026-11-29)

### Fixed

- The desktop client keeps its previous server connection if switching to a new
  server fails.
- Local agent activation reports Ollama setup errors, refreshes discovery and
  selects an installed model when the previously configured model is missing.
- The Windows server tray reports partially running services and allows them to
  be started, stopped or restarted.

## v0.16.2 (2026-11-29)

### New

- **Windows server tray:** open, start, stop or restart the server from the
  notification area and choose whether it starts with Windows. Existing
  installations need the new Windows Setup to install the tray manager.
- Windows and Linux desktop clients open full screen and provide server selection
  and an exit button in the profile menu.

### Fixed

- Local agent selection, reasoning controls and Ollama activation now follow the
  selected local provider without requiring an external API key.
- Windows desktop location detection uses Windows location services and explains
  when system permission is denied.
- The desktop client no longer leaves the server selection window open after
  closing the application.
- Android builds use a Gradle version compatible with the Android plugin.

## v0.16.1 (2026-11-29)

### New

- **Windows server tray:** open, start, stop or restart the server from the
  notification area and choose whether it starts with Windows. Existing
  installations need the new Windows Setup to install the tray manager.
- Windows and Linux desktop clients open full screen and provide server selection
  and an exit button in the profile menu.

### Fixed

- Local agent selection, reasoning controls and Ollama activation now follow the
  selected local provider without requiring an external API key.
- Windows desktop location detection uses Windows location services and explains
  when system permission is denied.
- The desktop client no longer leaves the server selection window open after
  closing the application.
- Android release builds verify Gradle 9.7.1 against its official checksum.

## v0.16.0 (2026-11-29)

### New

- **Windows server tray:** open, start, stop or restart the server from the
  notification area and choose whether it starts with Windows. Existing
  installations need the new Windows Setup to install the tray manager.
- Windows and Linux desktop clients open full screen and provide server selection
  and an exit button in the profile menu.

### Fixed

- Local agent selection, reasoning controls and Ollama activation now follow the
  selected local provider without requiring an external API key.
- Windows desktop location detection uses Windows location services and explains
  when system permission is denied.
- The desktop client no longer leaves the server selection window open after
  closing the application.

## v0.15.0 (2026-11-29)

### New

- **Local voice search:** click the microphone beside Enter, speak a query and
  pause to search automatically. Your home server transcribes the audio locally
  using whisper.cpp; recordings are deleted after transcription. The household
  owner enables the multilingual model once in Administration → Services.
- Voice search shows live microphone levels while listening and an animated
  transcription indicator. Speech model downloads show progress, speed and time
  remaining.
- Windows and Android clients support microphone permission for the selected
  home server. Server installers and Docker include the speech runtime.

## v0.14.0 (2026-11-22)

### Improved

- **Cloud connection:** connect an existing local household to cloud management
  from administration without manually configuring the cloud service address.
  Pairing preserves the household, profiles and Master PIN.
- The profile chooser now links directly to household administration.

## v0.13.1 (2026-11-22)

### Improved

- **Real file details from Webshare:** resolution, video codec, length and
  every audio track (language, codec, channels) now come from what Webshare
  measured on the file instead of being guessed from its name. A widescreen
  1920×816 release counts as 1080p, and a Czech dub is found even when the
  name does not mention it.
- Source choice for titles and episodes ranks by these real audio languages and
  resolutions, so the preferred dub wins more reliably.
- **Fast search** fills the Video and Audio columns with the measured values
  (marked with a check) shortly after results appear, shows each file's length
  and marks files Webshare no longer serves as unavailable. Hover a cell for
  the exact picture size, bitrate and audio tracks.

## v0.13.0 (2026-11-21)

### New

- **Fast search:** a new page next to Download searches file names directly in
  Webshare, Hellspy and local folders, without AI or catalog matching. Results
  arrive per source, sorted by best match or in each source's own order, with
  filters for source, name, format, video, audio and size. Play a file straight
  away or save a Webshare file into the _Fast Search_ folder; playback resumes
  where you stopped but stays out of Library and history.

## v0.12.0 (2026-11-21)

### New

- **Uninstall:** StreamerAI Server appears in Settings → Apps and can be removed
  there. Household data is kept unless you choose to delete it, and the app for
  this PC can be removed in the same step. The local HTTPS certificate,
  services, shortcuts and program files are cleaned up.

### Fixed

- Automatic updates rolled back every new version: the updater's health check
  could not read the server version without a session. A rollback now also
  starts the services again even when one restore step fails.
- The pre-update database backup is taken after the services stop, and SQLite's
  temporary shared-memory file is no longer copied (restoring it could fail).

### Changed

- The bundled FFmpeg is the gyan.dev 8.1.2 release build (smaller download;
  the previous build was withdrawn by its publisher).

## v0.11.0 (2026-11-21)

### New

- **One Windows setup:** install the server, the StreamerAI app for this PC, or
  both. The app installs without administrator rights and opens a server on the
  same PC automatically.
- **In-place upgrades:** running a newer setup over an existing server keeps the
  household, profiles, keys and HTTPS certificate. If the new version does not
  start, the previous version is restored. Older setups never downgrade a server.
- **Automatic server updates:** the server checks for signed releases every six
  hours, downloads and verifies them in the background and reminds the owner in
  administration and in the player. _Install now_, _Remind me tomorrow_, or
  enable nightly installation (02:00–05:00, only when nobody is watching) in
  Administration → Updates.
- **Safe installation:** the new `StreamerAIUpdater` service re-verifies the
  release, installs it beside the running version, backs up the database and
  rolls back services and data automatically when the update fails.
- **Self-updating apps:** the Windows app downloads verified updates and installs
  them on restart; the Android/TV app offers updates daily and installs them
  through the system installer (release-signed APKs only).
- **Release pipeline:** releases are published automatically from `main` with
  Ed25519-signed update metadata, which is re-signed weekly.
- **Household setup:** after creating a household, the owner is guided through
  the household name, shared services, the AI agent, backups and device pairing
  in administration. _Finish later_ is always available, and the setup can be
  run again from Administration → Household.

### Changed

- One version for the server, web app, Windows app and Android app.
- The AI agent is shared by the whole household like other services; an agent
  configured earlier for one profile now applies to every profile.
- Clearer first-run screens for creating a household and importing a backup.
- The Android app shows its version and has a _Check for app updates_ button.
- The "Configure local AI" shortcut and agent connector follow the active
  release after updates.

### Known limitations

- Windows installers are not Authenticode-signed yet (SmartScreen warns).
- Automatic updates cover Windows servers; Linux and Docker servers are updated
  manually.
- The pilot debug APK must be uninstalled once before installing a release APK.

### In progress

- Community source database (shared verified sources across households); only
  per-profile thumbs exist so far.
- Priority and spot availability rechecks, caching improvements and tile hover
  previews.
- Signed Windows installers, clean-machine upgrade/rollback acceptance, Linux
  updates and Google Play distribution.

## v0.10.0 (2026-11-15)

Versions up to 0.10.0 were assigned retroactively from the commit history; they
were not published as releases.

- Household model: one home server per household with up to five profiles and an
  8-digit Master PIN that never leaves the server.
- Local six-digit and QR pairing, a separate `/admin` household console and thin
  clients for Windows and Android/TV with LAN discovery.
- Encrypted hourly local backups and optional cloud household management.
- MCP server and agent connector for Claude Code, Codex, Claude Desktop and Cursor.
- Improved log security, pairing, profiles, settings and admin UI.

## v0.9.0 (2026-11-07)

- First pilot deployment: Windows server setup with services, local HTTPS and
  optional Ollama/model installation; Linux `.deb` builder.

## v0.8.0 (2026-11-04)

- Cloud sync and account management with Google sign-in.
- Thumbnail system, AI-assisted source choice and profile PINs.

## v0.7.0 (2026-10-26)

- Hellspy source and optional source priorities.
- Better scoring and recommendations, in-page help in Settings and a smarter
  content coordinator.

## v0.6.0 (2026-10-22)

- Seasonal animated themes: rain and storm, autumn wind and leaves, spring,
  summer, winter and day/night.

## v0.5.0 (2026-10-20)

- Smarter agent with context tokens, fast replies and intelligent composing.
- Agent selection with API and MCP options, improved onboarding, preferred source
  selection and better error descriptions.

## v0.4.0 (2026-10-11)

- Integration architecture, local files and offline downloads including mass
  download; separate channels per user.

## v0.3.0 (2026-10-10)

- Multi-source and two-way search, series search and a reworked player with
  subtitles and audio tracks.

## v0.2.0 (2026-10-02)

- Users and settings, series support, logs and player and UI fixes.

## v0.1.0 (2026-09-29)

- Architecture and the first working conversational search with Webshare.
