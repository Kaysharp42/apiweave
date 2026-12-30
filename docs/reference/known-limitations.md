# Known Limitations

*What APIWeave 1.x does not do, and the platform, network, sync and security
boundaries to plan around. A later 1.x release may remove a limitation, but the
compatibility policy does not require it.*

## Table of Contents

- [Platform Support](#platform-support)
- [Signing and Updates](#signing-and-updates)
- [Git Sync](#git-sync)
- [Imports](#imports)
- [Network](#network)
- [Browser Steps](#browser-steps)
- [Execution](#execution)
- [Web Interface](#web-interface)
- [MCP and Agents](#mcp-and-agents)
- [Secrets and Local Data](#secrets-and-local-data)

## Platform Support

| Platform | What 1.x supports |
| --- | --- |
| Windows | Windows 10 or 11, x64. There is no 32-bit or Windows on Arm build. |
| macOS | macOS 13 Ventura or newer, on Intel and Apple Silicon. Electron 44 does not run on macOS 11 or 12. |
| Linux | x86_64 with glibc 2.34 or newer (Ubuntu 22.04+, Debian 12+, Fedora 35+). There is no Linux arm64 build. |
| CLI | Node.js 22.15 or newer (on the 23 line, 23.10 or newer). The `@apiweave/cli` tarball runs without Electron and without an APIWeave data folder. |
| MCP launcher | Node.js 20 or newer on the `PATH` your MCP client runs with. Only the stdio launcher needs it; the direct HTTP config does not. |
| Source builds | Node.js 22.22.2 or newer (on the 24 line, 24.15 or newer; 26 or newer) and npm. On Linux, `node-pty` builds a native addon, so a C++ toolchain is needed (`build-essential` on Debian/Ubuntu, or `make`, `python3` and `g++`/`clang++`). The prebuilt installers do not need it. |

The Linux AppImage needs FUSE 2, or `--appimage-extract-and-run` where FUSE is
unavailable. On Arch, the `.pacman` package has no FUSE requirement and is the
recommended artifact.

## Signing and Updates

- **Certificates are opt-in.** A release is signed with a certificate only when
  the project's certificate secrets are configured: `CSC_LINK` and
  `CSC_KEY_PASSWORD` for macOS, the three `APPLE_*` secrets for notarization,
  and `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` for Windows. Without them
  Windows SmartScreen may warn, and the macOS app is signed ad hoc: macOS asks
  you to allow a downloaded copy with **Open Anyway**, and asks for your
  keychain password on the first start after each update. See
  [Installation on macOS](../getting-started/installation.md#macos).
- **macOS self-update requires a Developer ID signature.** A signed and
  notarized build downloads and stages its own update. An ad hoc signed build
  tells you about a new version, and you download and install it yourself.
- **Windows and the Linux AppImage self-install.** The `.deb`, `.rpm` and
  `.pacman` packages are notice-only: the operating system's package manager
  owns those installs, so the app links to the release page instead of replacing
  them.
- **AppImage managers skip the app's update checks.** AppImageUpdate, AppManager
  and similar tools install the latest release without verifying the update
  signature or following a staged rollout.
- **`version.json` is not signed.** It only carries the version and tag for the
  notice shown on platforms that cannot self-update; it never drives an
  install.
- **There is no update channel split.** Prereleases are excluded from
  `/releases/latest`, so they are invisible to the updater rather than routed to
  a beta channel. There is no stable/beta switch in the app.
- **A client never downgrades.** Moving the release permalink back stops new
  offers, but a machine already on a bad version stays there until a higher
  version is published. The fix is always to ship forward.
- **Update signatures are mandatory.** Every install trusts the Ed25519 public
  key compiled into it. A local or development build that still carries the
  placeholder key refuses every update, and an update whose per-file signature
  does not match is never installed.

The default policy is **Notify me**. **Automatic** is offered only where the
platform can self-install.

## Git Sync

- **One branch open per workspace at a time.** Switching replaces what the
  workspace shows, so two people or agents on one device cannot work on two
  branches of the same workspace at once.
- **Following your code goes by branch names.** APIWeave matches a code
  branch to the workspace branch of the same name, and a name that differs only
  in case counts as the same. It looks only at the open
  workspace, about every 5 seconds while the window is visible. A repository
  that stores its refs as reftable has no branch APIWeave can read.
- **The pull request line can miss or mislead.** A pull request opened from a
  fork into the upstream repository is not found. When a branch name is used
  again, an older merge under that name can be shown.
- **One code folder per workspace.** APIWeave follows the folder you linked,
  not the repository's other worktrees.
- **The pull request line needs a signed-in account.** It comes from GitHub or
  GitLab through `gh` or `glab`, for the `origin` of the code folder, and can be
  a minute old. Without an account for that host, or when the host cannot be
  reached, nothing is shown.
- **The code folder's `origin` address is read as written.** An SSH host alias
  from `~/.ssh/config`, such as `git@github-work:acme/shop.git`, or a
  `url.<base>.insteadOf` rewrite names a host that no signed-in account matches,
  so no pull request line is shown.
- **Branches merge into the main one only.** APIWeave updates a branch from the
  main branch and merges it back; merging between two side branches happens in
  your git tool. A pull request is opened on the host's page and followed there.
- **The review is a list, not a diff.** It names what changed; it does not show
  the old and new values. Read those in the pull request or with git.
- **Switching and creating branches can be refused.** Both are refused while a
  run or a browser recording is in progress or an agent is in the middle of a
  change. A switch is also refused while a merge is waiting, or when the target
  holds another workspace. A branch that holds a record you have since moved to another
  workspace cannot be opened until you move the record back.
- **Deleting a branch needs the remote.** When the workspace has a remote, it
  must be reachable, even for a branch that was never pushed.
- **The limit on kept runs counts every branch.** A workflow keeps a set number
  of runs across all its branches, so many runs on one branch can push out the
  oldest ones of another.
- **Snapshot baselines are shared by every branch.** A `matchesSnapshot`
  baseline is kept per workflow, step and rule in the local database, like a
  secret's value, not per branch. Accepting a snapshot on one branch changes
  what the next run of that workflow compares against on every other branch,
  the main one included. After switching back, accept the snapshot again on the
  branch you are on.
- **A typed-in credential can be lost between branches.** A credential APIWeave
  recognises in a request is never written to git. If the other branch has the
  same workflow without that request, the request comes back with `<SECRET>` in
  place of the password. Use `{{secrets.NAME}}` instead.
- **Local version history is not git history.** A workflow's version history
  stays in the local database. The git repository holds the workspace's current
  records and their commits, not the app's revision snapshots.
- **Only some data belongs in the repository.** It holds the workspace,
  projects, workflows, workspace-scoped environments and node presets. It never
  holds secret values, ciphertext, keys, the local list of stored secret names,
  run history, agent sessions, workflow revisions or user-scoped environments.
- **One remote per workspace, and only committed changes travel.** Auto mode
  commits about 30 seconds after the last edit; manual mode commits only on
  **Sync now** / **Commit now**. A machine that has not pushed has not shared
  the change.
- **Git must be installed.** `gh` and `glab` are optional, and a GitLab sign-in
  needs GitLab 17.9 or later plus a `glab` whose account output APIWeave can
  read.
- **One GitLab account per host.** `glab` keeps a single signed-in account for
  each GitLab host, so APIWeave can use only that one there. Signing in to a
  second account on the same host replaces the first in `glab`, and a workspace
  set to sync as the earlier account reports it as unavailable until you sign
  in as it again. GitHub accounts are not limited this way.
- **Repository and owner lists have caps.** When you connect a remote or open
  from git, the list holds the account's 500 most recently active repositories,
  none archived. The owners offered for a new repository are your account plus
  your first 100 GitHub organizations or GitLab groups. A list that reaches a
  cap says so. Use **Use a URL instead** for a repository that is not listed.
- **The root `.gitattributes` is APIWeave's.** Every commit of APIWeave writes
  the file as `* text=auto eol=lf`, so lines you add to it are overwritten.
- **The clone is APIWeave's.** The repository at `<userData>/git/<workspace id>`
  is the app's working copy. Do not edit or commit in it by hand, and set its
  remote through **Connect to remote** / **Disconnect**.
- **The format moves forward only.** Version 3 is written; versions 1 and 2 are read and
  upgraded on the next commit; a repository written by a newer APIWeave is
  refused with a message to update. APIWeave 1.6 and earlier cannot open a
  version 3 repository.

## Imports

- **Postman Collection v2.1 only.** Collection v1 and v2.0 files are refused
  with a request to re-export. A Postman environment export is optional.
- **Some Postman auth is not converted.** Bearer, Basic, API key and OAuth 2.0
  client credentials or authorization code with PKCE import. Digest, Hawk, AWS
  Signature, NTLM, Akamai, JWT, OAuth password and OAuth implicit requests are
  imported without auth, with a warning.
- **Postman scripts are not executed.** Common test patterns (status checks and
  simple response-value extraction) are converted. Pre-request scripts and any
  other test script are kept word for word as notes; collection-level and
  folder-level scripts are kept in the project or workflow description. Port
  them to the request's **Scripts** tab by hand.
- **Variables do not pass between imported workflows.** An extracted variable
  lives in the workflow that extracted it. Keep a login and its dependent
  requests in one folder/workflow, or connect them with **Call workflow**.
- **HAR import is linear.** The import dialog offers only the linear mode it
  performs: recorded requests become one start-to-end chain. There is no
  parallel HAR import.
- **OpenAPI 3.0/3.1 and Swagger 2.0 only.** Swagger 1.0 is not supported. A
  `$ref` to another file is not fetched, and a converted response schema larger
  than 256 KB is not attached.
- **cURL commands become nodes, not a workflow.** Pasting cURL commands in the
  **Add nodes** panel parses them into request nodes; it does not create a
  workflow.

## Network

- **HTTP and HTTPS proxies only.** Every request is tunnelled through the proxy
  with `CONNECT`; proxy credentials are sent as Basic `Proxy-Authorization`.
  SOCKS proxies, and NTLM or Kerberos proxy authentication, are not supported.
- **The desktop app ignores proxy environment variables.** `HTTP_PROXY`,
  `HTTPS_PROXY` and `NO_PROXY` in the app's own environment have no effect;
  configure the proxy in **Settings → Network**. `apiweave run` does read those
  variables and also takes `--proxy`.

Private certificate authorities, the operating system certificate store and
client certificates (mTLS) are supported for requests, and configured in the
same settings page or through the CLI flags. Client certificates also reach
browser steps, for the exact hosts they name; trusted CAs do not, because the
browser uses its own trust store. A portless entry covers port 443 only in the
browser, and a wildcard host entry is skipped there.

- **Snapshot baselines do not travel in `.aweproject` exports.** The app keeps
  them in its local database; the CLI keeps them in `.apiweave-snapshots.json`,
  which is meant to be committed beside the workflows it runs.
- **gRPC only goes through an `http://` proxy.** gRPC calls and schema discovery
  use the configured proxy, but an `https://` one cannot carry them, and the
  node fails saying so. TLS to the target stays end to end inside the tunnel,
  `NO_PROXY` applies, and the CA, client certificate and TLS verification
  settings are used as before.
- **gRPC is unary or server streaming.** A client-streaming or bidirectional
  method is refused, and a server stream is a bounded probe: it captures at most
  1 MiB of decoded responses and closes on the finish rules, the response limit,
  the deadline or the server ending the stream.

## Browser Steps

- **One browser per run, and one page for all its steps.** The first browser
  step launches it, every browser step of the run shares that page, Call workflow
  children included, and the run closes it at the end. Because the steps share a
  page they must form a single ordered chain: steps on parallel branches are
  reported as `browser_parallel_branches`, and a load run refuses a workflow with
  browser steps. The run is recorded complete before the browser finishes
  closing, so a headed window can linger briefly after the run reads finished.
- **Chrome, Edge, and Playwright's Chromium and Firefox.** Firefox means the
  build Playwright downloads, not the one you browse with. Safari and WebKit
  are not supported.
- **Firefox's own limits.** A `NO_PROXY` entry with a port is not honoured,
  and that page uses the proxy. An error answer with an empty body (a bare
  404 or 500) opens as a blank page: the navigate step passes, run history
  keeps the address, and a check that something is not visible passes there.
  A frame that failed to load is painted over in the screenshot, so the
  screenshot keeps the rest of the page. **Settings > Browser** shows the
  same not-found warning and install command before installing whether
  Playwright Firefox is missing or its system libraries are missing, because
  detection only reports which browsers start; installing and letting
  APIWeave start it once shows the launch error, and a run or the CLI's
  `--browser firefox` names the missing-libraries command.
- **A crashed cross-site iframe ends the step.** In Chromium, when an iframe from
  another site crashes (an advert, for instance), the page stops answering and
  the step fails with `the page crashed`.
- **One page at a time.** Popups and new tabs are not supported: a step that opens
  one closes it and fails with "the step opened a new tab or window". A window
  that opens while the step's evidence is taken fails that step too, and one that
  opens later stops the next step before it acts. When a window cannot be closed,
  later steps do not run until it is gone; a window that opens after the last
  step's final check is not reported.
- **No file upload, download or drag and drop.** None of the three has a step.
- **No visual diffs.** A step compares text, field values and visibility; there
  is no pixel comparison and no baseline image.
- **Every run starts signed out.** The browser opens a fresh, empty profile, so
  the user's own browsing data, logins and extensions are never touched, and
  there is no saved login state to reuse. Sign in with steps, ideally once, in a
  sub-workflow called through Call workflow.
- **Runs are not isolated from the application's own session rules.** Each run
  has its own browser profile, but the application under test sees the same
  account. If it allows one session per account, or ends the older session on a
  new sign-in, two runs that sign in with the same account (up to four run at
  once) can sign each other out mid-run. Wait for one run to finish before
  starting another that shares its login, or give each its own test account.
- **The proxy and client certificates reach the browser; trusted CAs do not.**
  The proxy configured in **Settings → Network** — or `--proxy`, `HTTPS_PROXY`
  and `NO_PROXY` on the CLI — is used by browser steps, recording, re-pick and
  re-record as well as by HTTP nodes. A configured client certificate is
  presented to the exact host it names (port 443 when it names none; a wildcard
  entry is skipped). Trusted CAs are not passed to the browser, which uses its
  own trust store, so a dev server with a private CA needs that CA installed
  there, or `--insecure` on the CLI to skip verification. A client certificate
  does not make the browser trust that CA. A proxy login is Basic only (like
  HTTP nodes), and a wrong login fails with `Browser step: the proxy refused
  its login. Check the proxy settings, or --proxy.`
- **A screenshot covers only part of what the page displays.** Password fields
  are painted over, in every frame, and so is every field a secret was typed into
  and every element showing a value the run masks — a secret, a typed password, an
  OAuth token — because an image cannot be masked after it is taken. A value of
  four characters or more is looked for in the text of each element, field values
  and placeholders, list options, the alt text of an image that did not load and
  CSS `content`, in the page, its iframes and open shadow roots, whatever the
  spaces, line breaks and invisible characters between its words. A value of 12 or
  more characters, or of 6 or more that are not all letters, is also found in
  another case, with spaces added or left out, and split over elements. So a page
  that shows `hunter 2.0` has it painted when `hunter2` is a secret.

  **These can stay visible, in screenshots and in videos:**

  - a secret in an image, a canvas, a video or a PDF;
  - a secret inside a closed shadow root, which script cannot read;
  - a secret shown encoded (base64, URL encoding), only partly, with other visible
    characters inside it, or in an order the page's styles change;
  - a secret made by a CSS counter or a list marker, or drawn with an icon font;
  - a secret shorter than four characters;
  - a secret of fewer than 6 characters, or of fewer than 12 that are all letters
    (`admin`, `password`), when it is split over elements or written in another
    case (a change of case made by CSS alone is found within one element);
  - a secret split between two frames;
  - a copy of a secret that a style draws away from the text, such as
    `text-shadow` or `-webkit-box-reflect`;
  - a secret shown by a running view transition, or by a popover that is closed
    and opened again while the picture is taken;
  - other sensitive text that is not a value the run knows.

  There is no screenshot when the app sees that it cannot paint a value over: the
  value moves while the picture is taken, it is in CSS `::before` or `::after`
  content, the page's root element is zoomed, or a mark cannot be found. The step
  then says which. A filled password field shows only dots, so a value in it does
  not count here: the screenshot is kept when the page moves or is zoomed. A value
  found on a page also costs the step's moving pictures. A page whose text cannot
  be read, because it takes longer than 2 seconds or is more than 5 million
  characters, gets neither. A page that changes its text, rewrites a secret field
  or replaces its frame in the instant before a screenshot can still show the
  value, and in Firefox a movement is not always noticed.

  Matching can also paint or drop more than needed. A secret such as `123456` is
  found in page links that read 1 2 3 4 5 6. A secret that is an ordinary user
  name can cost screenshots on a page that shows that name on something moving.

  A
  step's screenshot is stored with the run and never travels in an
  export; `apiweave run --evidence-dir` writes it and the ARIA snapshot to disk
  for the reports to link, `browser_inspect` takes one only when asked, and hands
  it to the agent without storing it.
- **Recording covers one page.** Actions in a popup or a new tab, the recorder
  toolbar's checkbox-state and ARIA snapshot checks, and other interactions the
  recorder cannot capture safely are saved as blocking **Needs review** steps,
  with a warning toast once per recording. In Firefox a recorded navigation to a
  page that did not open, or did not answer in time, is saved as
  `processing-error` without an address. See the
  [Needs review](../features/browser-steps.md#needs-review) section.
- **Scrolling to an element first has limits.** The recorder notes where you
  scrolled only when the scroll is yours — wheel, touch, scroll keys or
  scrollbar — and only up and down: sideways scrolling is not noted. A field
  that is `display:none` or missing until you scroll is still not found (one
  hidden with `visibility:hidden` is found). A scroll of the page around an
  iframe is not noted for steps inside it. A closed shadow root is not seen.
  No mark is recorded when you click anywhere else or press any other key, even
  Shift or Alt+Tab, between the scroll and the element, so scroll again just
  before you use it. Nor is one recorded after Page Down inside a text field,
  after a wheel with the pointer over a fixed header, or after dragging the
  scrollbar of a right-to-left box. Scrolling can feel less smooth on a slow page while
  recording. For a step added by hand or an older recording, turn on **Scroll
  to it first** on the step that opens the list, never on the option.
- **Uploads are not replayed automatically.** A file chosen for an upload is
  saved as a blocking **Needs review** step with no file name stored, not as a
  fill step or a reusable upload; browser steps still have no upload action. A
  check whose expected text would hold a secret, or a password field's value, is
  dropped instead.
- **Needs review steps block a run.** Both the desktop app and `apiweave run`
  refuse until each step is repaired or deleted. The `input-before-recorder` and
  `delivery-unproven` steps store no target, keys or text, so **Re-pick element**
  is not offered: compare the steps with what you did, re-record the affected
  part, or delete the step only when safe. An `ambiguous-target` step is one
  whose element nothing on the page tells apart from others like it; re-pick it
  or describe it by what is around it. See the
  [Needs review](../features/browser-steps.md#needs-review) section.
- **A page-started navigation is recognised from its request.** The recorder
  drops an **Open a page** step for a navigation it can tell the page started:
  a POST, a GET with a `Referer` that began within 1 second of an action or
  directly follows a page-made navigation, or a request or in-place change
  within 1 second of an action; an address that changed in place warns
  nothing. A browser reload or Back after that window records **Open a page**
  again. A person who opens an address within 1 second of a choice or tick
  loses that **Open a page** step; the next step then fails unless both
  pages look alike. After a click, key press or typing it can be lost for up
  to 5 seconds, without a warning, because Playwright itself treats it as
  caused by the action. A page that sends no `Referer` and
  navigates later than a second after the action still records **Open a
  page**. When a document navigation is dropped only because of the timing,
  the recording warns once: "An address opened right after another action was
  not recorded. If you opened it yourself, add an Open a page step."
  Recordings made before this change keep any extra **Open a page** after a
  choice that submits its form; delete it or re-record that part. A choice
  that saves for more than 1 second and then reloads the page records an extra
  **Open a page** step.
- **Waiting for requests that begin during or after an action has limits.**
  After a click, key press, choice, tick, untick or fill ends, the run waits
  for the `document`, `fetch`, `xhr` and `script` requests that began during
  or after the action, or while scrolling to the element first, up to 5 seconds or the step's own timeout if shorter,
  then 50 ms of quiet. An older request still hanging does not hold the step,
  and a request the page starts more than 50 ms later, such as a debounced
  search, is not waited for — the next step's own wait usually covers it. A
  fetch the old page started is forgotten when a new document commits in that
  frame. If a request never ends, the step passes at the limit and its
  evidence note says the page was still waiting for the server. A link to a
  page that keeps a request open all the time (long polling) takes those 5
  seconds and ends with that note. A button that does nothing until the page
  is ready passes unless a check follows it. A click that starts a request
  which never ends costs 5 seconds (or the step's timeout, if shorter).
- **A stable locator depends on the page's lasting details.** A name edited
  between runs (`Blue Mug` to `Mug, blue`) makes the step fail with "found
  nothing". A record with only changing texts (dates, prices, statuses,
  counts), or true copies of another record, becomes `ambiguous-target`. A row
  known only by a name also stores its price, status or date, so a changed
  price, status or date makes the step fail. A single name in a plain box, with no list, card,
  heading or number, is not seen as a record. A record's own number is stored
  with the date beside it. In a table of something else that shows no date
  (`Order A02` in a list of shipments), the step can act on the next record with
  that number. A calendar click on day "15" finds the 15th in another month.
  When an iframe keeps its name but shows another site, the step still acts
  inside it. Closed shadow roots become a gap, and a page with its own
  `window.playwright` gives a gap on every click. About 2 in 1,000 steps may be
  recorded with a locator that fails at once in a run. Very large pages stay
  slow to record: one click on a 10,000-row page takes 13 to 41 seconds, of
  which APIWeave's own part is about half a second at most.
- **Some look-alike places are not told apart.** A button in an opened detail
  row (`Invitation not accepted`, `Send again`) can be clicked in the detail row
  opened under another user's row. Two headings in swapped order (`Berlin` above
  `Hamburg`, later `Hamburg` above `Berlin`) match as the same record.
- **A button with a name of its own is not tied to the heading above it.** The
  step clicks the same button when the page, tab, form or wizard step now shows
  something else: `Close account` on another customer's page, `Continue` on a
  later step. Add an `expect-text` step on the heading where that matters.
- **Some secrets look like any other text.** A step can store a password that
  has no word for it just before it in the same row or card, that shares its
  text with that word and has no digit (`Password: open sesame`), that has
  spaces or under five characters, that is the name of the element you click,
  or whose word is in a language other than English, French, German or
  Spanish. It can also store a short share link in small letters. Typed text that the
  page itself shows again (a preview, chip, `output`, slider text or chosen
  option) can also be stored as that element's name.
- **Recording readiness is best effort.** Starting, and attaching after a
  replay, wait up to 5 seconds for the Recording bar, which appears once
  Playwright's recorder is listening in the page; busy page scripts can delay
  it, and a timeout warns while recording continues. The wait reads only
  Playwright's recorder mode, not page content. Wait for the Recording bar again
  after each navigation before acting. See the
  [Recording Steps](../features/browser-steps.md#recording-steps) section.
- **Early input is best effort.** A trusted click or key press on the top-level
  page before the Recording bar appears saves one **Needs review** step per
  affected page load, with a reason of `input-before-recorder`, and warns once
  per recording. Its place can be approximate or conservative around a
  navigation, and the warning can appear even when the field later holds the
  full typed text. Input in frames or popups may be missed. A site that calls or
  replaces Playwright's private recorder functions can hide an
  `input-before-recorder` gap, and forged recorder signals can force a Needs
  review step. See the
  [Recording Steps](../features/browser-steps.md#recording-steps) section.
- **Stopping and closing are best effort.** Actions already received are handled
  in order and the latest typing update is kept, but automatic checks may be
  omitted while stopping; add an explicit expect step for the final outcome. A
  fast close, a recording failure, a page crash or browser disconnect, or
  running out of time leaves one last blocking `delivery-unproven` step without
  a target. Closing soon after a click or navigation — including pressing Enter
  to submit — can add one conservatively even when the action was recorded. See
  the [Needs review](../features/browser-steps.md#needs-review) section.
- **Recovery is local.** A window reload, **Load latest** and a normal quit
  restore pending steps after their original starting point, even if selection
  changes. Saved steps and edits are kept; unsaved steps continue from recorded
  steps still in the graph. The recovery copy holds the pending steps and the
  information needed to put them back in the workflow; it stays on this machine
  and is excluded from Git and exports, while saved steps are included. A forced
  app kill can lose unsaved steps. See
  [Recording Steps](../features/browser-steps.md#recording-steps).
- **Changed or unclear placement.** An unsaved **Re-record from here**
  replacement applies only if its original chain, end connections and replaced
  actions are unchanged. If the starting point is gone, the chain changed or
  placement is unclear, nothing is guessed, removed or appended; pending steps
  stay with a warning. Restore the graph and retry, or explicitly discard that
  workflow's pending recording. No separate save exists; pending steps block a
  new recording until that workflow is opened and saved.
- **Reload during start.** A successful recording is picked up with **Stop**
  available again, though the workflow may need reopening; a failed ordinary
  start leaves no partial steps on the canvas.
- **Normal quit waits up to 3 seconds** to open, stop and save. If still opening
  or its end is unconfirmed at the deadline, pending steps are kept locally with
  one final target-free **Needs review** step, reason `delivery-unproven`, even
  with no step on the canvas; if only save confirmation is missing, the unsaved
  steps are kept with no extra step. No `delivery-unproven` step is added for
  quitting while secrets are still looked up or preparation is in progress
  before a browser launch is attempted, or for a replay, element picking or an
  intentional **Discard** of that workflow; an attempted launch or recorder
  opening unresolved at the deadline does add it. See
  [Needs review](../features/browser-steps.md#needs-review).
- **Discard and Cancel on close.** **Discard** for that workflow drops its
  pending recording without restoring it and removes its recovery copy;
  **Cancel** keeps changes and the app open.
- **A recording always clicks OK on a dialog.** Playwright answers every
  `alert()`, `confirm()` and `prompt()` with OK while recording, and the step
  that opened it is recorded to do the same. To record the path where it is
  cancelled, record the flow and then set that step to Click Cancel.
- **Only password fields are treated as passwords.** Text typed into a field
  that was never an `<input type="password">` is stored as text; save the value
  as a secret first and it is recorded as `{{secrets.NAME}}`.
- **Some password typing is not covered while recording.** A password typed in a
  popup is not tracked; a password already filled in before recording is not
  known because it was never typed; and while a password is retyped in a
  visible field, its start can be recorded.
- **`playwright-core` stays pinned to an exact version.** Recording uses
  Playwright's own recorder through an internal API, and runs use its internal
  window list to find and close windows, so the dependency is not moved by a
  range bump.
- **Re-record replaces a straight line of browser steps only.** It replaces
  the step and the browser steps after it until another kind of step, a branch
  or a merge; the steps after that are kept. The new steps go back into the
  recording frame the replaced step was in; a step in a group you made gets a
  fresh `Re-recorded …` frame, and the group goes if the replacement leaves it
  empty. The replacement is checked against the original chain, the steps
  connected at either end and the replaced actions; if they changed, nothing is
  removed or appended and the new steps remain pending with a warning.
- **Re-pick, re-record and record-after need the steps they replay to pass.**
  Each replays the workflow up to the step first (through it, for **Record
  after this step**), so a failing earlier step has to be fixed, or re-picked,
  before any can continue.
- **Record after this step inserts, and never branches.** A run drives every
  branch on one page, one step at a time, so a parallel branch of browser
  steps would act on the page the other branch left; the action is not offered
  on a step with more than one way out. The named step stays the starting point
  across reloads and quits before the steps save; if it is gone or the graph
  changed so the insert cannot be placed cleanly, the new steps remain pending
  with a warning.
- **Recording is a desktop-app feature.** It is not available over MCP and not in
  the CLI, and neither are **Re-pick element**, **Re-record from here** and
  **Record after this step**.
- **`browser_inspect` has no `url` mode.** It reads the page a workflow run left
  open, so inspecting an address means adding an `Open a page` step and
  inspecting after it. The run it makes is an ordinary run: it sends real
  traffic, waits for the user's approval when it would send secrets, and appears
  in history as `completed` when it stopped at the step it was given.
- **`browser_inspect` replays the workflow for real, side effects included.** A
  page cannot be seeded from an earlier run, so every inspection runs the
  browser chain from its first step again: a step that submits, deletes or pays
  does so on every call. When a finished run already shows the page — every
  step stores its own URL, title, ARIA snapshot and screenshot — read that
  stored evidence with `runs_getNodeResult` instead of inspecting again.
  `beforeNodeId` stops before a named step, so the step itself does not run,
  but the steps before it still do.

## Execution

- **Workflows have no loops.** A connection that leads back to an earlier node
  is refused on the canvas, and a graph that contains a cycle fails before any
  request. To poll an async API, use the HTTP node's **Retry** rules instead of
  a loop. To repeat a step over a list, use **For each** on a Call workflow
  node; it runs the target once per item, at most 1000 items (further items are
  not run) and at most 16 at once, and the nesting limit of 8 still applies.
- **A Delay runs once.** It pauses the run for a fixed time and continues; a
  workflow cannot loop back through it.
- **WebSocket and SSE nodes are bounded probes.** They collect up to 100
  messages (1 MiB) and close; there is no long-lived or interactive session. A
  WebSocket node sends no cookies from the run's cookie jar, does not read the
  upgrade response's headers, and does not support Digest or AWS Signature V4
  auth.
- **There is no local scheduling.** Runs start from the app, from a local MCP
  client, or from `apiweave run` in your own CI. APIWeave does not run a
  workflow on a timer on your machine.
- **There are no webhooks or remote triggers.** The app exposes no public port
  or inbound trigger, and there is no hosted execution or server-side run
  history.
- **There is no real-time collaboration.** The canvas is single-user on the
  machine it runs on. Sharing happens through a git remote, not a live session.
- **Run history is bounded.** By default each workflow keeps its newest 100 runs,
  and passed steps' screenshots only for the newest 10 of them; Settings ›
  Storage changes both. Each project keeps its newest 50 project runs. Older
  finished runs are deleted with their node results.

- **An answer to always allow a file cannot be taken back one by one.** There is
  no list of [the files a workspace may send](../features/nodes/http.md#files).
  It ends when the file is moved, when the workflow sends it to another host, and
  when the workspace is deleted.
- **Allowing a file for a host allows every address on that host.** A changed
  workflow can send the file elsewhere on the same host without a new question.
- **An agent names itself.** One agent that uses another's name gets that
  agent's answer about files.
- **`apiweave run` takes any git checkout above the tests as theirs**, also one
  that another user made in a shared folder such as `/tmp`. Keep tests you run
  from a shared folder in a checkout of their own.

## Web Interface

- **This computer only.** There is no way to open the web interface from another
  device, and no setting for one.
- **File and folder pickers open on the desktop**, and can appear behind the
  browser. See
  [Web Interface](../features/web-interface.md#what-works-in-the-browser).
- **The browser keeps some shortcuts**, such as `Ctrl+N`, `Ctrl+T` and `Ctrl+W`.
- **The browser's terminal has no screen-reader mode.** A browser does not say
  whether a screen reader is in use.
- **A recording stays with the page that started it.** If that tab closes, reload
  the workflow in another one, or in the desktop app, to pick up its steps.
- **The address is new at each start.** Bookmarks stop working, and what a
  browser keeps for each site itself, such as zoom, starts again.
- **Safari needs macOS 26 or later**, the first version that resolves
  `.localhost` names. Some Linux systems do not resolve them for every program.
- **An open tab is not safe to reload.** When APIWeave is not running and
  another program takes its port, reloading a tab that is still open shows that
  program's page, which can read what the tab keeps, such as its sign-in and
  copied nodes. A tab that stays open asks who answers only once it has
  noticed that APIWeave is gone, so a request in the instant before can still
  reach that program. Close its tabs before you quit APIWeave on a computer
  that you share.
- **A tab cannot reach APIWeave after it was restarted.** Changes it had not
  saved can be downloaded from it and imported again.
- **Two open tabs do not see each other's changes to view settings** until they
  load again, and the last change of a setting wins.

## MCP and Agents

- **The MCP bridge is loopback only and off by default.** It binds
  `127.0.0.1`, requires a per-install bearer token, and has no remote endpoint,
  public port or webhook. You enable it in Settings.
- **The stdio MCP launcher needs Node.js 20 or newer.** It is the recommended
  client config because it starts APIWeave when it is not running, but the
  client runs it with your own `node`, which APIWeave does not install. Without
  Node.js, use the direct HTTP config, and start APIWeave before the client.
- **Connect your agents covers seven clients, at user level only.** It
  configures Claude Code, Codex, Gemini CLI, OpenCode, Cursor, VS Code (default
  profile) and Claude Desktop, and only when you click. It never writes a project's
  config. Other clients, other VS Code profiles and VS Code Insiders are set up
  by hand.
- **Agent CLIs are yours to install.** APIWeave launches a local agent only
  when its CLI is already installed and authenticated on the machine. It does
  not bundle, proxy or resell access to Claude Code, Codex, OpenCode, Gemini or
  any other agent. See [Coding Agents](../features/coding-agents.md).
- **Not every agent is wired to the MCP server or briefed.** Cursor Agent,
  Aider, Crush and Pi have no per-launch way to receive the MCP server, and only
  Claude Code, OpenCode, Aider and Pi receive the session briefing. APIWeave
  never writes either into your repository or into a configuration file shared
  by every session.
- **Resume support varies by agent.** A finished session is resumable only when
  that agent's CLI exposes a session id and a resume flag APIWeave has confirmed.
  Cursor Agent and Aider never offer **Resume**, and Codex CLI, OpenCode and
  Crush offer it only once the agent has printed its session id.
- **Open at login on Linux uses XDG autostart.** It writes
  `~/.config/autostart/apiweave.desktop` (under `$XDG_CONFIG_HOME` when set),
  which GNOME, KDE, XFCE, Cinnamon and systemd's autostart generator read. A
  compositor that reads none of them, such as Hyprland or Sway without uwsm,
  needs `exec-once = apiweave --hidden` (or its equivalent) in its own config.
  Some desktops, such as stock GNOME, show no tray icon at all.
- **Agent runs that send secrets ask first.** A run an agent starts that would
  send stored secrets waits for a native approval naming the agent, workflow,
  secrets and destinations. **Skip secret approval for agent runs** can turn the
  question off for all agent-started runs, but the destination and script limits
  still apply.
- **The wrong-branch refusal needs a session.** APIWeave remembers an agent's
  branch per client. A client that sends single requests without a session is
  not covered, and neither is one that connects directly over HTTP and was
  dropped after 10 idle minutes: it starts again from the branch that is open.
- **After APIWeave restarts, an agent starts from the branch that is open,**
  except one you started from APIWeave. That one keeps its own, or, once you
  have removed its session from the list, has its first change refused and is
  asked which branch.
- **Two agents cannot work on two branches of one workspace at once.** A
  workspace has one open branch.
- **A browser tab that does not answer within five seconds is not waited for
  when an agent changes branch.** Browsers put background tabs to sleep, so an
  edit left unsaved in one is not checked.
- **An edit made in the moment an agent changes the record under it is not
  kept.** When an agent opens another branch or merges, an editor or form whose
  record reads differently there closes without saving, and APIWeave names what
  lost changes. One whose record is the same stays open. A canvas edit takes
  another branch's copy the same way; when main's changes are imported into the
  open branch, saving it asks **Load latest** or **Overwrite** instead. Edits on
  the canvas of a workflow the opened branch does not have stay on their tab.
- **History turned on while an agent is connected:** the agent takes its branch
  from its next call.
- **Load runs and snapshot acceptance are not agent tools.** A load run — one
  workflow fanned out as up to thousands of parallel iterations — is started
  from **Run options → Load run…** or with the CLI's `--concurrency`, and a
  changed `matchesSnapshot` baseline is accepted with **Accept snapshot #N** in
  the run inspector or the CLI's `--update-snapshots`. Neither has an MCP
  tool; an agent asked for either hands it back to you. A load run's
  iterations appear in `runs_history` with the `iteration` marker
  (`groupId`, `index`, `count`) they share with data-driven runs — nothing on
  the row names the group as a load run.

## Secrets and Local Data

- **Secrets are machine-bound.** The per-install keyfile is sealed by the
  operating system keychain (Keychain on macOS, DPAPI on Windows, GNOME Keyring
  or KWallet on Linux). It opens only for the same operating system user on the
  same machine. On Linux without a running keyring it is stored unsealed, the
  log says so, and it is sealed in place once a keyring is available.
- **Losing the keyfile loses the secrets.** There is no recovery path. If
  `keyfile.json` is missing while the database holds secrets, APIWeave asks you
  to quit so you can restore the file, or to delete the secrets it can no longer
  open and continue.
- **Back up the whole data directory, not only the database.** Close APIWeave
  and copy the entire user data folder together: `apiweave.db`, `keyfile.json`,
  the tracked git repositories and the settings. Copying that folder is the
  supported way to move or restore a data directory; there is no in-app export
  or import for the whole store. The automatic copies under `backups/` are taken
  before a schema upgrade, keep only the newest one (for 14 days by default), and contain the database only.
  A copied keyfile still only opens for the same user on the same machine, so
  moving to a new machine means re-entering the secrets.
- **Exports carry references, never values.** `.aweproject` bundles and
  workspace repositories keep `{{secrets.NAME}}` references and withheld
  credentials as `<SECRET>`; neither includes secret values or run history.
  JUnit and HTML run reports are built from the stored, masked run and leave out
  headers, bodies and variables.
- **Not every typed-in credential is recognised.** A password in a plain-text or
  XML request body, such as `user=qa&password=...`, and a login or token in an
  environment's Swagger doc URL are written to the repository and to bundles as
  typed, and connected agents can read that URL. Use `{{secrets.NAME}}` in
  bodies, and a URL without credentials.
- **A secret on a page can stay visible in a screenshot or a run video.** This
  happens, for example, when it is not shown as text, and when a short or
  letters-only secret is split over several elements. See
  [what a screenshot covers](#browser-steps), and look at a video or a
  screenshot before you share it.
- **A secret that a page splits up can stay in the stored page structure.** The
  ARIA snapshot and other stored text are masked as text. They do not hide a
  secret that the page shows in separate table cells, or with a space added by
  its elements, such as `hunter2 -key`, even where the screenshot paints it
  over.
- **A secret that is itself a JSON object is not masked as a whole.** When a
  response echoes its fields as ordinary values, each field is treated like any
  other text, so a short field name or value can stay readable. Keep secrets
  that are JSON objects out of fields that are echoed back.
- **Some escaped and wrapped forms are not recognized.** Masking decodes
  percent/`+`, backslash (JSON, YAML and JavaScript `\uXXXX`/`\xXX`), HTML
  entity and YAML doubled-quote escapes, mixed and nested up to three decode
  layers (`+` and `%XX` are decoded in the same layer). It does not decode
  JavaScript `\u{...}` escapes, YAML block scalars or folded
  multi-line values (so a PEM key echoed in a YAML block can stay readable),
  base64 wrapped across lines at 76 columns, or a multi-line secret shown with
  its line breaks removed.
- **Short secrets are not recognized in base64.** A secret is looked for in
  base64 only when its encoded run is at least 12 characters (some alignments
  of a 9-character secret fall below that), and values shorter than four
  characters are not masked at all.
- **A hash or HMAC of a secret is not recognized.** Masking matches the secret
  as written, escaped or in base64, not a derived value.
- **There is no APIWeave Cloud.** The Cloud account, Cloud sync and hosted team
  workspaces are retired. Git is the only supported way to keep a workspace in
  sync between machines.

## Related

- [Installation](../getting-started/installation.md) — supported platforms and first-launch data locations
- [Releases and the Update Channel](release-and-updates.md) — signing, update paths and rollback
- [Keep Tests in a Git Repository](../guides/git-workflows.md) — repository layout, branches and merge behaviour
- [MCP Integration](../features/mcp-integration.md) — the loopback bridge and client setup
- [Coding Agents](../features/coding-agents.md) — launching agent CLIs, Resume and the tray
- [Compatibility and Deprecation Policy](compatibility.md) — what 1.x keeps stable
- [Changelog](../../CHANGELOG.md) — what changed in each release
