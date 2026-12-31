# Server installation application

The Windows setup is a .NET Framework WinForms executable. It carries a verified
server ZIP and, in release builds, the StreamerAI desktop app installer, so the
user supplies no Node, pnpm, FFmpeg, Caddy or WinSW files. Those complete,
pinned components are supplied by the release build, not by the end user.

The first screen lets the person install the **server**, the **app for this PC**,
or both. The app installs for the signed-in Windows user without an
administrator prompt; on a server PC it opens the local server automatically.
When an older server is installed, the server choice becomes **Upgrade**: setup
places the new release beside the old one and runs the shared update activation
(`service/updater.mjs activate`), which keeps the household, keys and HTTPS CA
and rolls back if the new version does not start. A newer installed server is
never downgraded. After installation, updates arrive through `/admin` → Updates.

The installer opens without elevation. Clicking Install requests Windows UAC
for server services, protected program/state directories, local HTTPS trust and
Start menu entries. The normal user process remains in control of optional
Ollama installation and model download, even if different administrator
credentials are used for the server step. No installer is run during the build
or tests, and no user data is changed by `--self-test` or `--preview-image`.

## Local ports and recovery

The gateway listens on localhost for HTTPS (8443) and the local Cloudflare
Tunnel target (8444). The API listens on 127.0.0.1 (4400). On first install,
busy ports have alternatives starting at 9443, 9444 and 4401 respectively.
Windows Setup shows the proposed change before installation. Linux package
installation prints the chosen ports. The service configuration lives outside
the versioned release in either `%ProgramFiles%\StreamerAI\network.env` or
`/opt/streamerai/network.env`. Only the local administrator can change it.

If setup stopped after registering services, run the newer installer and
select the server upgrade. For a later conflict use **Network and repair**
from the Windows tray or Linux launcher. In **Administration → Network** an
owner can inspect TCP listeners and prepare new ports. The local desktop app
opens the confirmation dialog. Browser users can run the displayed command
on the server. Confirming restarts the server and gateway. Restart Client
and update any external tunnel mapping, bookmarks and saved MCP endpoints.
The installer does not change remote Cloudflare settings or stop unrelated
processes.

## Build

```sh
node scripts/distribution/setup-windows.mjs \
  --bundle dist/installer-build/win-bundle \
  --output dist/installer-build/windows-setup \
  --ollama-descriptor packaging/setup/ollama-windows.pinned.json \
  --client-installer apps/client/release/StreamerAI-Client-<version>-win-x64-setup.exe
```

With `--client-installer` the output is `StreamerAI-<version>-win-x64-setup.exe`
(server + app); without it, `StreamerAI-Server-<version>-win-x64-setup.exe`. The
app installer must have the same version; its SHA-256 is embedded and checked by
`--self-test` and before installation.

Build this on Windows with its .NET Framework compiler. The input must be a
complete Windows bundle matching `bundle.json`. The builder verifies every
listed input and embeds the ZIP's digest and byte length. `--review` is available
for incomplete test fixtures; it permanently disables installation in that
executable. Full components with `releaseReady: false` produce a clearly marked
Preview installer whose installation action remains available for controlled
acceptance. Authenticode signing and clean-machine acceptance remain release
requirements; the inventory/digest is not a substitute for a publisher signature.

The setup checks its own embedded payload in `--self-test`. A GUI preview can be
rendered to a PNG without showing the form, probing services or downloading:

```sh
StreamerAI-Server-0.1.0-win-x64-setup.exe --preview-image wizard.png
StreamerAI-Server-0.1.0-win-x64-setup.exe --preview-image success.png --preview-state success
StreamerAI-Server-0.1.0-win-x64-setup.exe --preview-image error.png --preview-state error
StreamerAI-Server-0.1.0-win-x64-setup.exe --preview-image options.png --preview-state options
StreamerAI-Server-0.1.0-win-x64-setup.exe --preview-image ready.png --preview-state ready
StreamerAI-Server-0.1.0-win-x64-setup.exe --preview-image progress.png --preview-state progress
StreamerAI-0.1.0-win-x64-setup.exe --preview-image client.png --preview-state client
```

The builder creates a multiresolution Windows icon matching the web app's red
`S` and white `AI` mark and embeds it in the EXE. The wizard uses selectable cards for the home server and desktop app.
The Local AI section shows existing components as **Ready** and lists the
download sizes for optional components. The installation page shows the current
task and which tasks have finished. On success, the user can copy the local
administration address and continue in the desktop app or browser. On failure,
the wizard shows a copyable error code and details and offers a retry.

## User flow

1. Setup detects the local Ollama API and installed models. It also checks
   standard install locations and the current user's local PATH before offering
   a new runtime. Existing installations and models are preserved.
2. The user explicitly chooses whether to prepare missing Ollama and/or download
   the recommended `qwen3.5:4b` model. Both remain optional. The wizard checks the
   relevant installation, temporary-download and model-storage disk volumes.
3. The server step installs services and protected state, trusts only this
   installation's public Caddy CA on the local machine and checks HTTPS readiness
   with that exact CA in the certificate chain. It does not disable certificate
   verification globally or expose a LAN listener automatically. Services are
   verified as LocalService before their first start.
4. The installer asks the desktop Client to open the local `/admin` page with `--setup-local`, falling back to a browser if unavailable. It does this after checking bounded installation-status JSON
   over the same trusted CA. A fresh server offers household creation, backup
   import or cloud restore directly. A new household requires a new Master PIN;
   imported households require their original backup PIN. The installer does
   not generate, read or hand off an owner setup key.
