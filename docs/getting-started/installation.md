# Installation

*Get APIWeave running on Windows, macOS, or Linux. The desktop app is a single self-contained installer — no Python, no MongoDB, no Docker, no separate backend, no exposed ports.*

## Prerequisites

- A supported operating system:
  - **Windows**: Windows 10 or newer (x64).
  - **macOS**: macOS 13 (Ventura) or newer (Intel and Apple Silicon). Electron 44 does not run on macOS 11 or 12.
  - **Linux**: a current distro with glibc 2.34+ (Ubuntu 22.04+, Debian 12+, Fedora 35+). For the AppImage, FUSE 2 must be installed; on Arch, prefer the `.pacman` package.
- About 500 MB of free disk space for the installer and the local SQLite database.
- A network connection on first launch. The database, the secret store and the bundled fonts stay on your machine, and the app loads no third-party UI assets, with one exception: once you sign in to a GitHub account, its profile picture is loaded from `https://<host>/<login>.png` (GitLab accounts show initials and make no request). After launch, an untracked workspace's only automatic network activity is the update check, and a tracked workspace also fetches and pushes its git remote — see [Updates](#updates) and [Keep Tests in a Git Repository](../guides/git-workflows.md).

For contributors who want to build the desktop app from source: Node.js 22.22.2 or newer (on the 24 line, 24.15 or newer; 26 or newer) and npm. On Linux, the `node-pty` dependency compiles a native addon, so the source build also needs a C++ toolchain (`build-essential` on Debian/Ubuntu, or `make`, `python3` and `g++`/`clang++`). The prebuilt installers do not need it. The build itself is `scripts/desktop.ps1 release` on Windows, `scripts/desktop.sh release` on Linux/macOS. See the [Developer Guide](../../AGENTS.md) for the full dev workflow.

## Table of Contents

