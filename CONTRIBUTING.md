# Contributing

Thanks for your interest in making APIWeave better. This page covers how to report issues, request features, submit changes, and where to send security reports.

## Filing Issues

File bug reports on GitHub Issues. Search the existing list first; a duplicate with extra context beats a "+1" comment.

A good bug report includes:

- Steps to reproduce, in order
- What you expected to happen
- What actually happened (error text, screenshots, the renderer DevTools console output)
- Your environment: OS, Node version, desktop app version
- Whether the issue is consistent or intermittent

Attach the app's log file. APIWeave writes one file per day, `apiweave-main-YYYY-MM-DD.log`, to its log folder (`%APPDATA%\APIWeave\logs` on Windows, `~/Library/Logs/APIWeave` on macOS, `~/.config/APIWeave/logs` on Linux); **Settings → Updates → Show update log** opens that folder with today's file selected. It records main-process errors, renderer crashes and update activity. For renderer-side bugs, include the DevTools console output too.

## Security Issues

Do not file security vulnerabilities on GitHub Issues. Public disclosure gives attackers a head start before a fix lands.

Report privately through GitHub Security Advisories for this repository. Include the vulnerability, its impact, and a proof of concept or reproduction steps. We aim to acknowledge reports within two business days and will coordinate disclosure timing with you.

## Feature Requests

Open a GitHub Issue with the `enhancement` label. Describe the problem you are trying to solve rather than the specific solution you have in mind. A clear problem statement often surfaces a better fix, and helps others see whether they share the need.

## Pull Requests

Open a pull request against the `main` branch. For development setup, scripts, lint, test, and build commands, see `AGENTS.md` at the repo root and the area guides it links to. They are the source of truth for the development workflow and are updated as the project evolves; this page does not duplicate them.

Development builds keep their data in `app/.dev-profile/`, apart from an APIWeave you have installed. Read [Never touch the installed app](AGENTS.md#never-touch-the-installed-app) before running or packaging the app, and make sure any coding agent you use has read it too.

Before opening a PR:

- One focused change per PR. Stack larger work as a series of smaller PRs.
- Match the existing code style. Lint and typecheck must pass cleanly.
- Add or update tests for the change.
- Update docs under `docs/` when user-facing behavior changes.

The PR description should explain the why. The diff already shows the what.

## Publishing A Release

1. Update the version in both `app/package.json` and `app/package-lock.json`, then merge the release commit into `main`.
2. Update `CHANGELOG.md`, `ROADMAP.md`, and any support or known-limitations docs, then merge those changes.
3. Work through the release checklist for the current cut — for 1.0, the [1.0 release checklist](docs/plans/1.0-release-checklist.md). It covers the clean-machine matrix, the previous-version upgrade, the update and rollback rehearsals, and the first signed/notarized build.
4. Tag that commit with a semantic version such as `v1.0.0` and push the tag. The workflow verifies that the tag is on `main` and matches the package version, then builds a **draft** release.
5. Test the draft on clean machines for each supported platform — Windows 10/11, macOS 13/14/15, Ubuntu 22.04/24.04, Fedora, and Arch — and run the update path from the previous release once per release train. The `publish` job waits for approval in the `release` environment; approve it only after those checks pass.

The workflow publishes Windows x64, macOS Intel and Apple Silicon, and Linux x64 installers, plus the headless `@apiweave/cli` package. Linux includes AppImage, Debian, RPM, and Pacman formats. Release notes are generated from merged changes and every release includes SHA-256 checksums. The packaged smoke test proves the app launches; it does not prove an install or an upgrade.

## Code of Conduct

Participation is governed by the Contributor Covenant. Read the full text at [contributor-covenant.org](https://www.contributor-covenant.org/). Report conduct violations to the maintainers privately.

## Related

- [Project README](README.md)
- [Documentation Hub](docs/README.md)
- [AGENTS.md](AGENTS.md) — developer workflow