5. If requested, the normal user process downloads the pinned official Ollama
   installer, enforces its maximum byte length and SHA-256 and verifies Windows
   Authenticode publisher status before running it. The pinned descriptor was
   checked against the official GitHub release asset digest. It is a large
   optional download (currently about 1.7 GB), not bundled into server setup.
6. The model step reuses an existing exact model, otherwise pulls the fixed
   recommended tag through loopback and shows progress. It checks final model
   availability before reporting success. A failed/cancelled AI step leaves the
   installed server usable and can be retried from **Configure local AI** in the
   Start menu (`setup.exe --configure-ai`).
7. After the server step, the normal user process registers the per-user
   `streamerai-agent:` link (`HKCU\Software\Classes\streamerai-agent`) for
   the bundled agent connector. StreamerAI Settings uses it to install the MCP
   server into Claude Code, Codex, Claude Desktop or Cursor in this person's
   account, which the `LocalService` server cannot see. Registration is
   optional and never elevated; `--configure-ai` repeats it. See
   [docs/AGENT_INTEGRATION.md](../../docs/AGENT_INTEGRATION.md#installed-server-the-agent-connector).

Binary download redirects are restricted to official GitHub asset hosts. Reads,
sizes and time are bounded. Skip AI cancels network/model transfer; it is
temporarily disabled while the official runtime installer is changing files.

The first-install service script rolls back only services and program files
created by that attempt and always preserves ProgramData state, keys and models.
A cleanup failure leaves an explicit `installation-failure.json` repair record.
If services completed but later HTTPS/shortcut/handoff failed, the setup receipt
allows retrying those steps without reinstalling services or replacing data.
The first Windows preview could leave `StreamerAIGateway` stopped because Caddy
could not parse the unquoted `Program Files` path. The corrected setup detects
that exact old Caddyfile by SHA-256 on receipt resume, writes a verified repair
configuration under protected ProgramData, updates only the gateway service
definition, and starts that service. It leaves the installed release inventory
and existing server data intact. Run the new setup executable and choose Retry;
the old executable cannot perform this repair.
Previously existing ProgramData state is adopted only when its owner and access
rules belong to Administrators, SYSTEM or LocalService; reparse points and
untrusted pre-created state are refused. Fresh state is created without silently
adopting an untrusted intervening directory. New managed state and program files
are created with explicit protected ACLs and Administrators ownership; default
CREATOR OWNER rules cannot grant a filtered administrator token write access.
Program files retain Users/LocalService read and execute access. Existing private
data is checked without recursively changing ownership of user data. Receipt
resume checks the same private ownership, access rules and reparse ancestors
before reading its receipt or CA. A read-only diagnostic is
available as `setup.exe --check-managed-state PATH`.

The bundled WinSW **2.12.0** uses separate service-account fields:
`<serviceaccount><domain>NT AUTHORITY</domain><user>LocalService</user></serviceaccount>`.
Its [version-pinned XML documentation](https://github.com/winsw/winsw/blob/v2.12.0/doc/xmlConfigFile.md#localservice-account)
specifies this form. The [2.12.0 parser](https://github.com/winsw/winsw/blob/v2.12.0/src/WinSW.Core/Configuration/XmlServiceConfig.cs)
reads `user`; `<username>` is ignored. Its
[account-name builder](https://github.com/winsw/winsw/blob/v2.12.0/src/WinSW.Core/Configuration/ServiceAccount.cs)
prefixes the domain, so a fully qualified account must not be placed in `user`.
The service installer also checks the registered account SID before starting it.

Windows Ollama runs under the installing user's account. Existing model paths
and `OLLAMA_MODELS` are retained. An always-on server with no signed-in desktop
may need a separately managed inference service; the installer does not silently
convert a user's existing Ollama into a service or migrate their models.

## Uninstall

Setup registers **StreamerAI Server** in Settings → Apps → Installed apps
(`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\StreamerAIServer`)
after every install, repair or upgrade. The updater service keeps its
`DisplayVersion` on the active release after automatic updates.

The entry runs the setup retained in `Program Files\StreamerAI\setup` with
`--uninstall`. Because that file lives in the folder being removed, setup first
re-runs itself from a temporary copy, which is deleted afterwards. The window
offers two choices, both off by default:

- **Also delete household data** removes `ProgramData\StreamerAI` (profiles,
  history, service connections, keys and backups) after a second confirmation.
  Otherwise the data stays, and installing StreamerAI again picks it up.
- **Also remove the StreamerAI app for this PC** runs the app's own uninstaller
  for the signed-in user.

After an administrator prompt the elevated step stops and removes the
Updater, Gateway and Server services, removes this installation's local HTTPS
CA from the machine's trusted roots (matched by thumbprint), deletes the Start
menu shortcuts and the program folder without following links, and removes the
Installed apps entry last, so a failed removal can simply be retried. The
per-user agent connector link is removed as well. Ollama and its models are
never touched.

Unattended removal: `StreamerAI-Setup.exe --uninstall --quiet [--delete-data]`
(the `QuietUninstallString`). It asks for elevation when started from a
standard account and returns a non-zero exit code on failure.

Official behavior references:
[Ollama Windows installation](https://docs.ollama.com/windows),
[official Windows installer source](https://github.com/ollama/ollama/blob/main/app/ollama.iss).