- [Download the Installer](#download-the-installer)
- [Windows](#windows)
- [macOS](#macos)
- [Linux](#linux)
- [First Launch](#first-launch)
- [Optional: Enable the Local MCP Bridge](#optional-enable-the-local-mcp-bridge)
- [Updates](#updates)
- [Build from Source (Contributors)](#build-from-source-contributors)
- [Verify the Install](#verify-the-install)
- [Uninstall](#uninstall)
- [Where Things Live](#where-things-live)
- [Next Steps](#next-steps)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Download the Installer

Grab the latest installer for your OS from the [latest release](https://github.com/Kaysharp42/apiweave/releases). Each release also includes `SHA256SUMS.txt` for download verification.

- **Windows**: `APIWeave-<version>-win-x64.zip` — extract it and run the `APIWeave-<version>-win-x64.exe` inside (NSIS per-user installer). A bare `.exe` is attached to each release too; that one is the in-app updater's download, not the one to grab by hand. `APIWeave-<version>-win-x64.msi` is also published, for deployment through tools that expect an MSI package (Group Policy, Intune and similar).
- **macOS**: `APIWeave-<version>-mac-x64.dmg` for Intel or `APIWeave-<version>-mac-arm64.dmg` for Apple Silicon.
- **Linux**: `APIWeave-<version>-linux-x86_64.AppImage`, `.deb`, `.rpm` and `.pacman` builds. Pick the one that matches your distro.

## Windows

1. Extract the downloaded `.zip` and double-click the installer inside. The installer is per-user and does not require administrator rights.
2. Choose an install location if the default does not fit.
3. Wait for the install to complete. A Start menu entry is added under **APIWeave**.
4. Launch APIWeave from the Start menu.

Release installers are code-signed when the project's signing certificate is configured. If you downloaded a build without a signature (a local build, or a release made before the certificate existed), SmartScreen may warn on first launch; click **More info → Run anyway**.

## macOS

1. Open the `.dmg` and drag **APIWeave** to **Applications**.
2. Open **APIWeave** from **Applications**.

The macOS app carries a free, ad hoc signature: macOS can check that the app is complete, but not who made it. So it asks you to allow a downloaded copy first:

1. macOS says **"APIWeave" Not Opened**. Choose **Done**.
2. Open **System Settings › Privacy & Security**, scroll to **Security**, and choose **Open Anyway** next to **"APIWeave" was blocked to protect your Mac**.
3. When macOS asks **Open "APIWeave"?**, choose **Open Anyway** again.
4. Enter an administrator's name and password.

Or remove the mark macOS puts on a download, in Terminal, and open the app as usual:

```bash
xattr -dr com.apple.quarantine /Applications/APIWeave.app
```

### Updating on macOS

APIWeave does not install its own updates on macOS. It tells you that a new version exists. Download the new `.dmg`, quit APIWeave and replace the app in **Applications**. A downloaded copy has to be allowed as above.

On the first start after an update, macOS says **APIWeave wants to use your confidential information stored in "apiweave Safe Storage" in your keychain**. APIWeave keeps the key that protects your stored secrets there, and with a free signature the keychain cannot tell that the new version is the same app. Enter the password of your login keychain, which is normally the password you log in with, and choose **Always Allow**. macOS asks this once for each new version.

## Linux

Four install paths. Pick what fits your distro.

**AppImage** (portable, runs anywhere):

```bash
chmod +x APIWeave-<version>-linux-x86_64.AppImage
./APIWeave-<version>-linux-x86_64.AppImage
```

If FUSE 2 is missing (common on Arch), install it (`sudo pacman -S fuse2`) or run the AppImage without FUSE:

```bash
./APIWeave-<version>-linux-x86_64.AppImage --appimage-extract-and-run
```

**Debian / Ubuntu**:

```bash
sudo apt install ./APIWeave-<version>-linux-amd64.deb
```

**Fedora / RHEL / openSUSE**:

```bash
sudo dnf install ./APIWeave-<version>-linux-x86_64.rpm
```

**Arch / Manjaro**:

```bash
sudo pacman -U APIWeave-<version>-linux-x64.pacman
```

On Arch + Hyprland, the app requests native Wayland automatically (`ozone-platform-hint=auto`), so it runs directly on Hyprland with no XWayland. If a compositor quirk forces XWayland, launch with an explicit override: `apiweave --ozone-platform=wayland` (or `--ozone-platform=x11` to force XWayland).

## First Launch

When APIWeave opens for the first time:

- The app creates its data directory under the OS-standard user data path:
  - **Windows**: `%APPDATA%\APIWeave`
  - **macOS**: `~/Library/Application Support/APIWeave`
  - **Linux**: `~/.config/APIWeave`
- APIWeave checks `apiweave.db` on every launch. Before an update changes the database schema, APIWeave saves a copy to `backups/` in the same directory. It keeps only the newest copy, and deletes it once it is 14 days old. Leave the progress window open while the upgrade runs. Space freed by deleted runs is returned to the disk when APIWeave starts and quits, up to about 256 MB at a time. **Settings › Storage** sets how long backups, logs, runs and screenshots are kept (by default 100 runs per workflow, screenshots of passed steps for the newest 10 runs, and 14 days for backups and logs). Coming from 1.6 or earlier, read [Upgrading to 1.7.0](#upgrading-to-170) first.
- The keyfile for the encrypted secret store is generated and written to the data directory as `keyfile.json`. Its key is sealed by the operating system keychain (Keychain on macOS, DPAPI on Windows, GNOME Keyring or KWallet on Linux), so the file opens only for the same user on the same machine. On Linux without a running keyring it is stored unsealed, and the log says so; it is sealed in place the first time a keyring is available. If you delete it, the secret store is gone for good. If it is missing but the database holds secrets, APIWeave does not silently make a new one: it asks whether to quit (so you can restore `keyfile.json` from the same backup as the database) or to delete the secrets it can no longer open and continue.
- The app opens on the workspace's **Home** page, not on a workflow: Home offers **New workflow**, **Start tutorial** (or **Continue tutorial** once any tutorial progress exists) and **Open from git…**, with the workflow list in the sidebar. Open a workflow from the sidebar or from a run on Home to reach the canvas. No login is required. See [Home with no workflow open](../features/app-tour.md#home-with-no-workflow-open). A workspace can instead be tracked in git and synced with a remote you own — see [Keep Tests in a Git Repository](../guides/git-workflows.md).

### Version and data folder

The version you are running is in the sidebar footer, as a `v1.4.2` button; choosing it opens the **About APIWeave** dialog. The dialog and the **Settings › About** page show the same content: the version line, the Electron, Chromium and Node versions, the platform, the licence, the **Data folder** path with **Reveal** (opens it in your file manager) and **Copy**, **Copy diagnostics**, and links to the repository and the documentation. **Settings › Updates** shows the installed version too, as **Installed** on the **This version** card. See [About](../features/app-tour.md#about).

The **Data folder** is where the database, the secret keyfile and the MCP files live; [Where Things Live](#where-things-live) lists every entry.

## Optional: Enable the Local MCP Bridge

The local MCP bridge is opt-in. To enable it for a local AI agent:

1. Open **Settings → MCP server** in the sidebar.
2. Turn on **Enable local MCP server**.
3. The app binds a loopback HTTP server on `127.0.0.1` and writes a per-install token to the data directory. The **Server** card then shows the **Address** with **Copy address**, and a **Token** row that reads **Set · stored in your user data folder**. The **Manual setup** card holds two client configurations: the stdio launcher, which carries no token, and the direct HTTP one, which does. **Regenerate token…** asks for confirmation, replaces the token and closes sessions opened with the old one. See [MCP Integration](../features/mcp-integration.md) for setup recipes.

If you enable neither the MCP bridge nor the [web interface](../features/web-interface.md), nothing is listening on any port. The desktop app has no exposed network surface by default.

## Updates

APIWeave checks GitHub Releases for a newer version shortly after launch, then every six hours for as long as the window stays open, and any time you open **Settings → Updates** and click **Check for updates**.

**Settings → Updates** controls what happens when it finds one:

| Setting | Behaviour |
| --- | --- |
| **Notify me** (default) | Checks on launch and periodically, and tells you a version exists. Nothing downloads until you ask. |
| **Automatic** | Downloads in the background and installs the next time you quit. |
| **Manual only** | Never checks on its own. Only the **Check for updates** button reaches the network. |

Checks the app makes on its own stay quiet unless they find something: no spinner appears in a panel you did not open, and a check that fails because the machine was briefly offline is written to the log rather than shown as an error. A check *you* start always reports what happened.

Every update is checked before it can install: the release pipeline signs each update, and the app refuses any download whose signature does not match the key built into it — the Updates panel says so instead of installing. The default is still **Notify me** rather than **Automatic**, so you approve each version before new code runs even when the build itself is signed.

Which of those the app can actually carry out depends on the platform:

- **Windows** and **Linux (AppImage)**: can download and stage an update themselves, applied on restart.
- **macOS, and the `.deb`/`.rpm`/`.pacman` Linux packages**: the app cannot install the update itself. macOS does not allow it with a free signature, and the package formats are owned by the OS package manager. These platforms only ever show a **new version available** notice with a link to the release page, so **Automatic** is not offered. On a Mac, see [Updating on macOS](#updating-on-macos).

AppImage managers that read embedded update information, such as AppImageUpdate and [AppManager](https://github.com/kem-a/AppManager), can also find and install new AppImage releases, downloading only the parts that changed. They replace the file without the app's signature check and do not follow the setting above. AppImages up to 1.6.2 hold no update information: update those once from the app or by hand first.

When there is something to act on, a dot appears on the **Settings** row in the sidebar and on the **Updates** row in the Settings list. A banner across the top of the window says what it is and offers the next step:

| State | Banner |
| --- | --- |
| A release exists and this build can install it | `APIWeave vX is available.` with **Download update**, **What's new** and **Later** |
| A release exists and this build cannot install it | `APIWeave vX is available. This build can't update itself — open the release page to download it.` with **View release** and **Later** |
| A download started from the banner is in progress | `Downloading APIWeave vX…`, with the percentage when it is known |
| The update has downloaded | `APIWeave vX is ready. Restart to install it.` with **Restart now** and **Later** |

**Later** dismisses the banner until the session ends or the state changes again; the dot and **Settings → Updates** keep the update. A background download under **Automatic** starts without a banner. **What's new** opens the release page.

![Settings › Updates with the installed version and the update behaviour switch](https://apiweave.app/media/screens/app-updates.webp)

**Settings → Updates** is the full panel. Its **This version** card reads **Installed**, and adds **Latest** and **Last checked** when it knows them; the actions are **Check for updates**, **Download vX** where the build can install it, **Restart & install** once downloaded, **Open release page** and **Show update log**. The **Update behaviour** card holds the policy switch. See [Releases and the Update Channel](../reference/release-and-updates.md).

After an update is installed, Home shows one quiet notice, and **Settings → Updates → What's new** lists what changed, offline. The first update to the version that adds this page cannot know which version you had, so it shows only that version's changes, with **All releases** for older ones; later updates include every version you skipped. A new setting you put off with **Later** waits under **Saved for later** on the same Updates page.

If an update does not behave, **Settings → Updates → Show update log** opens the file manager with today's log file (`apiweave-main-YYYY-MM-DD.log`) selected — every check, download and error the updater recorded. Attach it to a bug report.

### Upgrading to 1.7.0

The first start of 1.7.0 upgrades and compacts an existing database once. On a large database this can take a minute or more.

- **You cannot go back.** 1.6 and earlier cannot open the upgraded database.
- **Some old data is deleted.** Screenshots of passed steps older than the newest 10 runs of each workflow are deleted shortly after the first start. Failed steps keep theirs as long as the run. Older database backups are deleted once the backup for this upgrade is complete.
- **Keep disk space free** for a full copy of the database, plus about twice its used size while it compacts. Without room for the copy, the upgrade does not run. Without room to compact, APIWeave starts and tries again next time.
- **Shared repositories move to a new format.** Update teammates and CI first; see [Format version 3](../guides/git-workflows.md#format-version-3-and-older-apiweave-versions).

**Screenshots of passed steps** in **Settings › Storage** changes how many runs keep them from then on. It does not bring deleted screenshots back.

## Build from Source (Contributors)

If you are working on APIWeave itself, build the desktop installer from source.

```bash
# Clone the repository
git clone https://github.com/Kaysharp42/apiweave.git
cd apiweave

# Install everything in one step (recommended)
./scripts/setup.sh        # macOS / Linux
# Windows (PowerShell):
# .\scripts\setup.ps1

# Or install the single package manually:
cd app && npm install && cd ..

# Build the installer
# Windows (PowerShell):
scripts/desktop.ps1 release
# macOS / Linux:
./scripts/desktop.sh release
```

The installers land in `app/release/`: NSIS and MSI on Windows, DMG and ZIP on macOS, and the AppImage, deb, rpm and pacman builds on Linux. For day-to-day development, run `cd app && npm run dev` instead. It creates a development-mode renderer bundle, builds Electron, and launches the app with the renderer embedded behind `app://local/`. No HTTP server is started. Restart the command after source changes. `npm run build` packages the same development app, without an installer, into `app/release/`.

## Verify the Install

A quick checklist after first launch:

1. The window opens on the workspace's **Home** page. No login screen. On a new install it welcomes you and lists the [optional setup](../features/app-tour.md#first-launch-setup); **New workflow** works straight away, without any of it.
2. The data directory was created and contains `apiweave.db` and `keyfile.json`.
3. The sidebar footer shows the version you installed, and **Settings › Updates** shows it as **Installed**.
4. (Optional) Turn on **Enable local MCP server** in **Settings → MCP server** and confirm the **Server** card shows a `127.0.0.1` address and a token row.

## Uninstall

Uninstalling removes the application, not your data. Remove it the way you installed it:

- **Windows**: **Settings › Apps › Installed apps**, find **APIWeave** and choose **Uninstall**, or run the uninstaller from the Start menu. The installer is per-user, so no administrator rights are needed.
- **macOS**: drag **APIWeave** from **Applications** to the Trash.
- **Linux**: remove it with the tool that installed it (`sudo apt remove apiweave`, `sudo dnf remove apiweave` or `sudo pacman -R apiweave`), or delete the AppImage file.

The data folder is left in place: `apiweave.db`, `keyfile.json`, the backups, the git working copies, the MCP files and the logs all survive an uninstall. To remove everything, quit APIWeave and delete the data folder and the log folder listed under [Where Things Live](#where-things-live). Deleting the data folder cannot be undone; it is the same operation as losing `keyfile.json`, so the secrets go with it.

## Where Things Live

| What | Where |
|------|-------|
| Database (SQLite) | `<userData>/apiweave.db` |
| Database backup (taken before a schema upgrade, deleted after 14 days by default) | `<userData>/backups/apiweave-<time>-v<schema>.db` |
| Secret keyfile | `<userData>/keyfile.json` |
| MCP token, token port, catalog and launch config | `<userData>/mcp-token`, `mcp-catalog.json`, `mcp-launch.json`; see [MCP Integration](../features/mcp-integration.md) |
| MCP stdio launcher (copied on every launch) | `<userData>/apiweave-mcp.cjs` |
| Per-session agent briefing and MCP config files | `<userData>/agent-files/` (scratch, removed when the session ends) |
| Version history (git) repository of a tracked workspace | `<userData>/git/<workspace id>/`; see [Keep Tests in a Git Repository](../guides/git-workflows.md) |
| Playwright Firefox, when installed from Settings → Browser | `<userData>/browsers/` (about 310 MB); see [Browser Steps](../features/browser-steps.md#settings--browser) |
| Run reports (JUnit, HTML) | Not stored: built on demand from the **Runs** tab or a project run, saved where you choose |
| Log (main, renderer, updates, crashes) | `<logs>/apiweave-main-YYYY-MM-DD.log`, one file per day, kept 14 days by default |

The data folder is also the one **Settings › About** shows, with **Reveal** and **Copy**.

`<userData>` is the OS-standard user data path for the app:

- **Windows**: `%APPDATA%\APIWeave`
- **macOS**: `~/Library/Application Support/APIWeave`
- **Linux**: `~/.config/APIWeave`

Development builds (`npm run dev` and `npm run build`) use none of these. Each checkout keeps its own database, keyfile, settings, MCP files and logs in `app/.dev-profile/`, which git ignores and which goes away with the checkout. They run beside the installed app, ignore `--user-data-dir`, and cannot change **Open at login** or your agents' MCP configuration. Installers from `scripts/desktop` `release` are the real app and use the folders above.

`<logs>` is the OS-standard log path:

- **Windows**: `%APPDATA%\APIWeave\logs`
- **macOS**: `~/Library/Logs/APIWeave`
- **Linux**: `~/.config/APIWeave/logs`

## Next Steps

Move on to [Your First Workflow](first-workflow.md) for a 5-minute tour of the canvas. If you would rather read the building blocks first, [Concepts](concepts.md) defines every term you will see in the rest of the docs.

## Troubleshooting

- **If the Windows installer is blocked by SmartScreen**, the build you downloaded has no code signature (a local build, or a release made before the certificate was configured). Click **More info → Run anyway**.
- **If macOS says "APIWeave" Not Opened**, allow the app as described under [macOS](#macos).
- **If macOS says APIWeave is damaged and can't be opened**, on Apple Silicon with version 1.8.1 or older, download a newer version by hand: the app does not update itself on a Mac.
- **If APIWeave on a Mac says "Your stored secrets cannot be decrypted"** (version 1.8.1 or older), choose **Quit**, not **Delete stored secrets and continue**. Install a newer version. When macOS asks for your keychain password, enter it and choose **Always Allow**: your secrets are there.
- **If the Linux AppImage fails with a FUSE error** (common on Arch), install FUSE 2 (`sudo pacman -S fuse2`) or run with `--appimage-extract-and-run`. The `.pacman` package has no such requirement.
- **If the app opens to a blank window**, your GPU driver may not be compatible with the renderer's WebGL canvas. Launch with `apiweave --disable-gpu` to use the software rasterizer.
- **If the app shows "APIWeave could not start"**, startup failed before a window could open — for example the database was written by a newer APIWeave build, the database fails its integrity check, a schema upgrade failed, or the keyfile is unreadable. The dialog names the error, the log file, and the data folder, and for a damaged database or a failed upgrade it names the backup to restore: quit, replace `apiweave.db` with the backup copy, and relaunch; the app then exits, so it can be relaunched once the cause is fixed. Attach the log file to a bug report.
- **If the window crashes**, a dialog offers **Reload** or **Quit**. The crash reason is recorded in the log, along with any uncaught error in the main process; each session's log opens with the app version, Electron version, and OS.
- **If the data directory is read-only**, the OS user account does not have write permission to the user data path. Check the OS-level permission on the path and the disk's free space.
- **If the MCP bridge refuses to start**, the loopback listen failed for a reason other than a busy port — APIWeave already falls back to a free port when `47271` is occupied. Check the log, then check that no firewall or security tool blocks a loopback listener. The live address is under **Settings → MCP server**.
- **If an MCP client stops authenticating after a token regeneration**, the token in its config is the old one. Paste the new **Manual setup** config into the client, and relaunch any agent you started from APIWeave.

## Related

- [Your First Workflow](first-workflow.md)
- [Tour of the App](../features/app-tour.md)
- [Concepts](concepts.md)
- [The Canvas](../features/canvas.md)
- [Releases and the Update Channel](../reference/release-and-updates.md)
- [Environment Variables Reference](../reference/environment-variables.md)
- [Changelog](../../CHANGELOG.md) for the desktop transition.
