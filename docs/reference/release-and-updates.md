# Releases and the Update Channel

*How a desktop release reaches installed clients, how to rehearse that path before publishing, and how to pull a bad release back.*

This is the operator's reference. For what a *user* sees, read [Installation → Updates](../getting-started/installation.md#updates).

## How an installed client learns about a release

Two paths, depending on whether the app can install its own update.

| Platform | Path | Reads | Can self-install |
| --- | --- | --- | --- |
| Windows (NSIS) | electron-updater | `latest.yml` | Yes |
| macOS, signed and notarized | electron-updater | `latest-mac.yml` | Yes |
| macOS, no certificate (signed ad hoc) | notice only | `version.json` | No — Squirrel.Mac requires a Developer ID signature |
| Linux AppImage | electron-updater | `latest-linux.yml` | Yes |
| Linux deb/rpm/pacman | notice only | `version.json` | No — the OS package manager owns the install |

AppImage managers are a separate path that does not involve the app: see [AppImage managers](#appimage-managers).

Every one of those files is fetched through the same documented GitHub permalink:

```text
https://github.com/Kaysharp42/apiweave/releases/latest/download/<asset>
```

`/releases/latest` resolves to the newest release that is **not a draft and not a prerelease**. That single fact is what makes the kill switch below work.

Nothing reads `api.github.com` (60 requests/hour per IP, unauthenticated — a corporate NAT exhausts it) and nothing parses `releases.atom` or an HTML page. `build.publish` in `app/package.json` lists electron-builder's **generic** provider first for exactly this reason; see the header comment in `app/electron/updater.ts` for the full rationale.

### AppImage managers

AppImageUpdate, [AppManager](https://github.com/kem-a/AppManager) and similar tools update the AppImage from outside the app. They need three things:

- **Update information** in the AppImage's `.upd_info` section: `gh-releases-zsync|Kaysharp42|apiweave|latest|APIWeave-*-linux-x86_64.AppImage.zsync`. `app/scripts/embed-appimage-update-info.mjs`, an electron-builder hook, writes it from the `github` entry in `build.publish` and the artifact name, then rebuilds the block map and sha512 that the in-app updater relies on. To read it back, run the AppImage with `--appimage-updateinformation`.
- **`<name>.AppImage.zsync`** beside the AppImage in the release. The Linux build job makes it with `zsyncmake`, after checking that the update information matches its name.
- **`X-AppImage-*` keys** in the desktop entry. electron-builder writes the version from `app/package.json`; the rest are under `build.appImage.desktop`.

These tools do not check the [update signature](#update-signatures) and ignore `stagingPercentage`. Only [moving the permalink back](#2-move-the-permalink-back--every-platform) stops them from offering a release.

## Before you tag

The app ships [`CHANGELOG.md`](../../CHANGELOG.md) and shows it under **Settings › Updates › What's new**. In the release commit:

1. Rename `## [Unreleased]` to `## [x.y.z] — YYYY-MM-DD`, with the version in `app/package.json`, and start an empty `## [Unreleased]` above it. Only headings of that exact shape are shown.
2. For each new setting worth offering as **Configure now** or **Later**, add an entry to `app/src/constants/releaseSettings.ts` with the version being released and the settings section it opens. `description` is the decision to make; `change` says what already changed by default and what **Later** cannot undo. Never reuse or rename an id: saved reminders refer to it.
3. Read **What's new** against the changelog. Information needed before installing also belongs in the GitHub release notes.
4. If `tar` or `electron-builder` changed since the last release, watch the three **build** jobs and install one installer of each system from the draft. Pull requests package the unpacked app only, so no installer has been made with the new version.

`app/src/constants/releaseSettings.test.ts` fails when the package version, or a setting up to that version, has no changelog section; when a setting names a later version while **Unreleased** has no entry, as happens if it was released under another number; when two settings share an id; or when a section does not exist.

## Cutting a release

Push a SemVer tag. `.github/workflows/desktop-release.yml` does the rest:

1. **validate** — checks the tag shape, that `app/package.json` and `app/package-lock.json` agree with it, and that the tag is on `main`. Checks that the `UPDATE_SIGNING_PRIVATE_KEY` secret exists and matches the public key the commit embeds ([Update signatures](#update-signatures)) — a missing secret or a commit still carrying the placeholder fails here, before anything is built. Creates the draft release, so the three build jobs can only ever *find* it rather than race to create it.
2. **build** (×3) — each job packages and publishes its own installers straight to the draft. Publishing is what makes electron-builder write `latest.yml` / `latest-linux.yml` / `latest-mac.yml` and the differential blockmaps; `--publish never` produces none of them. The Windows job additionally uploads a `.zip` wrapping its installer — the download a person takes — while the bare `.exe` stays in the release because `latest.yml` names it and electron-updater cannot consume an archive. The Linux job additionally uploads the AppImage's `.zsync` file ([AppImage managers](#appimage-managers)). The single macOS job builds both x64 and arm64 in one invocation (`--x64 --arm64`), so electron-builder writes one `latest-mac.yml` listing both zip architectures instead of one half-manifest per runner. Each job then launches the unpacked app it just packaged with `--smoke-test` in a throwaway profile (`app/scripts/smoke-packaged.mjs`); the app exits 0 only once its database has opened, its window has loaded `app://local/`, its PTY host has started a process, and Playwright Firefox has installed into the throwaway profile and launched, and the wrapper fails if that Firefox log line is missing. On macOS the wrapper also runs `codesign --verify --deep --strict` on every packaged bundle and starts the app twice over one profile: the second start has to read back the secret the first one stored. A failure fails the job, so the draft is never made public; an outage at the Firefox download server blocks a release until the smoke check is rerun. The same check runs on every pull request that touches `app/`, on all three OSes (`.github/workflows/desktop-smoke.yml`).
3. **cli** — builds the headless package once and uploads both `apiweave-cli-<version>.tgz` and the stable `apiweave-cli.tgz` alias to the draft. See [Run Tests in CI](../guides/ci.md#install-the-cli).
4. **cli-checks** — installs the tarball the `cli` job uploaded, not a rebuild, on Linux, macOS and Windows, and runs real workflows with it ([Release checks](#release-checks)). `publish` waits on it.
5. **publish** — verifies the full asset set landed, verifies the manifests are internally true (below), signs them, writes `version.json`, checksums everything, then flips the release live. The job runs in the `release` environment; put a required reviewer on that environment and it waits there, with the complete draft available, until someone approves. That is the release-candidate gate: test the draft installers and the upgrade path, then approve. Without protection rules the job runs immediately.

> Tag only once the release commit is on `main` and the manual checks in [the 1.0 checklist](../plans/1.0-release-checklist.md) are ready to run against the draft. The draft is not public and `/releases/latest` does not see it until the publish job is approved and finishes.

### Release checks

`app/scripts/check-cli.mjs` runs an installed `apiweave` against a local server and the installed Google Chrome, and fails unless every run ends the way it must:

- **One workflow must pass** (`check-cli-passing.json`): parallel branches, HTTP, scripts, an extractor, assertions, a secret, delay, merge and browser steps. Every step must have run, and the server must receive what the browser steps entered.
- **Each of the others must fail** at one named step for a named reason (`check-cli-cases.mjs`): a value a field cannot hold, a missing, ambiguous or wrongly visible element, wrong page text, value or address, an unreachable page, a bad HTTP status or timeout, wrong data, a failing script. A secret that is not set must exit 2.
- **No secret** may be readable in the console output, JUnit, HTML or page snapshots of any run.

It runs on every pull request (Linux in `quality.yml`; all three systems in `desktop-smoke.yml`) and on every tag, on all three systems.

**What it does not check:** anything no case covers, screenshots for secrets, browsers other than Chrome, and the desktop app's own runner. A browser "open page" step that gets a 404 or 500 passes today and has no case.

**When it fails on a tag:** `publish` is skipped and `cleanup` deletes the draft. To retry, choose **Re-run all jobs**; re-running only the failed job finds no draft to publish. The log ends with what each case expected and got, and prints the CLI's output for the wrong ones.

**To run it yourself** (from `app/`): `npm run build:cli && node scripts/check-cli.mjs dist/cli/apiweave.cjs`. Add `chromium` or `msedge` as a second argument to use another browser, and set `KEEP=1` to keep the reports.

**To add a case:** add one `bad(name, steps, because)` line to `MUST_FAIL` in `check-cli-cases.mjs`. The last step is the one that must fail and `because` must match its failure message, so another fault (no browser, say) cannot pass for the expected one. A page or endpoint the case needs goes in `check-cli-server.mjs`. Each false pass found later becomes a new case.

### What CI actually guarantees

The **Verify update manifests** step asserts, for `latest.yml`, `latest-linux.yml` and `latest-mac.yml`:

- the `version` in the manifest equals the tag
- the file named in `path` exists in the release
- its base64 sha512 matches the bytes actually published

The **Sign update manifests** step then hashes each installer itself and appends an `apiweaveSignature` to its manifest — see [Update signatures](#update-signatures).

That is the check that a manifest is *true*, as distinct from merely *present*. It matters because those manifests became load-bearing when the generic provider went first: a manifest that disagrees with its own release breaks updates for every installed client, and a broken update channel cannot be fixed through the update channel.

`SHA256SUMS.txt` deliberately excludes `latest*.yml` — they are updater metadata rather than human downloads, they already carry their own sha512, and the rollout workflow rewrites them in place.

> **CI does not prove the updater works.** It proves the assets are coherent. Those are different claims, and only [Rehearsing the update path](#rehearsing-the-update-path-before-users-run-it) closes the gap.

The manual checks CI cannot perform — clean-machine installs, the 0.22.0 to 1.0.0 upgrade, and the first signed/notarized build — are listed in the [1.0 release checklist](../plans/1.0-release-checklist.md). That checklist is an internal operator aid, not a public contract.

## Update signatures

OS code signing protects the first download and the app bundle a platform will
trust; it does not by itself prove that a manifest published in the same release
as its installer is honest. Anyone who can write a release asset — a compromised
GitHub account or CI token — could otherwise ship code to every install, even
where the OS certificate is valid.

So every update is also signed with an **Ed25519 key** that lives only in a GitHub Actions secret:

- `app/scripts/sign-update-manifest.mjs` (the **Sign update manifests** step) hashes every installer each manifest's `files:` list names and signs `version` + that sha512, appending `apiweaveSignature: <base64>` for the primary `path` and an `apiweaveSignatures` map keyed by filename to `latest.yml`, `latest-linux.yml` and `latest-mac.yml`. The map is what covers both macOS architectures: a client on arm64 verifies the arm64 zip rather than inheriting a signature for the x64 file.
- `app/electron/update_signing_key.ts` holds the public half, compiled into the app.
- `app/electron/update_signature.ts` selects the signature for the file it actually downloaded (the per-file entry when the manifest has the map, otherwise the legacy top-level field) and checks it against the bytes on disk, before the update can reach "downloaded". An update that fails is never installed — not by **Restart now**, not on quit (`UpdateManager` owns install-on-quit; electron-updater's own is off because it would run the download regardless) — and the Updates panel shows why. The log gets a `refusing update` line.

The signature binds the version, so an old signed installer relabelled as a newer version fails too. It does not cover `stagingPercentage`, so the rollout workflow still works without the key.

**A build carrying the placeholder key refuses every update**, with "This build has no update signing key" in the panel and log. The release workflow refuses to publish from such a commit, so this only affects local and dev builds.

### One-time setup

From `app/`:

```bash
key="$(node scripts/generate-update-signing-key.mjs)"
for env in release release-check; do
  printf '%s\n' "$key" | gh secret set UPDATE_SIGNING_PRIVATE_KEY --repo Kaysharp42/apiweave --env "$env"
done
unset key
git add electron/update_signing_key.ts
git commit -m "chore(release): embed the update signing key"
```

The script writes the public key into `electron/update_signing_key.ts` and prints the private key to stdout only — run as above, it never touches the disk. Without `gh`, run the script alone, open **Settings → Environments**, paste the printed PEM (including the `BEGIN`/`END` lines) into both `release` and `release-check` as the environment secret `UPDATE_SIGNING_PRIVATE_KEY`, then clear your terminal scrollback. **Keep an offline backup of the private key** (a password manager is fine): losing it means installs in the field can no longer be updated in place.

Recommended hardening: the `publish` job runs in a GitHub **environment** named `release`, with a required reviewer and a deployment rule that admits only `v*` tags. That is the manual gate: a complete draft is built and tested, then someone approves publication. Without protection rules the job runs immediately.

The update signing key is read by `validate` before anything is built (so a missing or mismatched key fails in seconds) and by `publish` to sign the manifests. Each job reads it from its own environment: `publish` from `release`, behind the reviewer, and `validate` from `release-check`, which has no reviewer so the build starts right away. Both admit only `v*` tags. Do not also keep it as a repository secret: any workflow that someone with write access pushes could read it there.

### Losing or rotating the key

An install trusts only the key it was built with. There is no in-band rotation:

- **Lost or leaked key.** Generate a new one with `--force`, and tell users to install the next release by hand from the release page. Installs on the old key will refuse every update signed with the new one — which, for a leaked key, is the point.
- **Planned rotation.** Ship one release built with the *new* public key but signed with the *old* secret (the **Check the update signing key** step will refuse it, so that one release needs that check bypassed), then switch the secret. Installs that took the bridge release accept the new key from then on.

`generate-update-signing-key.mjs` refuses to replace a real key without `--force` for exactly this reason.

## OS code signing

The release workflow signs with a certificate when its secrets exist, so a release never waits on one. It logs which mode it is in. The macOS app is signed either way: with no certificate it is signed ad hoc, which names no publisher but seals the bundle. Without a seal macOS calls a downloaded copy damaged and does not give the app its keychain item again after a restart. So the macOS signature of both architectures is verified on every release, certificate or not; a configured certificate is also checked with `stapler` on macOS and `Get-AuthenticodeSignature` on Windows. All of this happens before the draft can be finalized. Add these as repository secrets:

| Secret | Platform | What it is |
| --- | --- | --- |
| `CSC_LINK` | macOS | Base64 of a **Developer ID Application** certificate exported as `.p12` (or an HTTPS URL to it) |
| `CSC_KEY_PASSWORD` | macOS | The `.p12` password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | macOS | Notarization: your Apple ID, an [app-specific password](https://support.apple.com/102654), and your team ID |
| `WIN_CSC_LINK` | Windows | Base64 of a code-signing certificate exported as `.pfx` |
| `WIN_CSC_KEY_PASSWORD` | Windows | The `.pfx` password |

macOS signing needs `CSC_LINK` and `CSC_KEY_PASSWORD`; notarization additionally needs all three `APPLE_*` secrets. With the certificate but without the notarization secrets, the build is signed but not notarized, and the workflow says so. With no `CSC_LINK`, the app is signed ad hoc (`-c.mac.identity=-`) and not notarized, and electron-builder's keychain auto-discovery is turned off so it cannot accidentally sign with an unrelated identity. Adding the secrets is all it takes to sign with the certificate instead.

What to buy:

- **macOS:** an [Apple Developer Program](https://developer.apple.com/programs/) membership (USD 99/year) gives you the Developer ID certificate and notarization. `app/package.json` sets `mac.hardenedRuntime` and `mac.notarize`, and electron-builder activates notarization from the `APPLE_*` environment variables. Signed and notarized builds open without the Gatekeeper workaround. The macOS job builds both architectures in one invocation and the `zip` target beside the `dmg`; that is what produces one `latest-mac.yml` and lets a signed macOS build self-update. An ad hoc signed macOS build stays on the notice-only path: the app updates itself only when it carries a Developer ID signature.
- **Windows:** a code-signing certificate from a public CA. Since June 2023 new OV/EV certificates are issued only on hardware tokens or cloud HSMs, so most can no longer be exported to a `.pfx` for `WIN_CSC_LINK`. The practical options are [Azure Trusted Signing](https://learn.microsoft.com/azure/trusted-signing/) (about USD 10/month; electron-builder supports it through `win.azureSignOptions` plus `AZURE_*` secrets, which needs a small `package.json` change once you have an account) or SignPath's free tier for open-source projects. A signed installer sets `publisherName` in `app-update.yml`, and electron-updater then also checks the Authenticode publisher of every downloaded update.

The signed path has not been exercised in CI yet: expect to iterate on the first signed release (for example macOS entitlements for notarization), and run it on the throwaway repo first.

## Release bundles

Bundles are development builds, with their data in the checkout, unless they are made with `npm run build:app:release`. Both workflows that package the app use it, and the packaged smoke test fails on anything else. To reproduce it locally without opening your own data, run `npm run build:release -- --dir` and then `node scripts/smoke-packaged.mjs`, which uses a throwaway profile. On a Mac without a certificate, add `-c.mac.identity=-` to the first command, as the workflows do.

## Packaged-build hardening

`build.electronFuses` in `app/package.json` flips Electron's fuses when electron-builder packages the app: `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` / `NODE_EXTRA_CA_CERTS` and `--inspect` are ignored; only `app.asar` is loaded, with its integrity checked on macOS and Windows; cookies are encrypted at rest; and `file://` pages get no extra privileges. A side effect for users: a corporate root CA can no longer be added through `NODE_EXTRA_CA_CERTS`. Requests trust the OS certificate store by default, and **Settings › Network** can add a CA file (see [Network](../features/network.md)). The fuses only apply to packaged builds; `npm run dev` is unaffected.

Packaged builds also ignore `APIWEAVE_FRONTEND_DIST` and always serve the renderer they shipped with.

## Rehearsing the update path before users run it

Development builds never check for updates: `app.isPackaged` is false in `npm run dev`, so electron-updater's own `isUpdaterActive()` refuses to check and `UpdateManager.runCheck` short-circuits. Left alone, the first execution of the real download-and-install path is on a user's machine.

`APIWEAVE_DEV_UPDATES=1` lifts both guards. electron-updater then reads [`app/dev-app-update.yml`](../../app/dev-app-update.yml) instead of the packaged `app-update.yml`, and everything downstream — provider, manifest parsing, sha512 verification, signature verification, install-on-quit — behaves exactly as it does in a shipped build. That includes refusing every update while `update_signing_key.ts` holds the placeholder, and refusing manifests signed by any key other than the embedded one.

```bash
cd app
APIWEAVE_DEV_UPDATES=1 npm run dev
```

```powershell
# PowerShell
cd app
$env:APIWEAVE_DEV_UPDATES = "1"; npm run dev
```

Then open **Settings → Updates** and use **Check for updates**. Watch the day's log file (the **Show update log** link in that panel reveals it) for the provider request, the resolved file and the sha512 result.

Two things to know before you read the result:

- **The dev app reports `package.json`'s version.** Against the real repo it will say you are up to date. To see an update offered, temporarily lower `version` in `app/package.json` — don't commit that.
- **Restarting really installs.** On Windows `quitAndInstall` runs the downloaded NSIS installer, which installs to the normal per-user location; on macOS Squirrel replaces the app bundle. That is the point of the test, but it is not a no-op on your machine.

### The throwaway-repo loop

Pointing a dev build at the production repo only tests the read path. To exercise a full release train, publish to a repo you can break:

1. Create an empty public repo, e.g. `apiweave-update-test`.
2. Copy `.github/workflows/desktop-release.yml` into it, and set `build.publish[0].url` and `build.publish[1].owner`/`repo` in `app/package.json` to that repo. Give it its own signing key: run `node scripts/generate-update-signing-key.mjs --force | gh secret set UPDATE_SIGNING_PRIVATE_KEY --repo <you>/apiweave-update-test` in that copy, never in this repo.
3. Set `version` to `0.0.1`, tag `v0.0.1`, push. Install the resulting installer for real.
4. Set `version` to `0.0.2`, tag `v0.0.2`, push.
5. Launch the installed `0.0.1`. It should notice `0.0.2` within the launch check, and — under **Automatic**, or after clicking **Download** — stage it and install on restart.

Point `app/dev-app-update.yml`'s `url` at the same repo to iterate without reinstalling between attempts.

Run this once per release train, not per commit. It is the only thing that catches a provider misconfiguration, and a provider misconfiguration is precisely the failure you cannot repair remotely.

## Pulling a bad release back

Two levers. Reach for them in this order.

### 1. Halt the rollout — fast, reversible, no unpublishing

Run the **Update rollout** workflow (`.github/workflows/update-rollout.yml`) with the tag and `percentage: 0`. It rewrites `stagingPercentage` in that release's manifests and re-uploads them; `version`, `path`, `sha512` and `apiweaveSignature` are untouched, and the signature does not cover the percentage, so no key is needed.

electron-updater compares a hash of a GUID it persists per install against `stagingPercentage / 100`, so:

- `0` admits nobody. Every client stops offering the update at its next check — within ~6 hours, or immediately on next launch.
- Buckets are **stable per install**. Raising 10 → 50 only ever adds installs; it never revokes one.
- Anyone who already updated stays updated. Staging gates *new* updates; it is not a rollback.

This only governs the platforms that read the manifests: Windows, AppImage, and a signed macOS build. An unsigned macOS build and deb/rpm/pacman read `version.json`, which carries no staging — a bad release costs those users a notice they have not acted on, not a broken install. [AppImage managers](#appimage-managers) ignore it too, and do install the release: use lever 2 for them.

Use the same workflow to stage a release deliberately: publish, set `10`, wait, then `100`.

### 2. Move the permalink back — every platform

Mark the bad release as a prerelease:

```bash
gh release edit v0.7.0 --repo Kaysharp42/apiweave --prerelease
```

`/releases/latest` skips prereleases, so the permalink — and with it `latest.yml`, `latest-linux.yml` and `version.json` — resolves to the previous good release again. Both paths recover, and the download URLs already in people's hands keep working, which deleting the release would break.

This does **not** downgrade anyone who already updated. `allowDowngrade` is off, so a client on the bad version simply stops being offered anything until a higher version exists. The fix is always to ship forward.

> Verify this on the throwaway repo before you need it in anger. The prerelease exclusion is documented for `/releases/latest`, but a rollback lever you have never fired is a hypothesis.

### Then ship the patch

Neither lever repairs an install that already updated. Bump the patch version, tag, and let the normal flow carry it — a client on the bad version picks up the higher one at its next check.

## Reading the log

`autoUpdater.logger` is electron-log, scoped `[updater]`. There is one file per day; a day past 10 MiB splits into timestamped chunks, and files older than 14 days are deleted (change it in **Settings › Storage**).

| OS | Path |
| --- | --- |
| Windows | `%APPDATA%\APIWeave\logs\apiweave-main-YYYY-MM-DD.log` |
| macOS | `~/Library/Logs/APIWeave/apiweave-main-YYYY-MM-DD.log` |
| Linux | `~/.config/APIWeave/logs/apiweave-main-YYYY-MM-DD.log` |

**Settings → Updates → Show update log** reveals the file in the OS file manager. The file transport is pinned to `info`, which keeps electron-updater's per-byte-range debug chatter out while still recording every check, resolution, download and error.

Background checks — the one at launch and the recurring one — log their failures instead of surfacing them. A machine that is briefly offline is not a problem report, so the Updates panel stays quiet and the log is the record. An explicit **Check for updates** reports failures on screen, because someone is waiting for an answer.

## Known gaps

- **Certificates are opt-in.** A release built without the certificate secrets names no publisher (the macOS app is signed ad hoc): SmartScreen and Gatekeeper still warn, first installs rely on `SHA256SUMS.txt` (published in the same release) for manual verification, and self-update is not offered on macOS. See [OS code signing](#os-code-signing) for what turns it on. The default policy stays **Notify me** regardless, so a person still approves every new version.
- **`version.json` is not signed.** It only drives a notice that links to the release page, never an install.
- **macOS self-update needs a Developer ID signature.** The app checks its own signature at startup and falls back to the notice-only `version.json` path when it is unsigned or ad-hoc signed. A self-built `.dmg` therefore does not update in place.
- **No channel split.** Prereleases are excluded from `/releases/latest`, so they are invisible to the updater rather than routed to a beta channel. `autoUpdater.channel` is the hook if betas should ever absorb release risk.

## Related

- [Installation → Updates](../getting-started/installation.md#updates) — the user-facing behaviour
- `app/electron/updater.ts` — the update-channel decision, in full
- `app/electron/update_signature.ts` — the update signature check
- `.github/workflows/desktop-release.yml` — the release pipeline
- `.github/workflows/update-rollout.yml` — the staging/kill switch
