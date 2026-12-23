# APIWeave · First launch and What’s new

**Product and implementation spec · Built, except the open items in section 6**

**Decisions:** optional setup in any order · quiet notice after upgrading · deferred settings stay in Settings with a count.

Someone opening APIWeave for the first time should be able to create a workflow immediately. Someone returning after an upgrade should be able to finish their work, then find every change since their previous version and decide which settings to review.

The four images are screenshots of the built app. **1.7.0 stands in for the next release:** they were taken with the [changelog](../../CHANGELOG.md)’s **Unreleased** section numbered 1.7.0, and the Home one uses test data.

## 1. First launch · Home

![Home offers New workflow, Start tutorial and Open from git above four optional setup tasks.](onboarding/welcome.png)

Use the existing [empty Home](../features/app-tour.md#home-with-no-workflow-open). Show the checklist below the three current actions once the personal workspace is ready. Keep **New workflow** primary. **Start tutorial** opens the bundled [lesson library](../features/tutorials.md); **Open from git…** opens the existing clone flow for someone joining a team. Never require sign-in, a sample run or an external connection.

**Interaction:** choose any row. Open the existing destination with a **Back to setup** link that restores the row and keyboard focus. Show the current state on return. A check means the app can confirm the result. Opening a page, closing a sign-in dialog or cancelling a save earns no check. No percentage or requirement to finish every row.

| Task | Destination and user decision | What to show on return |
| --- | --- | --- |
| Choose a theme | [Settings → Appearance](../features/appearance.md). Use the existing previews; **Follow system** is valid. | Current theme name. Keep the system choice unless changed. |
| Connect an agent | [Settings → MCP server](../features/mcp-integration.md#connect-your-agents). Explain that an agent can read, edit and run workflows. Enable the local server, choose a client, review the file and select **Connect**. | Distinguish **Server off**, **Server on · No client configured** and **Client configured**. Prompt to restart the client and call `server_info` to verify. An entry that points at an old launcher reads **client entry out of date**. A config entry alone proves no live connection. |
| Sign in to GitHub or GitLab | [Settings → Git accounts](../guides/git-workflows.md#git-accounts). Choose GitHub or GitLab, confirm the host and complete the CLI’s browser sign-in. | Show the confirmed account or **Sign in**. On missing `gh` or `glab`, keep the existing installation help and **Refresh**. Offer the remote URL route below. |
| Sync this workspace | [Settings → Workspace → Version history (git)](../guides/git-workflows.md). Name the workspace. Choose **Track this workspace** for local history. For sync, create a repository or connect a remote URL and select a branch. | Show **Local only**, **Tracked locally** or the existing sync indicator. A signed-in account does not imply a linked remote. Show actual pending changes, conflicts and errors. |

**If setup stalls:** keep the existing panel’s error and retry action. For example, a missing Node.js 20+ prevents launcher setup; missing Git prevents tracking. A failed push may leave a working local repository. Resume at the failed step without recreating a repository. Never connect every client, change a file, create a repository or push on behalf of someone who only opened the checklist. Explain automatic commits and pushes before connecting a remote.

**Leaving:** **Skip setup** hides the checklist immediately and for good. So does Home finding a workflow in the workspace, whether created, imported or cloned: from then on Home belongs to the runs table. Until one of those happens the checklist stays, across launches too, so quitting halfway through setup loses nothing. While the user is following a setup link, keep the return link available. Add **Settings → Getting started** to reopen the same list at any time, including on an existing installation. Resolve sync against the current workspace each time. Keep Network, Browser, Agents, Canvas and other preferences in their existing panels, reachable through Settings.

## 2. First launch after upgrading · Quiet notice

![A compact Home notice reads APIWeave 1.7.0 installed, with one new setting, What’s new and a close button.](onboarding/notice.png)

**Home’s runs table stays exactly as it is.** The headline, the **By workflow** and **By API call** tabs, search, filters, sort and each workflow’s strip of recent runs do not move or change. The notice is one row between the headline and the tabs, and the table gives up one row of height for it until the notice is opened or closed. The setup checklist never appears beside the table: it exists only while the workspace has no workflows, when there is no table to show.

Show the row **after the new version is running**. Leave the existing [download and install UI](../reference/release-and-updates.md) alone. Never open a dialog, switch tabs, interrupt a run, take focus or play a sound. If the app restores the canvas, wait for Home. Keep **What’s new** available in **Settings → Updates** even if Home is never visited.

| Event | Result |
| --- | --- |
| Update available, downloaded, cancelled or installation failed | Existing updater only. Preserve the previous version and any pending notice. |
| New installed version, including a patch or manual upgrade | One notice for the whole interval. Omit the setting count if zero. Use singular/plural labels. |
| **What’s new** from either location | Open the complete interval and clear its notice. Preserve that interval for reopening. |
| Close (accessible name **Dismiss update notice**) | Hide this notice across launches. Leave all settings untouched and the history available. |
| Another upgrade before the notice is opened or dismissed | Extend the pending interval through the newest installed version. Keep one notice. |
| Restart on the same version | Keep a pending row in place. Never recreate a dismissed row. |

## 3. What’s new · Read every change

![What’s new shows the version range, security actions, a Storage setting with Configure now and Later, and expandable release details.](onboarding/changes.png)

Open in **Settings → Updates → What’s new**. Start with the actual previous and installed versions. Show security actions first, then actionable settings, then the full release entries. Preserve the full text of every security notice and remediation under **Read all notices**. **Expand all** includes these notices. Highlight any irreversible changes and state when they occurred. Information needed *before* installation also belongs in the pre-install release notes.

**Range example:** a user on 1.6.0 who installs 1.7.0 sees every published release in `(1.6.0, 1.7.0]`, including intervening patches. Group newest version first, preserve the changelog’s categories and bullet order within each version. Include additions, changes, fixes, removals, deprecations and security entries whenever present. No arbitrary item cap or external link required to finish reading. Offer **All releases** for earlier history.

**Configuration example:** “Storage · Choose how long to keep runs, screenshots, backups and logs. Passed-step screenshots now default to the latest 10 runs per workflow.” Make clear that **Later** saves a reminder only. It cannot pause cleanup, undo a database upgrade or recover deleted screenshots.

| Action | Behavior |
| --- | --- |
| **Configure now** | Open the existing section at the relevant control. Preserve the release, scroll position and expanded groups for **Back to What’s new**. Keep the panel’s own validation, save behavior, deletion preview and confirmations. |
| **Later** | Save the item immediately, change its action to **Saved for later · Undo**, announce the updated count and keep the reader in place. |
| Already configured | Show the feature in the release details. Never guess from a default value that a choice was made. **Not built:** a **Review** action, since no listed setting records whether its value was chosen. |
| Leave without choosing | Keep the item available in the release history. Only an explicit **Later** adds it to the saved list. |

## 4. Settings → Updates · Saved for later

![Updates contains a Saved for later count of one, with Dismiss and Configure now for Storage.](onboarding/later.png)

Show **Saved for later (N)** below installed-version controls and mirror the count beside **Updates** in the Settings navigation with an accessible label, e.g. “Updates, 1 setting saved for later.” Hide the count and section when empty. No startup reminders, timers or notifications.

- Persist across restarts, workspace changes and further upgrades. One entry per setting decision. Repeated mentions link to the current control. A genuinely different decision gets a separate ID.
- **Configure now** from this list returns here. Remove an entry after a confirmed relevant save, including a save made through ordinary Settings. Cancelling, navigating away or failing to save leaves it intact. If the current default suits the user, **Dismiss** clears the reminder without changing the setting. Offer **Undo**.
- If an option is permanently removed, retire its reminder and retain the historical text. Never present a broken link. **Not built:** a reason beside a temporarily unavailable option; no listed setting can be unavailable.

## 5. Implementation contract

### Launch and local state

Use the main process’s knowledge of whether the local profile was just created, captured **before** default workspace seeding. An empty workspace, missing renderer preference or reinstall retaining data is insufficient evidence of a new user. Wait for successful startup, including database upgrades. Keep state local to the app profile, outside workspace Git sync, exports and MCP.

| Profile at startup | Decision |
| --- | --- |
| Newly created | Offer setup once and record the installed version as the baseline. Suppress historical notices. |
| Existing, trustworthy previous version available | Compare installed and previous versions using semantic version precedence. On increase, retain the interval and mark it pending. |
| Existing, no reliable previous version on rollout | This is everyone’s first update to the release that adds this feature: earlier versions never recorded one. Show a quiet **What’s new in {installed}** notice for the installed release only. Offer **All releases**. Never invent a starting version or replay first launch. |
| Downgrade, development placeholder or invalid version | Suppress new prompts and preserve the highest valid baseline. Avoid replay on re-upgrade. |

Persist only the setup-offered flag, highest successfully launched version, latest interval (starting version may be unknown), notice visibility and saved setting IDs. Update the version and pending interval together so a crash cannot lose the notice. Clear the setup flag on Skip, or once Home finds a workflow. Use one owner across windows. A state read failure must leave the app usable and must not overwrite saved choices.

### Release content and authoring

1. Use [CHANGELOG.md](../../CHANGELOG.md) as the single source of release prose. Bundle numbered sections with the desktop app for offline access. Exclude **Unreleased**, retired material and future versions. Render safe text, lists, emphasis, code and approved links; never execute embedded HTML or commands.
2. Maintain a small reviewed mapping for actionable changes only: release version, stable decision ID, user-facing label, one-line effect/default, destination section and optional control anchor. Example for the mockup: `1.7.0 | storage.retention | Storage | storage`. Only ship it when that release is finalized. Use the existing [settings registry](../../app/src/constants/appSettingsSections.ts) to validate destinations. Never derive navigation or executable actions from prose.
3. During release preparation, check that the package version has a numbered entry, compare the rendered bullets to the source, verify setting IDs and destinations, and document removed controls. Resolve the current 1.6.2 changelog gap before treating that range as complete. If an installed build lacks notes, say **Release notes unavailable for {version}**, show known entries and offer the project changelog. Keep Settings usable.

### Layout and access

Follow [DESIGN.md](../../DESIGN.md) and the [component inventory](../../app/DESIGN_SYSTEM.md#component-inventory). Use `PageRouteFrame`, `PageColumn`, `PageTitle`, `Panel`, `Button` and `IconButton` where applicable. Keep the existing canvas mounted. Use the 880px settings column, theme tokens, Lucide icons and existing type scale. Keep visual order and tab order aligned. At narrow widths or 200% zoom, wrap actions below descriptions and allow long names to break. Never hide **Skip setup**, **Later** or close behind hover.

Use semantic lists and headings, keyboard-operable disclosures with `aria-expanded`, visible focus and a polite status announcement for saved counts. Restore focus to the initiating control on return, or to the next item or heading after removal. Respect reduced motion, WCAG AA contrast and all theme choices.

## 6. Delivery checklist

Each phase ends with a usable result. The first-launch work and release content can proceed independently. The notice needs both the launch state and release reader. Saved settings depend on working destinations and save confirmation.

### A · Launch state

- [x] Trace profile creation, startup success and version reporting in Electron. Reuse the installed version shown by `UpdateSettingsPanel`; exclude downloaded target versions.
- [x] Implement the local state and startup decisions above. Establish how existing profiles report a previous version before shipping the first notice.
- [x] Test fresh vs existing profile, same-version restart, missing version, downgrade and two upgrades before opening Home.

### B · First launch

- [x] Extend `HomePage` and its empty state. Reuse the existing new workflow, tutorial and clone actions. Add Skip and the persistent Getting started destination.
- [x] Wire Appearance, MCP server, Git accounts and workspace Version history. Restore focus and refresh status on return, including account changes and workspace switches.
- [x] Test skip/reopen and each row’s states.
- [ ] By hand, from setup: a cancelled login, tracking without a remote and a failed remote connection.

### C · Release reader and notice

- [x] Bundle release text and validate the setting mapping during release preparation. Add a fixture with several patch releases, security instructions and one configurable setting.
- [x] Implement version selection, all-release history, expandable sections and the missing-content state in Updates. Check `1.9.0 → 1.10.0` and excluded **Unreleased** content.
- [x] Add the Home notice, close behavior and permanent Updates entry. Test the dismissed notice and skipped versions.

### D · Configure now or later

- [x] Add setting links, contextual return navigation, deferred list, count and undo. Use Storage as the first test case. Verify that navigation never changes retention.
- [x] Connect confirmed preference changes to reminder removal. Cover retries, unchanged defaults, duplicates, removed options and settings saved outside What’s new.
- [x] Verify list persistence after relaunch, and that opening a setting without saving keeps the reminder.

### E · Release sign-off

- [ ] Exercise a clean install and a retained profile on macOS and Linux (done on Windows). Verify desktop update and manual-install paths where supported. Use test profiles and disposable repositories.
- [x] Check narrow windows and the dark and light themes.
- [ ] Check keyboard-only use, a screen reader, 200% zoom and reduced motion. Verify no loss of unsaved canvas edits.
- [x] Update [installation](../getting-started/installation.md), [app tour](../features/app-tour.md) and [release instructions](../reference/release-and-updates.md). A test enforces the release notes and new-setting mappings.
- [x] Run affected tests, typecheck, lint and type audit per the repo guide.
- [ ] Verify a packaged build displays all included changes offline. Checked so far in the production bundle run by Electron, not an installer.

**Ready to ship when:** a first-time user can start work in one click, an upgraded user can read every intervening release without leaving the app, and a deferred setting remains findable until the user resolves it. No path silently opts anyone into an integration.

## Visual direction: Quiet precision

Keep the familiar workspace in view. A single column and carefully aligned edges let the eye move from the task to its action without searching across the window.

Use the theme’s accent sparingly. A single filled button marks the most useful next step. Fine neutral lines separate choices, and text gives each state a name.

Set short headings in DM Sans. Reserve monospaced figures for versions and measured values. Give each row enough space for a second line without breaking the rhythm.

The craft is in the small adjustments: align icon centers to labels, repeat the same inset across sections and keep actions in a predictable column. Preserve that alignment as labels wrap or the window narrows.
