# Changelog

A record of notable changes to APIWeave. The current product is the local-first
Electron desktop app; the earlier self-hostable web application was retired and
its stack removed. Entries below describe the current desktop surface. A
separate **Retired surface** note at the end lists what was removed, for anyone
coming from an earlier build.

The format follows [Keep a Changelog](https://keepachangelog.com/) and this
project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **A line on the canvas has a plus that puts a new step on it,** connected and with room made for it. In a new workflow the first step goes there from **Add nodes** too.
- **A project can run on a schedule.** Pick a time and environment; saving is the consent for the secrets, destinations and scripts shown, and a later change refuses the run until you save again. It runs only while APIWeave is running or in the tray, and nothing is caught up.
- **Home adds a response-time check to an API call that got slower,** in every workflow that makes the call. The next run fails if it stays slow.
- **A program built on the CLI can choose which projects of a repository run.**
- **Connect your agents has Gemini CLI.** It adds APIWeave to Gemini CLI's own user settings.
- **A web interface tab that lost its connection sends its sign-in again only after APIWeave has shown that it holds it.** It says so when its sign-in is no longer accepted. The check starts when the tab notices the loss, and does not cover a reload.

### Changed

- **A failed check on the canvas and in the editor says what it expected and what came,** such as `body.name: expected Rose, received Ivy`, using the expected value the run compared. Hidden values say they are hidden because they can be secret, and **Show in answer** opens the checked step with its answer.
- **A selected step shows an Edit button, and Enter opens its editor too.** Until now the editor opened only by a double-click, which still works. The arrow on a step now reads **Show settings here**, and on a small window the opened step moves into view.
- **A run that would send nothing asks first.** When no step is connected to Start, **Run** names the steps and offers **Connect it** where there is one clear place, or **Run anyway**. When only some are left out, the run starts and the status bar says so first, in the warning colour instead of green. On the command line `apiweave run` prints a warning; its exit code stays.
- **`Secure` cookies work as in a browser.** A server on `http://localhost` can set one and gets it back, so a local login works without `https`. One that another server sets over plain `http` is not kept.
- **The note about workflows in no project says what it means for a run in CI,** without naming a command.
- **On Linux, the relay for a proxy with a login answers only programs of your user.**
- **In OAuth 2.0 settings, only the client secret can use a secret.** **Get token** names the field to change when another one holds `{{secrets.…}}`. A run refuses it there too.
- **An imported file asks before it uses your own values.** A HAR, OpenAPI, Swagger, WSDL or Postman file can name a secret, an environment value, a variable or an earlier result, also as a bare `{{name}}`, which reads the step of that name. The import dialog lists each one, unticked, with the servers it is sent to, or **server unknown**. What you do not tick is written as `[not imported: name]` and is not filled in. The same holds for a secret you already have that a Postman collection would use. The refresh from an environment's specification URL and the MCP import tools take none over, and the refresh names what it left out. `apiweave run` on a Postman collection uses a secret you supply for a variable of the same name, and does not fill a `{{secrets.…}}` written in the collection. Steps you already have are not changed.

### Fixed

- **A new step is no longer put on top of another one.**
- **The list of steps that opens on the canvas no longer runs off the bottom of the window.**
- **An imported environment is offered without a restart.** After a Postman collection, a project file or a workflow bundle brings an environment, the environment pickers list it at once.
- **A workflow row in the sidebar shows its new step count after you save an edit.** Notes and frames are not counted as steps.
- **A finished run is no longer shown at the bottom of another page.** On a page route the status bar shows only a run still in progress, named after its workflow; on the canvas nothing changes.
- **“An agent is running …” is shown only for a run an agent started.** A project run you started, a run from a schedule, or a run recorded before its starter was known no longer says one.
- **The question about an agent's run names each destination with its scheme,** such as `https://` or `grpc://`. An answer you saved before is asked once more.
- **An agent's run you allowed sends nothing unencrypted to a host that was listed only as encrypted,** and a server-streaming gRPC call reaches only the hosts you allowed, like every other request.
- **A variable that you typed is saved with the environment,** also without **Add variable**. A name without a value, or a value without a name, stops the save and says so.
- **An export and a Git repository keep the `#…` part of an address,** such as `#/login`, so a colleague, a new clone and CI open the right page. A credential that APIWeave recognises in it reads `<SECRET>`; a token with no name and no known shape is written as typed, like one in the path. After the update, only what holds such an address shows as changed, until you commit it. If you remove a `#…` part and nothing else, a copy that still has it keeps it: remove it there too.
- **Projects and Agents open with one press from Settings.** With no workflow open, the first press showed the list of workflows.
- **A Postman import warns when two variables become one name.** They share one value after the import, the later one.
- **The OpenAPI import preview lists endpoints from the first one.** A file with one or two endpoints shows them too.
- **Get token fills a placeholder once, as a run does.** When an environment value holds a `{{…}}` of its own, Get token says so and does not fill it.
- **A connection that fails after a redirect names the server that failed.** The message says that it came after a redirect.
- **A request no longer fails with "connection … was closed unexpectedly" because APIWeave was busy while the server closed an idle connection**, as could happen between the steps of a large run.
- **The message about a lost connection in the web interface is shown to its end**, also in a narrow window.
- **The buttons of a page that could not be shown can be clicked.** The canvas lay over its **Try again** and **Reload**, and other pages could then not be opened either. The message now stands where the page would, and opening another page leaves it behind. For a part that did not load it offers **Reload**, and no **Try again**, which could not load it.
- **An empty list of workflows in the sidebar says why.** When all your workflows are in projects, it says so. When they could not be loaded, it says that and offers **Try again**.
- **Projects that could not be loaded are not shown as none.** The sidebar says so and offers **Try again**, and a project shows no count when its workflows could not be read.

## [1.8.2] — 2026-12-30

> **On a Mac:** download the new version and replace the app yourself. When macOS asks for your keychain password, enter it and choose **Always Allow**. If APIWeave says that your stored secrets cannot be decrypted, choose **Quit**, not **Delete stored secrets and continue**.

### Added

- **Unsaved work in a browser tab can be taken out without APIWeave.** A tab that lost its connection has **Download unsaved changes**, which saves each such workflow as a file that **Import** reads. APIWeave also asks before it quits, or restarts to install an update, while a tab holds unsaved changes.

### Changed

- **The web interface has a new address at each start.** Open it with **Open in browser** in the tray; bookmarks of the old address no longer work. Sign in again after APIWeave was restarted, or after 30 days.
- **Your browsers share the web interface's view settings**, such as the theme and auto-save, and APIWeave keeps them. They start from their defaults once: set them again.
- **Gemini CLI takes APIWeave's MCP server from its own settings.** Add the entry from **Settings → MCP server → Manual setup** to them once. Sessions that APIWeave starts then use it, in folders that you trust.

### Fixed

- **On a Mac, a downloaded copy can be allowed with Open Anyway, and stored secrets stay readable after a restart.** The app now carries a free, ad hoc signature. After each update, macOS asks once for your keychain password.
- **APIWeave starts git from the folders on your PATH, by its full path.**
- **On Windows, in a session of an agent installed by npm, a program in the current folder is started by its path**, such as `.\gradlew`.
- **Sync names branches in full**, so a branch or tag of any name is told apart from the others.
- **The sync status shows the last commit also in a repository with a file called `HEAD`.**
- **Recording marks a step as Needs review when its text, its address or its element holds `{{`.**
- **A secret that is part of a date or time, such as the current year, no longer makes a run lose the results of its steps.**
- **An agent whose session you removed from the list is asked which branch it works on.** After APIWeave restarts, its first change is refused once, and it is asked to call `branches_use`.
- **The `.deb` and `.pacman` packages bring the libraries the app needs**: the sound library, and in the `.deb` also the graphics buffer library. The app also starts on a system that did not have them yet.

## [1.8.1] — 2026-12-29

### Changed

- **Agents you start from APIWeave run the MCP launcher.** What they are given holds no token, and they go on working when the port changes or the token is regenerated. This holds for every agent APIWeave knows. Only a custom agent whose own settings name `{url}` or `{token}` is given them. Where the launcher cannot be used, such as without Node.js 20 or newer, the agent starts without APIWeave's tools, and APIWeave says why where you started it. See [How a launched agent reaches the MCP server](docs/features/coding-agents.md#how-a-launched-agent-reaches-the-mcp-server).
- **The MCP launcher checks that it is talking to APIWeave before it signs in.**
- **On Linux the MCP server takes the token only from programs of the user APIWeave runs as**, and of root.
- **An agent you started from APIWeave stays on its branch after APIWeave restarts.** A change on another branch is refused until the agent switches to its own again.
- **Files inside a git folder are never sent**, also not with `--allow-file`: `.git`, and any folder that is a git folder under another name. A checkout inside such a folder, such as a worktree inside a bare clone, is not part of it. The CLI stops with exit code `2`, and the app does not start the run.
- More kinds of keys are hidden from AI tools that read a workflow: GitLab, Google and npm keys, temporary AWS key ids, bearer tokens with `/`, `+` or `~`, encrypted sign-in tokens, and private keys in a form body or behind a certificate. Exports leave out such bearer and sign-in tokens too.
- Private keys with header lines and PGP private keys are hidden like other keys.
- The web interface says when it cannot start its session, and offers **Try again**.
- A workspace saved by a newer version now says `This was saved by a newer version. Update APIWeave.`, in the app and in `apiweave run`.

### Fixed

- A secret whose value is a common word, such as `test`, no longer makes a run fail.
- A very long value in a workflow no longer makes an AI tool's read of it fail.
- An agent that runs the MCP launcher is shown by its own name in secret approvals and on the canvas.

### Security

- The updater uses `semver` 7.8.6, which closes a denial-of-service advisory about reading version ranges. The updater only reads and compares version numbers, so it was not open to it.

## [1.8.0] — 2026-12-28

### Added

- **Sign in to another browser.** **Copy sign-in link**, beside **Open in browser** in **Settings › Web interface**, copies a link to paste into another browser or profile on this computer. The link works once, expires after 1 minute and signs that browser in for 30 days. Keep it private.
- **Open the web interface without signing in, for a while.** In the desktop app, turn off **Require sign-in** in **Settings › Web interface** and confirm. Any browser on this computer then opens the address directly. Sign-in stays required unless you do this. **While it is off, every program on this computer, and on Windows and macOS those of its other users too, can do everything you can in APIWeave: run workflows with your secrets, push to git and run commands as you.** Sign-in is required again when you turn the switch back on, stop the web interface or quit APIWeave. Closing the window to the tray does not end it. See [Skip sign-in temporarily](docs/features/web-interface.md#skip-sign-in-temporarily).
- **Rest the pointer on the collapsed sidebar to open it**, with the workflow list, over the canvas. It closes when you move away; **Keep open** makes it stay.
- **A tracked workspace names in its version history settings the workflows that `apiweave run` leaves out.**
- **A failed check in a run's video leads to the step it read.** A link under the video names the step and goes to it, also inside a called workflow.
- **A run keeps the request it sent.** The result of an HTTP step has a new **Request** tab with the headers and body as they went out, so a failed test shows them, also when no answer came. HTML and JUnit reports and videos do not include them. Secrets read `<SECRET>`, and so do the values of headers, query parameters and body fields named like a credential, such as `password` or `token`, also when typed as plain text. A count of tokens such as `max_tokens` stays visible. **A credential under any other name cannot be recognised and is now kept in run history, as are the other values of a data row. Use a secret for a credential.** A load run keeps no single request. Run history grows by about the size of the request bodies. See [What a run keeps of a request](docs/features/nodes/http.md#what-a-run-keeps-of-a-request).
- **`apiweave --version`** prints the CLI's version. The HTML report of a CLI run ends with what ran it: the CLI, Node.js, the operating system, and the browser that really started, with its version.
- **`apiweave run` writes its reports when it is stopped.** On Ctrl+C or `SIGTERM`, as in a cancelled CI job, it cancels the running workflow, writes the reports with what ran until then, and exits `1`. Before, there was no report, or one that blamed the interrupted test.
- **The HTML report of a CI run says which commit it belongs to.** It starts with the repository, branch, commit, pull request and a link to the CI job, read from GitHub Actions, GitLab CI, Azure Pipelines, Bitbucket Pipelines or Jenkins. `APIWEAVE_…` variables correct a value, and `--shard 2/4` names the part of a split run. See [Run APIWeave tests in CI](docs/guides/ci.md#which-commit-a-report-belongs-to).
- **The HTML report groups failed steps by kind**, such as unexpected status, no answer, timed out or page element not found. The list comes first, and each step links to its details.
- **The HTML report of a CLI run lists the workflows that did not run**, each with the reason: disabled, in no project, not chosen, after a failure, or because the run was stopped.
- **Go from the canvas to your environments and back.** The environment picker in the canvas toolbar ends with **Environment settings**, and the Environments page has a **Back to** button that returns to the workflow you last had open.
- **Workflow variables in a recording's start address.** **Record browser steps** suggests references as you type `{{`, and fills `{{variables.*}}` from the workflow's stored variables as well as `{{env.*}}`. A secret is refused there, because the address is saved in the step.

### Changed

- **Building and testing APIWeave from source needs Node.js 22.22.2 or newer (on the 24 line, 24.15 or newer; 26 or newer).** The test tools do not run on older ones. The desktop app you install is not affected.
- **The web interface now does everything the desktop window does.** Branches and version history, git accounts, agents and their terminals, recording and re-picking, OAuth sign-in and every Settings page work in the browser too. **If the web interface is on, a browser you signed in can now also push to git, start agents and change settings.** To take that back, turn it off in **Settings › Web interface**, which signs out every browser. Agents connected over MCP gain nothing.
- **An agent changing branch now also waits for unsaved edits in open browser tabs**, not only in the desktop window.
- **`apiweave run` uses less memory in long browser suites.** Screenshots wait in a temporary folder until `--evidence-dir` writes them, and are not kept at all without it.
- **Recording a run's video asks less of the machine on pages that keep changing.** The browser is now asked for about twelve pictures a second, instead of having most of what it makes thrown away.
- **A run's video always plays every step.** In a run of more than 40 steps, passed steps were shortened to one scene unless you turned on **Every step**, so a long passed run was little more than its result. The videos of long runs are now minutes long, and quick browser steps that check nothing, such as a key press, take less time in them. A project run's video still shortens passed steps, and keeps **Every step**.

### Fixed

- **Show run, in the message about a run that an agent started, shows that run.** It opened only the workflow, so a run that had already finished was not on the canvas.
- **MCP reports which `aw.test` checks failed and why.** `workflows_debugContext` and `runs_getNodeResult` now include the test names and failure messages. [#425](https://github.com/Kaysharp42/apiweave/issues/425)
- **A run that is still going when the app is quit is recorded as interrupted**, like one still waiting to start. Cancelled is the word for a run you cancel yourself.
- **The CLI says which Node.js it needs instead of crashing.** `@apiweave/cli` said it ran on Node.js 22.12 or newer, but on Node.js 22.12.0 to 22.13.1 and 23.0.0 to 23.5.0 the process died with a segmentation fault when a run opened its database (seen on Linux x64; 1.7.1 and 1.7.2 have the same fault). Runs never worked on these versions. `--ca-cert` and `--use-system-ca` also need a function that Node.js 22.14.0 and 23.6.0 to 23.9.0 do not have. The CLI now needs Node.js 22.15 or newer, on the 23 line 23.10 or newer: on an older one every command, `--help` among them, prints one line with the version found and exits `2`.
- **The CLI package carries the licence notices of the packages built into it**, in a `NOTICES` file.
- **A count of tokens is no longer withheld as a credential.** Exports, Git sync and imports wrote `<SECRET>` (or `[FILTERED]`) for a number such as `"max_tokens": 1024` in a request body, so a shared workflow for an AI service did not run. The number now stays; a text under such a name is still withheld. A file made before still says `<SECRET>`; a repository gets the number back with the next commit from a machine that has it. Update every copy that shares a repository: see [what is written to it](docs/guides/git-workflows.md#secrets).
- **The summary of a load run counts its workflow once.** A load run that no step failed printed `Workflows 1 1 -1 1` (total, passed, failed, skipped): one workflow counted as passed and also as never run.
- **A recorded button no longer depends on a list's count.** A button beside `1 - 10 sur 312` or `Page 2 of 14` was stored with that text, so the step failed as soon as a record was added.
- **Custom dropdowns are recorded instead of needing review.** A nameless button beside, or around, its own named field is now found by that field.
- **A step whose element could not be told apart now says which one it was.** Its description gives the element's place among the look-alikes and a text beside it, so it can be repaired without recording again.
- **`apiweave run --evidence-dir` keeps every screenshot of a long data-driven run.** With more than 100 iterations, or a workflow called more than 100 times, the screenshots of the earlier runs were missing, without a message. If a screenshot cannot be kept for another reason, such as a full disk, one line on stderr now says how many are missing.
- **A blocked run no longer fills the screen with one message.** Steps that need review are counted in one message, and every other problem gets its own, naming the step. Messages wait their turn, three at a time, and a long one scrolls.
- **Recorder warnings are no longer missed.** When several arrived together, the older ones could expire before they were shown.
- **A film no longer shows a broken character where a long text is cut.** An emoji at the cut was split in two, and showed as �.

## [1.7.2] — 2026-12-27

### Changed

- **CI jobs that send files from outside the checkout now stop with exit code `2`, until `--allow-file` names them.** `apiweave run` sends only files of the tests' own folder or git checkout. Anything else, and everything in `.git`, stops the run before it starts, and nothing is sent. The message names the workflow and the file, and holds the exact `--allow-file <path>` to copy into your command. A folder works too. A patch release changes this because a workflow from somebody else could read any file of the machine that ran it: it is the [security exception](docs/reference/compatibility.md#deprecation) of the compatibility promise.
- **The app asks before a workflow sends a file on this computer.** If you have workflows that send files, you are asked for each run until you choose **Always allow in this workspace**.
- **Runs that an AI agent starts ask too.** The question appears on your computer, also when **Skip secret approval for agent runs** is on. Without an answer the run stops after 2 minutes and sends nothing, so an agent that works while you are away cannot run such a workflow unless you allowed it before.
- **Browsers signed in to the web interface are signed out once.** Choose **Open in browser** again.

### Security

- **Look for workflows from others that send files, and change what they could have read.** An HTTP step can send a file by its path, as a form's **File** row or a **Binary** body. A workflow from somebody else, opened from git or imported, could therefore read and send any file you can read, as soon as you or a CI job ran it. The app now names every file and every host it goes to, and waits for your answer. An answer is about hosts: it holds for every address on that host, so on a host that many people share a changed workflow can send the file elsewhere on it without a new question. A workflow that sends the file to another host, or over `http` instead of `https`, asks again. Every release since 0.6.0 is affected, the CLI since 0.12.0.
- **A gRPC target must be a host and port.** A workflow could use `unix:/path` to reach a program on this computer that listens on a socket file. Releases since 1.1.0 are affected.
- **The web interface no longer keeps its sign-in in a cookie.** A browser sends cookies to every port of `apiweave.localhost`, where another user of the same computer could receive the sign-in and do everything you can do in the app. Releases 1.7.0 and 1.7.1 are affected while the web interface is on.
- **On Linux, the web interface answers only programs that run as you.** Other users could read the sign-in link in the process list and use it before your browser did. macOS and Windows have no such check: there the interface relies on the sign-in alone, so leave it off on a computer you share with people you do not trust. On every system, close its tabs before you quit APIWeave on a shared computer. Releases 1.7.0 and 1.7.1 are affected while the web interface is on.
- **MCP reads hide credentials typed into a workflow in every kind of body and step.** Earlier versions showed a connected agent some of them, for example in a JSON body with an unquoted `{{...}}` reference, a SOAP, gRPC or WebSocket message or a browser step. Keep credentials in secrets, and replace any that an agent may have read.

### Fixed

- **The AI prompt of the JSON editor includes the current workflow** when **Include current workflow JSON (for updating)** is ticked, with its credentials hidden. No released version put the workflow into the prompt.

## [1.7.1] — 2026-12-26

### Security

- **Check pipelines that ran `apiweave run` against a system that others could control.** The command printed text from the tested system (page text, response values, console output, errors and names) as it was, and CI systems obey some lines of a log as commands. On Azure Pipelines and TeamCity such a line can set variables or parameters that later steps use, and on Azure Pipelines a failing test step could be shown as passed; on GitHub Actions it can set a step's outputs, turn commands off, mask text or add false annotations. A gRPC server could also reach the log through metadata that the gRPC library refused, even when the run passed. Releases since 0.12.0 are affected, the gRPC way since 1.1.0. Such text is now printed as plain log lines: each further line of a value starts with `| `, control characters show as `�`, and command markers are broken up. Update to 1.7.1. If someone you do not trust could control what a tested system returned, review what those jobs did after the run, and rotate the secrets that their later steps could use.
- **Change a key if a tested system could have redirected a request to a host you do not trust.** When an HTTP or SSE step followed a redirect to another origin (another scheme, host or port), `Authorization` and `Cookie` were removed, but an API key or a JWT in a header of its own went along, and so did any other header that held a secret. An API key or secret in the query went along when the server copied its value into the new address. They now stay with the origin they were written for, and the step's result names what was not sent. The usual upgrade of one host from `http://` to `https://`, on the default ports, is the exception: there they go along as before, and `Authorization` and `Cookie` are still removed. These still go along to another origin: a plain header you typed, the body of a 307 or 308 with any secret in it, a secret in an `Accept*`, `User-Agent` or `Content-*` header that the **Auth** tab did not set, and a secret shorter than 4 characters. In the query, only a parameter is removed whose value was in the query just sent: one the server wrote itself stays, and so does a secret inside a longer value such as a `next=` address. Every release since 0.6.0 is affected; releases before 0.12.0 sent `Authorization` and `Cookie` along too.
- **Look at screenshots, videos and reports you have shared, and change any secret you can see in them.** A secret on a page could stay readable in a browser step's screenshot and moving pictures: as a field's placeholder, in a CSS `content` rule, as the text of an image that did not load, split over several elements, in another case, or with other spaces or line breaks. A screenshot could also miss the chosen option of a list, an element without a box of its own, text wider than its box, a moving element, a zoomed page, and a page whose elements are named like parts of the document. Screenshots are affected since 1.1.0, moving pictures since 1.7.0. In page structure and other stored text, a secret written in another case was not masked, in every earlier release. Stored screenshots are not repainted: clear the history of affected workflows, and delete saved videos, reports and evidence folders. A secret of fewer than 6 characters, or of fewer than 12 that are all letters, is still not found in another case or split over elements. A step's screenshot is now left out when the app sees that it cannot paint a secret over: on a moving element, in CSS `::before` or `::after` content, or on a zoomed page. A filled password field shows only dots, so it does not cost the screenshot of a moving or zoomed page. A page with more than 5 million characters of text keeps no screenshot and no moving pictures. A step without a screenshot says why. See [what a screenshot covers](docs/reference/known-limitations.md#browser-steps).

### Changed

- **Check scripts that read the console output of `apiweave run`.** Further lines of a printed value, and a line that starts with `::`, now start with `| `. Some characters show as `�`. `##[` is printed as `# #[`, and `##vso[` and `##teamcity[` likewise. Messages of the gRPC library are silent unless `GRPC_VERBOSITY` or `GRPC_NODE_VERBOSITY` is set. If a script depends on the old text, use the JUnit file (`--reporter junit`) instead.
- **A test that redirects to another origin may need a change.** If it relied on an API key or a secret arriving there, for example after a redirect to a `www.` host name or to another port, the second server now refuses the request. Send the request to that address directly.

## [1.7.0] — 2026-12-24

> **Upgrade note: the first start upgrades the database and deletes older screenshots and backups.** Earlier versions cannot open the upgraded database. Screenshots of passed steps older than the newest 10 runs of each workflow are deleted, and older database backups are deleted once the backup for this upgrade is complete.
>
> **If you share a workspace through git, update your teammates and CI before anyone starts this version.** With **Commit automatically** on, APIWeave commits and pushes the new repository format when it starts, and 1.6 and earlier cannot open it.

### Security

- **A typed password could be stored in a recorded workflow.** When you typed a password that was not saved as a secret, the recording could keep it in plain text in another step's element name or page address, or in the password's own step; earlier recordings from a login that reuses the same test ID — by replacing the field or changing its type — may hold literal passwords. The recorder now stores `{{secrets.NAME}}` instead and leaves out steps that would show the typed password, warning once per recording. Check your recorded workflows, their exports and their Git history for passwords: review **Type into a field** steps, replace literal passwords with `{{secrets.NAME}}`, and rotate any exposed password.
- **Check snapshot baselines and `.apiweave-snapshots.json` for secrets.** A `matchesSnapshot` baseline kept any secret the response contained, in plain text. Baselines now store `<SECRET>`. If yours holds one, rotate it, then accept the snapshot again — in the app with **Accept snapshot #N** for that rule, in the CLI with `apiweave run --update-snapshots` and commit the file. In the app, old baselines stay in the local database until you accept them again; clearing run history does not remove them. Earlier copies of the database under `backups/` can hold old baselines and old run history; delete the copies you do not need. The old value stays in your Git history.
- **Check CI logs if you pass very long secrets.** `apiweave run` could crash and print a secret of roughly 15,000 characters or more, such as a large JSON key. It now runs normally. An unreadable `--secrets-file` is no longer quoted in its error either.
- **More secrets are masked in run history, reports and browser evidence.** Secrets returned as numbers, escaped in URL, form, JSON, JavaScript, HTML or YAML forms (including mixed and nested encodings), in base64, as a `Basic` credential, or cut off in long text could stay readable; a multi-line secret could stay in a passed browser step's page structure, and part of a long secret, or all of a very short password, could appear in Playwright's failure message when typing it failed. Clear the history of affected workflows, delete saved reports and evidence folders, and rotate those secrets. A value under four characters that the page itself displays is still kept, in the page structure too, and Playwright's shortened quote of the element it found can still show part of a long secret. A large response full of escaped text, such as 1 MB of logs, can take a second or more longer to store, and again when the run gets a new access token.
- **Change the password of a proxy login used with browser steps.** A configured proxy login could be sent to websites that asked for a sign-in during browser steps and recordings in Chrome, Edge and Chromium. Every release since 1.1.0 is affected. The browser no longer receives the login. If you set a proxy username and password for browser steps or recordings, change that password.
- **Check browser runs that opened an address containing a login or token.** When a page failed to open, was still loading, or showed the browser's own error page, run history could keep the full address, including values filled in from environment variables, and connected agents could read it. New runs no longer store it. Clear the history of affected workflows, delete any evidence folders saved by `apiweave run --evidence-dir`, and rotate the credential.
- **Delete upload fills from older recordings.** The recorder no longer saves a file name from a file input. A new warning flags fills that captured the browser's file-input placeholder path; delete that **Type into a field** step, since browser steps cannot upload files.

### Added

- **Work on a branch without leaving APIWeave.** In a git-tracked workspace, the button at the top of the sidebar shows the open branch and switches or creates branches (**Ctrl+Shift+B**). Each branch keeps its own workflows, environments and runs, and what only one branch has comes back when you open it again. Use `{{secrets.NAME}}` for passwords: a credential APIWeave recognises in a request is left out of git and can be lost between branches, and one it does not recognise, such as a password in a plain-text body, is committed.
- **Follow your code's branch.** Link your code folder to a workspace (**Settings › Version history (git)**) and APIWeave offers to switch to or create the branch that matches your code's; it never switches by itself, and changes nothing in that folder. An agent launched from a workflow or project with no folder of its own starts there. The menu and the review page say when that code branch's pull request is merged. The [CI guide](docs/guides/ci.md#test-a-code-pull-request-with-the-matching-tests-branch) shows how a pull request in your code repository runs the tests from the branch of the same name.
- **Review and merge a branch.** See what a branch changes, with each workflow's last run on it and any secrets your teammates will need, then merge it into the main branch, update it from the main branch, or open a pull request. Conflicts are settled on your branch, with each side named. A branch can be deleted from the switcher, with a second question when it holds work that is not merged.
- **Put projects and workflows in your own order.** Drag them in the sidebar, or use **Move up** and **Move down** in the row menu. A project's workflows are now listed in the order it runs them, and moving one there changes that order. In a git-tracked workspace the order is shared with your team. Agents can reorder both too.
- **Watch a run as a video.** **Watch**, in the **Runs** tab, plays a finished run step by step at a speed you can follow: each request with its status, its time and its checks, and each browser step in a browser window with the page's address and a pointer that moves to what it clicks. The first card gives the result, and the last one counts steps and checks and shows the page a browser step failed on. **Save video** writes it as an MP4 file, or WebM where the computer cannot make MP4, that looks the same in every theme. Any finished run in history works, except a load run's iterations. Moving pictures of browser steps are kept for each workflow's last run and last passing run, and older runs show screenshots; turn them off in Settings › Storage. A step that types or shows a secret keeps none, but a secret can still be in the video when it appears and disappears within one step, or when the page splits it into separate pieces of text, so watch it before you share it. See [Watch a Run](docs/features/runs.md#watch-a-run).
- **Watch a whole project run as one video.** **Watch**, on a project's **Latest run** card, plays every workflow in turn: the page moving in browser workflows, one scene for the passed steps of the others, and each failed step by itself. The last card lists what passed, what failed and why, and what did not run. Give it a title, such as `Release 2.4`, and choose which workflows to show; any you leave out are still named with their results. See [Watch a Project Run](docs/features/projects.md#watch-a-project-run).
- **Setup for a new install, and What's new after an update.** A new profile gets an optional setup checklist on an empty Home, which **Settings › Getting started** reopens. After an update Home shows one quiet notice, and **Settings › Updates › What's new** shows what changed, offline. The first update to this version cannot know which version you had, so it shows this version's changes, with **All releases** for the rest; later updates include every version you skipped. **Later** on a new setting saves a reminder under **Saved for later** in Updates.
- **Install Playwright Firefox from Settings → Browser.** When **Playwright Firefox** is selected and missing, **Install** downloads it (about 120 MB, about 310 MB on disk) into APIWeave's data folder, with progress and **Cancel**. Nothing downloads until you click **Install**, and the download uses **Settings → Network**'s proxy and certificate authorities.
- **Run and record browser steps in Firefox.** Choose **Playwright Firefox** in **Settings → Browser**, or pass `--browser firefox` to `apiweave run`. It uses the Firefox build Playwright downloads, not the one you browse with. Automatic still picks Chrome, Edge or Chromium only.
- **A workflow remembers its browser language and time zone.** The first recording stores your computer's, so dates and numbers on a page look the same on another computer and in CI. Change them under **More actions → Browser for this workflow…**. Language support differs by browser: a run stops with an error when the browser cannot format in the stored language, instead of silently using another one.
- **Needs review for what the recorder cannot capture.** A file upload, a click on an image map, an action in a pop-up window or another action the recorder cannot save used to be missing from the workflow, at most with a message that disappeared. It is now a **Needs review** step in its place. Runs refuse to start until you replace or delete it; **Re-record from here** still works.
- **Recorded steps survive a crash, a reload or a quit.** Steps not yet saved in the workflow are kept on this computer and put back the next time you open it; **Discard** removes them. If the last action may be missing, the recording ends with a **Needs review** step.
- **Needs review: element not unique.** When nothing lasting tells an element apart from others like it, such as a record that shows only dates, prices, statuses or counts, or only a name beside a passing time, the recording saves a blocking **Needs review** step with reason `ambiguous-target` instead of guessing. Open it, pick the element again or edit the step to name a lasting detail, or delete it if it was a stray click. Steps now have **Record shows** (texts a row, item or card must all show, with an optional column or part number) and **Under heading** (the heading above the element) in the editor and MCP guide. A calendar click on day "15" is saved as "15" and finds the 15th in another month.
- **A missing extractor value is no longer silent.** A step whose extractor finds no value still passes, now with a warning in console, JUnit and HTML reports and in `runs_get`; an HTTP request also shows it on the node and in its result. A Call workflow step says how many steps inside it passed with such a warning or a contract warning. Workflows with stale extractors will start showing it. On an HTTP request, set **When a value is missing** to **Fail the step** to fail instead.
- **Settings › Storage.** See how much space run history, screenshots, videos, backups and logs use, delete each of them, and compact the database. Choose how many runs each workflow keeps, whether runs are deleted by age, and how long backups and logs stay. APIWeave says what a lower limit would delete before it saves it. Agents cannot reach these controls.
- **AppImage managers can update APIWeave.** The AppImage now carries update information, and each release includes a `.zsync` file, so AppImageUpdate, AppManager and similar tools find new versions and download only what changed. AppImages up to 1.6.2 do not carry it: update once from the app or by hand first ([#289](https://github.com/Kaysharp42/apiweave/issues/289)).
- **Use APIWeave in your browser.** Turn on **Settings › Web interface** and click **Open in browser**; after that, type `apiweave.localhost` in that browser. It is off by default, reachable from this computer only, and refuses browsers you did not open from the app. The address gains a port when port 80 is not available. Agents, version history, recording, OAuth sign-in and most app settings stay in the desktop app.
- **Choose a layout from the wand.** Point at the wand to open a menu and try **Rows**, **Map** or **Line**. A click applies your default layout, which you set in **Settings › Canvas**. Imports use it too, and so do agents that do not choose one. The command palette has all three.
- **Your agent can test a feature on its own branch.** Ask it to test on the same branch as your code and it opens or creates that branch of the workspace, and it can merge the tests into main when you ask. It can delete only merged branches. APIWeave says what it did, and asks before you leave a branch it is working on. If the workspace moves while the agent is working, its next change is refused instead of landing on the wrong branch. After APIWeave restarts, or with a client that keeps no session, it starts from whichever branch is open.
- **Map: a long workflow as a few chapters.** Map groups the steps into chapters and draws each one as a card with its name, the requests it makes, and one mark per step that shows how each did in the last run. Open a card to see and edit its steps. A failed card names the step that failed and takes you to it. APIWeave names the chapters from the requests in them; rename one to keep it. Parallel branches get chapters of their own, side by side between where they split and where they join. Leaving Map removes the chapters you did not name, and asks first.
- **Step names stay readable when you zoom out.** Below about 60% zoom a step shows its name in larger text, with its status colour. Further out it shows only the colour.

### Changed

- **Auto-layout arranges workflows in rows.** The flow reads left to right and continues on the next row, like text on a page, so a long workflow no longer becomes one thin line. Short parallel branches stay side by side, long ones each get their own rows, and a step that starts dozens of others gets a few columns of them instead of one tall one. Connections run between the steps, never behind one, including those that skip ahead or loop back; connections from one step, or into one, share a line. Undo brings the old arrangement back.
- **A group's name and controls are one bar.** They have one height, larger colour dots, and line up with the steps below.
- **The view stays still during a run** when the whole workflow fits on screen with readable names. A larger workflow is followed from further back, and in rows the view mostly moves straight down. An arranged workflow that fits also opens showing all of it.
- **Update APIWeave everywhere you share workflows.** Workspace repositories are now written in format version 3, which APIWeave 1.6 and earlier, including its CLI in CI, cannot open. Project bundles now record each workflow's layout, which 1.6 leaves out when it imports one. Older repositories and bundles still open here. The first commit after upgrading a format 1 or 2 repository adds a `canvasLayout` line to every workflow file, so all of them show as changed.
- **Browser steps use Playwright 1.66.0.** If your CI installs a browser for `apiweave run` with `npx playwright@1.64.1 install` or uses a Playwright image, change the version to 1.66.0: the new CLI does not find the older browsers. Installed Chrome and Edge are not affected.
- **Git sync no longer freezes the window.** Reading, writing and merging a workspace repository runs in the background, and sync starts after the window opens.
- **Agents arrange a workflow once, after their last edit.** `workflows_create` and `workflows_patch` no longer arrange the canvas and no longer take `layout`, so steps do not jump while an agent works. `workflows_layout` takes the layout and the chapter names, and no longer takes `direction`. If an agent forgets, APIWeave arranges the workflow two minutes after its last edit, or when you quit. Moving a step or choosing a layout yourself cancels that.
- **Screenshots of passed steps are kept for the newest 10 runs of each workflow.** Older ones are deleted shortly after the first start. Failed steps keep their screenshots as long as the run. Change this in Settings › Storage.
- **One database backup is kept, for 14 days.** It was the newest five, with no age limit. Older copies are deleted once the backup for this upgrade is complete.
- **Large response bodies and page snapshots are compressed, and repeated ones are stored once.**
- **The first start upgrades and compacts the database.** This can take a minute or more on a large database. It needs free disk space for a full backup, plus about twice the size of the data to compact it; without that second part, compacting waits for a later start. Earlier versions cannot open the upgraded database.

### Fixed

- **Images and other binary files in a workspace repository could be damaged when APIWeave committed.** New commits leave them alone. Files already damaged are not repaired: restore them from an earlier commit, or add them again.
- **Importing cURL requests into a workflow no longer makes a loop.** The requests now run last, just before **End**. Before, they could be connected after **End** and back to it. A failed check that ends the run still does.
- **A step or workflow picked from search on Home opens on the canvas.** Its tab opened, but Home stayed in front.
- **Workflows of about 2,000 steps and more can be arranged.** Auto-layout failed on them.
- **Canvas tips are readable again.** They were hidden behind the status bar.
- **Agents no longer misplace steps inside a group**, and the group is resized to fit them.
- **The e2e command keeps the whole task without quotes.** `/apiweave:e2e` in OpenCode and `/mcp__apiweave__e2e` in Claude Code kept only the first word of an unquoted task, so the agent asked for it again. They now keep up to 200 words; put a longer task in quotes. Restart the client after updating.
- **HTML reports show warnings.** Contract-check warnings were in the console and JUnit reports only.
- **The database no longer grows by gigabytes.** Every step of every run stored a full copy of all the run's variables. They are no longer stored per step, and the existing copies are removed.
- **Space freed by deleted runs goes back to the disk**, when APIWeave starts and quits. The database's write log is emptied then too, so it no longer stays at several gigabytes after a shutdown.
- **`scripts/setup.sh` works from any folder.**
- **A recorded click on a canvas lands where you made it.** It used to click the middle of the canvas and could still pass. If the canvas has another size, or is rotated or zoomed, the step now fails instead of clicking the wrong place. Record older canvas clicks again: they still click the middle.
- **Keys pressed on the page itself, such as Escape, no longer depend on the page's text.** The step could time out once that text changed.
- **A dropdown reached by scrolling stays open when the recording runs.** The recorder notes where you scrolled to, and the run scrolls there before it acts. For an older recording, turn on **Scroll to it first** on the step that opens the list, or record it again.
- **A dropdown that reloads the page no longer loses its choice.** A recording no longer adds an extra **Open a page** after a choice or other action that submits its own form. A run waits for requests that begin during or after each click, key press, choice, tick or fill: up to 5 seconds, or the step's timeout if shorter, after the action ends, so a page that takes a moment to replace its fields keeps what was filled in. A recording warns once when it drops an address opened right after an action, since a person may have opened it. Recordings made before this change keep the extra **Open a page** step: delete it when it follows a choice that submits the form, or re-record that part.
- **Correct "matches" checks no longer fail just because the computer is busy.** The regular expression check started its 100 ms time limit before preparing the check itself, so a slow setup could report that the regular expression engine failed to start. The limit now starts just before the match runs. HTTP scripts' time limit likewise now starts when the script runs, not during setup.
- **Recorded steps stay with the right row, date or price.** While an action is still happening, the recorder names the element by its record's lasting details: its own number when it has one, with the date beside it, otherwise all its lasting texts, up to four, with dates, amounts and a status beside a single lasting text. A name every record shows is added last, because it can say which list this is. A number that is only the record's place in the list is left out. A lone list item, card or dialog counts as a record; a lone card or dialog is known by its words, so a new total or time in it does not break the step. A grid part can be named by its place in the record. A click on a checkbox label and the tick it causes stay one step. Text and addresses that look like a key, token, code or password are left out; see Known Limitations for what cannot be recognised. If a record's stored details change or the record is gone, the step fails instead of using the next row. It can still act on another record that shows the same stored details. Repeated controls are told apart by their heading, and plain link addresses are kept. Generated ids, shortened names, positions, `javascript:` links, hidden fields, typed values and rich-text content are never stored as identities.
- **A click made just before Stop is no longer lost.** On a slow page, mostly inside frames, the recording could end without its last action and without a warning. **Stop** now waits up to 2 seconds for it, and leaves a last **Needs review** step if the page does not answer.
- **Cancelling a browser run no longer leaves it stuck.** Cancelling while a browser step was opening a page or finishing could leave the run stuck in Chrome, Edge or Chromium. It now stops straight away.
- **A browser run stops for windows that close themselves or stay open.** A step that opens a window now fails even when that window closes itself, and a window that opens while the last step's page settles fails the run. While a window cannot be closed, later steps do not run until it is gone.
- **Unsaved edits no longer overwrite a workflow that changed elsewhere.** When an agent, a Git sync or another device saves a newer version while a tab has unsaved edits, the next save asks whether to **Load latest** or **Overwrite** instead of silently replacing the newer version.
- **A workspace file that git ignores is no longer left out of a commit silently.** Syncing now stops, pulls included, and names the ignore rule; your edits stay in APIWeave. If you used a rule to keep environments out of a shared repository, know that removing it shares them, and that **Discard local changes** deletes what was never committed.
- **Large database upgrades now show progress.** APIWeave stays responsive during integrity checks, backups and migrations ([#338](https://github.com/Kaysharp42/apiweave/issues/338)).

## [1.6.2] — 2026-12-22

### Changed

- **The first start upgrades the database.** Each step's run status is now stored on its own, so a run records its progress with less disk work. 1.6.1 and earlier cannot open the upgraded database.
- **Home, the sidebar and the canvas respond faster.** Home reads recent runs in one pass and no longer preloads the code editor, the sidebar lists workflows without loading their graphs, and an unchanged workflow is no longer redrawn when the canvas reloads it.
- **Long and parallel runs cost less.** The live run view refreshes at most four times a second, the canvas stops following a run while another page covers it, and a load run trims old history when it starts and ends instead of after every iteration.
- **Less memory stays in use when idle.** Script workers beyond one are stopped after a quiet period, and run progress events are no longer kept for replay.
- **The installed app is smaller.** Each build ships only its own platform's native modules, and no source maps.
- **Settings › Browser checks for installed browsers less often.** The result is kept for a minute, and **Check again** shows progress while it looks.

### Fixed

- **A long description no longer stops a workspace's git sync.** Descriptions over 2,000 characters were refused.
- **Errors name workflows and environments instead of internal ids**, including a Call Workflow node whose target is gone, a broken base environment, and sync and import errors.
- **The Runs tab no longer jumps between a load run's parallel iterations.** Each one is labelled **Load run** instead of **Iteration i/n**, and finishing the load run no longer shows the data-run message.
- **The agent terminal fits its panel once its font has loaded.**
- **Switching workspace while the sidebar is loading no longer lists the previous workspace's workflows or projects.**

## [1.6.1] — 2026-12-18

The 1.6.0 build was withdrawn before publication. This release includes all changes since 1.5.1.

### Added

- **Home shows every workflow's latest runs.** A workspace now opens on **Home**, the new first row of the sidebar. Its title says what is failing, or that everything passed. Below it, each project and its workflows are listed latest run first, each with a strip of its last 30 runs: a bar for a pass, a cross for a failure, and a dash where a project run stopped before reaching the workflow. A project with a failure opens on its own. Opening a workflow lists its recent runs with who started them, the environment, the time taken and the failure. Clicking a run opens it on the canvas. The page starts on the environment with the most runs in the last 7 days, and refreshes as runs start and finish, including runs already going when it opens; if a refresh fails it keeps what it has and says so ([#283](https://github.com/Kaysharp42/apiweave/issues/283)).
- **A run records who started it.** You, an agent (by its name), a project run, or a workflow that called it. Runs from earlier versions show no one.
- **Home fits both tables to the window.** Each page shows up to 10 rows, including project headings. Search and filters cover all pages.
- **`runs_overview` gives agents the same view.** Every project and workflow with its recent runs, latest run first, as summary fields only. It returns the last 5 runs per workflow unless asked for more, and measures pace over the last 30 whatever it returns. `workflowIds` narrows it to up to 50 workflows. Home itself re-reads only the workflows that just ran, so a busy project run does not re-read the whole workspace each time.
- **Home shows when a workflow got slower.** Each passing run's mark is as tall as the time it took, and each workflow shows its **Usual** time (the median of its passes over 7 days, in the same environment) and what changed: **+490ms slower since 7:11 AM**, **Failing since …** or **Flaky**. A project with a slowdown opens on its own. **All**, **Failing** and **Slower** filter the list, **Sort** orders it, and <kbd>/</kbd> searches it by name.
- **Open a workflow on Home to see where its time went.** A chart of its last 30 runs marks each edit with ◆ and who made it, each recent run shows a bar per step, and the chosen run shows its full failure and its steps as a waterfall with each step's usual time. Arrow keys move between runs, <kbd>Enter</kbd> or <kbd>O</kbd> opens one on the canvas.
- **Act on a failed run from Home.** **Rerun failed steps** (<kbd>R</kbd>) reruns it in the environment it ran in, or with none if it ran with none. **Compare with last pass** lists each node changed since the version the last passing run used, and who edited it; every version a run used is now kept in version history, so an edit, run, edit loop never loses the one that passed. **Hand to** *agent* gives the run to your default agent to investigate.
- **Home's By API call tab.** The same runs grouped by the request they make (method and path), across workflows: response time over the last 7 days, usual and recent time with the same slower rule, the workflows that call it, and calls and failures. Agents read it as `runs_operations`.
- **Home is coloured by result.** Passed runs are green bars, failures red and slowdowns amber, on the strips, the chart and each run's step bars; the Status column reads green, red or amber; and a wide window shows each workflow's pass rate over its recent runs (green from 95%, amber from 80%, red below).
- **Every run status has its own shape** on Home's strips and chart, so none is told apart by colour alone, and text cut short on Home shows in full when you point at it.

### Changed

- **The Workflows row's icon is now a workflow glyph.** The house icon moved to Home.

### Fixed

- **Opening a workflow or selecting Projects while the workspace loads keeps your selection.** A delayed redirect to Home could hide the canvas or switch the sidebar back to Workflows.
- **A node's response stays readable in a small window.** The Response panel scrolls when the window is too short to show it, and the response tree no longer squeezes a value into one character per line: each value keeps a readable width, text wraps between words, and the tree uses the panel's full width, scrolling sideways when nesting runs out of room.

## [1.5.1] — 2026-12-14

### Fixed

- **Opening a workflow from a project's page or from the sidebar puts it on the canvas.** Clicking a workflow on a project's page landed on the welcome screen, and clicking one in the sidebar while a project's page was open appeared to do nothing; both now open the workflow's tab and return to the canvas. **New workflow**, **Duplicate**, a project run's **Open run** and an agent run notification's **Show run** do the same from a page that covers the canvas.

## [1.5.0] — 2026-12-14

> **Upgrade note: the Merge node's "Wait for any" strategy is gone.** "First completes" is now the one strategy that continues as soon as the first branch finishes, with the same runtime behaviour "Wait for any" had. A workflow saved with a Merge node on "Wait for any" no longer opens after upgrading — the app reports **Unable to open workflow** — and importing one is refused as invalid, naming the node's `mergeStrategy`. Before upgrading, open each such workflow and switch its Merge node to **First completes**.

### Added

- **A workflow can be duplicated from its row menu.** **Duplicate** copies the graph, variables, tags, node templates and selected environment into `<name> (copy)` — `(copy 2)`, `(copy 3)` … when that name is taken — in the same project, and opens the copy. Run history, version history, snapshot baselines and the source's run approvals are not copied. Agents have `workflows_duplicate`, which keeps credential-shaped values that a read-then-create would lose.
- **A workspace default environment can be chosen in the app.** Each environment row that is not already the default carries a star, **Set \<name\> as default**; choosing one clears the flag on the others, a project run preselects it, and the choice is written to the workspace repository on the next commit. `environments_setDefault` does the same over MCP.
- **A Postman collection can be imported into an existing project.** The import's **Import target** offers **Create new project** or **Import to existing project**; the second adds the collection's workflows to that project's run order. Its environment is always created fresh rather than merged.
- **A request's sent cookies are visible in its Cookies tab.** The run records the name of each cookie the request carried and whether the cookie jar or the node supplied it — never its value — above the response's own list, now **Received cookies**.
- **An environment's secret panel can add a name.** **Add secret** opens the same encrypted write form, so a secret can be created there instead of only through **Import variables…**.

### Changed

- **A new app mark, Graph W.** The app icon, tray icon, favicon and in-app marks show a workflow whose path spells W, ending on a green node.
- **The canvas stays readable while it follows a run.** It aims at the running step and the one result behind it, and never zooms out below 70% to keep up with a fast run. When the run ends it settles on a closing frame: the whole graph centred when it fits, the final step near the right edge when it does not, or the step a run stopped on in the middle. Reduced motion cuts straight to that frame.
- **The Merge node no longer offers "Wait for any".** The remaining strategies are **Wait for all**, **First completes** and **Conditional**. **First completes** continues on the first branch to reach the merge — passed, or failed with **Continue on failure** — without waiting for the branches still running.
- **`--insecure` covers every protocol the CLI can run.** It now turns off certificate verification for WebSocket and gRPC nodes as well as HTTP, SSE and browser steps; TLS is still used. In the app each node keeps its own verification switch.
- **gRPC calls go through the network proxy.** Calls and schema discovery use the configured proxy, or `--proxy` / `HTTPS_PROXY`, but only an `http://` proxy can carry them; `NO_PROXY` applies and TLS to the target stays end to end.
- **Browser steps present configured client certificates.** A certificate is presented to the exact host it names, for port 443 when it names none; a wildcard host entry is skipped. Trusted CAs still do not reach the browser.
- **Quick-add ranks name matches above description matches.** A node whose own name matches — exactly, then by prefix, word start or mid-word — comes before one that only matched through its description.
- **A failed `equals` or `type` assertion says which types it compared.** The report reads `Expected integer, found string` when the two recorded types differ, in the node, the run reports and the CLI console.
- **A Swagger refresh reports a partial import.** A complete refresh reads `Swagger refreshed: N endpoints.` (or `… from M definitions.`); a skipped definition adds `Swagger refresh partial: N definition(s) failed to import.`
- **A run is recorded complete before its browser closes.** The browser's shutdown and temporary-profile cleanup no longer hold the run open; a headed window may linger briefly after the run reads finished, and `apiweave run` still waits for the close before it exits.
- **Agents' workflow reads are smaller.** `workflows_search` cuts a description
  longer than 160 characters and marks the row `descriptionTruncated: true`;
  `workflows_get` still returns it whole. The outline and nodes views of
  `workflows_get` leave out an edge's `sourceHandle`, `targetHandle` or `label`
  when it is not set, and the nodes view leaves out canvas positions. On real
  workspaces a search page is about 40% smaller, an outline 14–18% and a nodes
  read 12–15%. The `full` view is unchanged.

### Fixed

- **A project's page can be opened from the sidebar.** **Open project** leads the project row's right-click menu and sits in its hover strip; the page holds **Run project**, the environment picker, the run cards and reports, and nothing linked to it before.
- **Deleting a project with workflows says why it cannot.** The confirmation used to promise the workflows would be unassigned; it now says a project can only be deleted when it has no workflows, matching what the delete does.
- **`apiweave run` refuses a run that reads an unset environment variable.** It already refused a missing secret; `{{env.NAME}}` was sent as written. It now runs the app's own check on every workflow it starts, called workflows included, exits `2` naming each missing value and sends nothing.
- **A secret a script reads by name is checked before a run.** A run whose script calls `aw.secrets.get("NAME")` for a secret with no value is now refused with **Missing environment variables and secrets**, in the app and in `apiweave run`, like a `{{secrets.NAME}}` placeholder.
- **The app no longer says a missing secret is sent as a placeholder.** The warning after moving a secret, the browser step's missing-secret notice and its **needs secret** chip now say that runs using the secret are refused until it has a value.
- **Path variables use the braced form the runner substitutes.** The **Path variables** hint now reads **(Use {name} in URL)** and the tutorials write `/users/{id}`, matching the runner and the Postman importer; a `:name` segment stays in the URL.
- **Remove in Manage workflows takes the workflow out of the project.** The unassign is written immediately rather than on **Save order**, and the workflow reappears under **Add more workflows**.
- **Add more workflows assigns the workflow it adds.** It now writes project membership before appending the order, so the workflow runs; before, an order-only row appeared in the dialog but was never run.
- **A workflow import no longer adds Start and End to the Add nodes palette.** Only the imported requests become templates.
- **Patching a whole node no longer moves it to the canvas origin.** When
  `workflows.patch` was sent a complete node (type and valid config) for an
  existing id without a `position`, the node's default position `{x: 0, y: 0}`
  replaced the stored one, despite the field promising that an omitted
  position stays as stored. Upserts are now always merged into the stored node.

## [1.4.2] — 2026-12-06

### Fixed

- **The headless CLI package installs and starts.** `apiweave-cli.tgz` left its
  JSONPath, XPath and XML runtime libraries out of the published package, so
  `apiweave` exited at startup with `Cannot find module 'jsonpathly'` (and
  `xpath` and `@xmldom/xmldom` would have failed next). The build now bundles
  those pure-JS libraries and publishes only the three modules it cannot bundle:
  better-sqlite3, playwright-core and zod. The release workflow now installs
  the built tarball into a clean prefix and starts it before the draft can be
  finalized, so a package that cannot start fails the release instead of
  shipping.

## [1.4.0] — 2026-12-06

### Added

- **A new interface, from the window shell to the nodes.** The top bar is gone:
  the sidebar holds Workflows, Projects, Agents and Settings, the canvas keeps
  its own toolbar, and page routes sit in a centred column with a display-only
  status bar floating over the canvas. Each route's first row is the window
  drag surface, with the native window controls inset into it. Palette, type
  (DM Sans and JetBrains Mono on a 13px scale), materials, motion and spacing
  are rebuilt throughout. Nothing about the canvas, autosave or runs changed
  behaviour: 700ms autosave, **Save** and **Ctrl+S** are the same.
- **Seven themes, chosen by sight.** **Settings › Appearance** is a gallery of
  tiles that paint themselves: Light, Dark, OLED, Mono, Catppuccin Frappé,
  Macchiato and Mocha, plus **Follow system**, which follows the OS and
  switches with it. The sidebar footer's theme button stays as a quick switch.
  A chosen theme carries through the shell, canvas, node editor, Monaco
  editors, JSON tree, native window chrome and toasts, and is remembered across
  launches.
- **Runs beside the canvas.** A new **Runs** tab in the right panel replaces the
  run history and run timeline modals. It lists the newest runs first and loads
  the selected run onto the canvas; the run view beside it shows the figures,
  secrets used and waterfall, and clicking a waterfall row frames that node.
  Rerun failed branches, export a JUnit XML or HTML report, delete a run and
  clear history are all in the tab. The list refreshes when a run starts, and a
  live run's timeline fills in as nodes finish. The toolbar's **Runs** button,
  the `⋯` menu, the command palette, a Call workflow node and a project page's
  run cards all open the same tab.
- **Move to project… from the canvas.** The canvas `⋯` menu carries the
  sidebar's **Move to project…** dialog. One dialog and one IPC path now move a
  workflow; the right panel's Settings tab is gone, and its tab strip is
  Variables, Functions and Runs.
- **The node editor names the kind once.** The title bar keeps the kind badge;
  the second row shows only kind facts — assertion rule count, delay, merge
  strategy and Call workflow target — and disappears for a kind with none. The
  merge fact reads the strategy's name ("Wait for all"), not its stored value.
- **A more legible canvas.** Nodes are neutral at rest, with the method in
  words and figure-first status lines; request and response bodies sit in
  wells; stream sockets name themselves on hover; idle edges are visible; the
  minimap works; frames, notes and group chrome keep their members readable.
  The assertion node reads the run's own assertion results, so its outcome chip
  and per-row Passed/Failed/Skipped always match what ran.
- **Form fields name their controls.** Around 200 fields in settings, dialogs
  and the node editor now give their input, select, text area or switch a
  screen-reader name and its hint, instead of leaving the label on a wrapper
  the control never saw. The theme gallery is a single-choice radio group, the
  sidebar overlay is a real modal with focus trapping and Escape, and closing a
  dialog or the command palette returns focus where it came from.

### Changed

- **One sidebar holds the whole app.** Workflows, Projects, Agents and Settings;
  the workspace switcher, environments, secrets, version history and tutorials
  are reachable from it. The footer strip is gone, and version/About live in
  the sidebar footer and **Settings › About**. The sidebar auto-rails below
  1024px and reopens as an overlay; Ctrl+B works on every route.
- **Settings pages are cards of rows.** App settings, environments and secrets,
  version history, the project page, the node editor, tutorials and the right
  panel are rebuilt on the shared primitives. A load failure is a notice on the
  card rather than a skeleton, and destructive actions ask in a dialog.
- **Labels are sentence case** across the app, docs and tutorials ("MCP
  server", "Call workflow", "Wait for all", "Bearer token"). Preferences,
  stored values and IPC channels are unchanged.
- **The status bar is display-only.** It shows the run state and "Saving…" /
  "Save failed" / "Saved" while the canvas is in front. It has no controls; the
  save model is still 700ms autosave, the toolbar's Save and Ctrl+S.
- **Chrome is drawn from theme tokens.** Floats, wells, status ink, the node
  modal's JSON tree, Monaco and the native window chrome no longer depend on
  the page being dark, so each of the seven themes paints its own.

### Removed

- **The top bar, the footer strip and the right panel's Settings tab.** Each
  page now carries its own title in its own column.
- **The run history and run timeline modals.** Their features live in the Runs
  tab; nothing was dropped.
- The unused `SlidePanel` component and the sidebar's never-shown project
  badge.

### Fixed

- **A dialog reopened while it closes is never empty.**
- **Focus and selection in the sidebar.** A row's focus ring is no longer
  covered by its action strip, and the row wash and action strip follow
  keyboard focus only, not hover or a stale selection.
- **The system theme follows an OS light/dark flip while the window is
  closed.**
- **Unsaved edits survive a rename, and a tab is marked dirty on any edit.**
  With autosave off, the tab used to report "Saved" over unsaved work; the
  status bar now says "Unsaved changes" until it is written.
- **A rerun started from the run view opens in it.** A new live run no longer
  pulls a past run's view away, and a pending jump from a Call workflow node or
  a project run waits until the canvas has finished hydrating before loading.
- **The node editor's facts follow the draft**, and a Call workflow node shows
  its target's name.
- **Canvas painting in every theme.** Frame borders carry the tint in OLED and
  Catppuccin, untaken branches stay idle, selected edges and nodes stay
  readable, and a schema-warning popover opens toward its node and closes
  cleanly.
- **A failed node no longer shows a 0ms duration**, a stream's failure shows
  its reason, and long URLs stay visible in the node editor.

## [1.3.0] — 2026-11-30

### Added

- **A run that would send a missing value is stopped first.** Before a
  workflow run, a project run or an agent's `browser_inspect` starts,
  APIWeave checks every `{{env.NAME}}` and `{{secrets.NAME}}` it would read,
  in the workflow and every workflow it calls. If an environment variable is
  not defined (or is null), or a secret has no value or an empty one, nothing
  is sent and a dialog lists each one, whether it is unset or empty, the steps
  that read it, and where to fix it: an environment variable opens its
  environment's editor, and a secret is saved right from the dialog. An
  environment variable set to an empty string is sent as written, so it does
  not stop a run. An agent's refused run shows you the same dialog, at most
  once every 30 seconds for the same workflow or project, and the agent gets
  an error naming what is missing. It can set an environment variable but
  never a secret. Agents can ask the same question without running, with the
  new `runs_checkInputs` tool. A run that names an environment that does not
  exist is refused as not found. See
  [MCP Integration](docs/features/mcp-integration.md).
- **Browser steps check their own work.** A `select` step reads the native
  `<select>` back and fails if the page changed it back. `expect-value` takes
  `match` like the other checks. A locator that finds several elements names
  the candidates in its error, and a click blocked by another element hints at
  a hidden input. A step's evidence says when the page was still changing.
- **A `fill` step's evidence records what was typed.** A value from a secret,
  or typed into a password field, reads `<SECRET>`.
- **Agents can read a run's final variables.** `runs_get` with
  `variables: true` returns the variables a finished run ended with — output
  mappings, `aw.variables.set` and extractor values — masked like every read
  and capped at 8 KiB, naming any that did not fit.
- **Easier follow-up reads for agents.** A page from `browser_inspect` stays
  readable by its `runId` for 10 minutes after its last read, so another scope
  or byte window costs no second run or approval, and `scope: "auto"` notes
  content outside the main landmark. `workflows_debugContext` accepts a
  `runId` alone. A node config key that belongs elsewhere (`description`,
  `position`, `label`, `parentId`) is refused with a hint saying where it
  goes.

### Changed

- **Workflow writes refuse broken edges.** Creating, updating or patching a
  workflow over MCP rejects an edge with a missing endpoint, a repeated edge
  id or the same connection as another edge, and names it. An edge to a
  missing node used to be dropped silently while the write still listed it as
  touched, and a duplicate edge ran its target once per copy, at the same
  time. A new `duplicate_edge` diagnostic reports graphs that already hold
  one. Saving from the canvas checks only the edges it adds or changes, so an
  edge already stored never blocks a save; importing a repository and Git sync
  still accept such graphs and diagnose them.
- **Call Workflow passes data as typed, and fails where it breaks.** An input
  mapping whose placeholder does not resolve in the calling workflow now fails
  the Call Workflow step with a message naming it, instead of handing the
  called workflow the literal `{{…}}` text. A mapping that is exactly one
  placeholder keeps its type, so an object, array, number or boolean reaches
  the called workflow as one: a script there that called `JSON.parse` on such
  a value must use it directly. Indexes such as `{{variables.items[0]}}` now
  resolve in `variables`, `env` and `data` everywhere.
- **Run history keeps addresses as visited; reports withhold them.** A page
  address or request URL is stored with its path, query and fragment, losing
  only embedded `user:password@`, and the run's own secret values read
  `<SECRET>` wherever they appear. A value a server puts in an address, such
  as a sign-in code or a signed link, is therefore stored as it was. Over MCP,
  secret-named and credential-looking query parameters are withheld in every
  address field and the fragment is dropped. JUnit and HTML report files,
  which leave the app, withhold every query and fragment.
- **Agent defaults and guides.** `secrets_list` defaults to the workspace
  scope. Diagnosis no longer warns about variables a script sets with
  `aw.variables.set` or that a calling workflow passes in. A masked variable
  read through a path is refused when a run is resumed. The MCP guide covers
  `guides_get`, filing workflows in projects, waiting on runs, shared logins
  and refused saves.

### Removed

- **A project's `projectId` field.** It was never used; `projects_create` and
  `projects_update` now reject it.

### Fixed

- **gRPC over TLS to an IP address works on Node.js 25 and later.** `apiweave
  run` on Node.js 25+ failed every TLS gRPC call to a target such as
  `10.0.0.5:443` with `UNAVAILABLE`, because the gRPC library sent the IP as
  the TLS server name, which those Node.js versions refuse. The upstream fix is
  applied until the library releases it.
- **A node whose id starts with `prev` is read by its id.** `{{preview.…}}` or
  `{{prevalidate.…}}` was taken for `{{prev.…}}` and resolved to nothing, in
  request text, a For Each's items and a Call Workflow's input mapping. Only
  `{{prev}}`, `{{prev.…}}` and `{{prev[…]}}` now mean the previous node.
- **Changing a gRPC node's call type no longer breaks saving.** Switching
  between server-streaming and another call type could turn two edges to the
  same step into the same connection, which every save then refused. The
  duplicate is dropped and the branch keeps one edge.
- **An open workflow no longer saves when nothing changed.** Autosave counted
  what the canvas only displays — branch counts, run status — as a change, so
  an open workflow kept bumping its revision under an agent editing it. It now skips a
  save equal to the stored copy, and extractor names are no longer written
  into the workflow's variables.

## [1.2.0] — 2026-11-25

### Added

- **Record after any step.** A browser step's action menu offers **Record after
  this step**. It replays the workflow through that step, records from the page
  the step left, and inserts the new steps between it and whatever followed, so
  a flow can be extended from its last step or added to in the middle without
  replacing anything. The whole insert is one undo, and it is never added as a
  parallel branch: a run drives every branch on one page. See
  [Browser Steps](docs/features/browser-steps.md#fixing-one-step).
- **Make a browser step's value a workflow variable.** A step that holds a
  literal — a fill's text, a selected option, an expected text or value, or the
  text that finds its element — offers **Make value a variable**. Choose the
  literal, name the variable, and optionally replace the same value in other
  steps; later steps read `{{variables.NAME}}`. A variable already holding the
  value is reused, a fill that looks like a password is never offered, and
  **Undo** takes the rewrite back. See
  [Browser Steps](docs/features/browser-steps.md#recording-steps).
- **Expand a browser step on the canvas to see its result.** A browser node
  now has the expand chevron the HTTP node has. Expanded, it shows the page
  the last run left behind: the screenshot, the page address, the error, and
  for a check what it expected and found. Expand several steps to compare
  their pages side by side; click the screenshot or **Full result** to open
  the node editor's result pane.
- **See a browser step's screenshot full size.** In the node editor's result
  pane, click the screenshot to open it in a dialog fitted to the window.
  Escape closes it and leaves you in the editor.
- **Outcome checks and sturdier locators while recording.** After each click or
  key press that changes the page, the recorder adds the check that proves it:
  the new path, or the alert, status message, dialog or heading that appeared.
  When Playwright's recorder would write a raw selector or CSS picked by
  position, the recorder prefers the element's role and name, label or exact
  text when that finds the same single element. See
  [Browser Steps](docs/features/browser-steps.md#recording-steps).
- **Recorded steps are named after what they act on.** A recording titles its
  steps **Fill Email**, **Click Continuer**, **Open /login** or
  **Expect Total visible**, and a placeholder in that title reads as its
  variable's or secret's name. A title you rename stays yours.
- **New workflows start as Start → End.** Every creation path now places the
  two boundary nodes and the edge between them, so a new workflow is already a
  complete graph and whatever you add after Start lands before End. See
  [The Canvas](docs/features/canvas.md#building-a-workflow).

### Changed

- **Every node has one action menu.** Right-click and the **⋯** button open the
  same menu — **Run from here**, the browser-step actions, **Duplicate**,
  **Copy**, **Save as preset**, **Expand**/**Collapse** and **Delete** — instead
  of two menus with different actions. Start and End have no menu from either.
- **Re-recording stays in its recording frame.** **Re-record from here** now
  puts the new steps back into the recording frame the replaced step was in,
  keeps the frame's name, and adds an End when the workflow has none. A group
  you made yourself is never written into: the new steps get a fresh
  `Re-recorded …` frame, and your group goes only if the replacement leaves it
  empty. See
  [Browser Steps](docs/features/browser-steps.md#fixing-one-step).
- **Step titles name variables and secrets, not placeholders.** A title built
  from an element's name shows `client` or `TEST_PASSWORD` rather than
  `{{variables.client}}` or `{{secrets.TEST_PASSWORD}}`.
- **For coding agents, browser snapshots are scoped and runs name their
  revision.** A browser snapshot from `runs_getNodeResult`, `browser_inspect`
  or `workflows_debugContext` now covers the open dialog, else the page's main
  content, by default (`scope: "auto"`); `dialog`, `main` and `page` request one
  explicitly. Run reads report `workflowRev`, the revision the run actually
  executed, and a failed browser step in a run summary names its action, page
  address and title with a pointer to its evidence. See
  [MCP Integration](docs/features/mcp-integration.md#browser).

### Fixed

- A browser step reports **was not found** only when the element never matched;
  when it matched but never became ready, the error says so.
- Saving a workflow with no changes is now a no-op: it creates no version, moves
  no revision and notifies no other reader, so an agent's next edit is not
  refused as stale.
- A browser step an agent creates without a label is now named after its action
  instead of keeping no name.
- A browser step keeps the best screenshot and page address it captured while
  the page finishes loading, instead of replacing them with an empty read.
- A new Start → End workflow is no longer overwritten by the placeholder canvas
  while the canvas is still loading.

## [1.1.1] — 2026-11-20

### Added

- **Previous and Next in the node editor.** The editor's title bar steps to
  the node before or after the one it shows, so a workflow can be walked
  without closing one node to open the next. Next follows the node's outgoing
  edges; at a fork (an Assertion's pass and fail, a fan-out) it opens a
  numbered picker with the branch the last run took highlighted, and Next
  again takes it. Previous goes back the way you came, or follows incoming
  edges, offering each input of a Merge. `←`/`→` step when focus is not in a
  text field, `Alt+←`/`Alt+→` from anywhere. Each step applies your edits,
  and the editor keeps its layout: a hidden Response pane stays hidden, and
  each node type stays on the tab you last chose.

### Changed

- **Focus selected node** in the command palette is now **Edit selected
  node**: it opens the node editor, where Previous and Next replace focus
  mode's own stepping order.
- Every dialog shares one backdrop. In the light theme, confirm and prompt
  dialogs and side panels dim slightly more, and the JSON editor's pale veil
  matches the rest.

### Fixed

- The window's minimize, maximize and close buttons (Windows and Linux) now
  dim with the rest of the window while a dialog is open, instead of staying
  bright above its backdrop.

## [1.1.0] — 2026-11-20

### Added

- **Contract checks against imported OpenAPI schemas.** An HTTP node has a
  `contract` setting (`off`, `warn` or `fail`) governing its `responseSchemas`
  check: `fail` for nodes imported from OpenAPI, `off` otherwise. A response
  status the spec does not declare is now a violation. `warn` records and shows
  violations without failing the node; the HTML and JUnit reports list them.
  `apiweave run --contract <off|warn|fail>` overrides the setting for a run,
  and **Settings → Contract check** sets it per node. This replaces the old
  always-on check, so a hand-built node with `responseSchemas` must set
  `contract` to be checked.

- **gRPC Call node.** A new `grpc` node calls a unary method of a gRPC server.
  The schema comes from server reflection (`grpc.reflection.v1`, falling back
  to `v1alpha`) or from `.proto` files stored inside the workflow, so they
  travel in `.aweproject` exports and git. The editor's **Discover** button
  lists services and unary methods and fills the message from a skeleton of the
  request type. The result exposes `response.body`, `status`, `statusCode`,
  `statusMessage`, `headers` and `trailers`; any status other than the
  configured `expectedStatus` (default `OK`) fails the node. Bearer and API-key
  auth become metadata, TLS follows Settings → Network (CAs and client
  certificates, not the proxy), and the read-only `grpc_discover` MCP tool lets
  agents list a server's schema. Streaming calls are not supported yet.

- **RFC 9535 JSONPath in the path resolver.** An extractor or assertion path
  beginning with `$` is now evaluated as JSONPath rooted at the node result
  (`$.response.body.items[?@.id==3].name`), alongside the existing dot grammar.
  A singular query returns the selected value, a non-singular query returns an
  array of every match, a query that matches nothing reports `path-missing`,
  and an expression the parser rejects reports a new `invalid-path` failure
  reason, surfaced in validation and the extractor preview. The grammar
  dispatch lives in `resolveExtractorPath`.
- **JSON-RPC 2.0 body type.** The HTTP request node now offers a JSON-RPC body
  type alongside GraphQL: a method, params (a JSON template, by name or by
  position) and an optional notification flag. It is POSTed as
  `application/json` with a per-request `id` that increases through the run, and
  a response carrying an `error` member fails the node with its code and message
  unless **Allow error responses** is turned on.
- **WebSocket node.** A new node opens a `ws://` or `wss://` connection, sends
  an ordered list of text or binary (base64) messages once the handshake
  completes, collects the incoming frames and closes on a finish rule, a
  message limit or a timeout. Like SSE it has **Ready** and **Complete**
  outputs, and its result exposes `response.body.messages`, `messageCount`,
  `termination`, `closeCode` and `closeReason`. Headers, auth (bearer, basic,
  API key, JWT, OAuth 2.0) and subprotocols go in the handshake, and the
  proxy, trusted CA, client certificate and TLS-verification settings apply.
  Finish rules accept dot paths and JSONPath.
- **For-each on Call Workflow.** A Call Workflow node can run its target once
  per item of a list: `forEach` takes `items` (a `{{...}}` placeholder, a JSON
  array literal, or a `$` JSONPath over `variables`, `env`, `data` and node
  results), an `itemVariable`, an optional `indexVariable`, `concurrency` from
  1 to 16 and `stopOnFailure`. Each iteration is its own run of the target,
  every output-mapping variable becomes an array in item order, the count is
  capped at 1000, and the node shows each iteration with a link to its run.
- **Load runs.** Run a workflow many times at once and measure it. In the
  desktop app, **Run options → Load run…** takes iterations or a data file,
  concurrency, an optional duration and ramp-up, and thresholds. In CI,
  `apiweave run --workflow <name> --concurrency 20 --iteration-count 500`
  adds `--duration`, `--ramp-up` and `--threshold "p95<500"` /
  `--threshold "errors<1%"`; a breached threshold exits `1`. A load run keeps
  per node the count, error rate, latency min/mean/p50/p90/p95/p99/max and
  throughput, plus the first failure of each node, and drops every other
  iteration's results. The console and HTML reports carry a latency table.
  See [Load Runs](docs/features/load-runs.md).

- **gRPC server streaming.** A gRPC Call node's `callType` also accepts
  `server-streaming`: the call is opened once and its decoded responses are
  collected until the server ends the stream, a finish rule matches, a response
  limit is reached or the deadline expires. Like SSE and WebSocket it has
  **Ready** and **Complete** outputs, and `response.body` carries `messages`,
  `messageCount` and `termination` beside the final status, status message and
  trailers. A non-OK final status fails the node unless it is the expected one.
  The Finish tab is shared by every stream node, so the finish-rule editor now
  lives in `StreamFinishConditionsEditor`.

- **SOAP and XML requests, XPath, and WSDL import.** An HTTP Request node takes
  `bodyType: "soap"` with a version (1.1 or 1.2), an action and a complete
  envelope, and sends the Content-Type and SOAPAction each version prescribes. A
  SOAP Fault fails the node unless its status is expected, with the fault's code
  and reason on `response.fault`. A path beginning with `xpath:` is now evaluated
  as XPath 1.0 over the response body as XML, with inline namespace declarations
  (`xpath[s=https://...]:/s:Envelope/...`), alongside dot paths and JSONPath.
  WSDL 1.1 import (**Import to Add Nodes → WSDL**) creates one POST node per
  operation from its port's `soap:address`. XML is parsed by
  `@xmldom/xmldom` and queried by `xpath`, both pure JavaScript; DTDs are
  refused so entity attacks never parse.

- **Snapshot assertions.** The Assertion node has a `matchesSnapshot`
  operator: the first run records the value at the rule's path and passes, and
  later runs compare against it and fail with the differing locations and both
  values. `ignorePaths` (JSONPath) masks values that change every run. In the
  app a baseline lives in the local database and the response view offers
  **Accept snapshot**; the CLI reads and writes `.apiweave-snapshots.json`
  (`--snapshots`, `--update-snapshots`) so CI can commit it.

- **Browser steps.** A new `browser` node is one step in a web page, driven in a
  real Chrome, Edge or Playwright Chromium on this machine: open a page, click,
  type, press a key, choose an option, tick a box, hover, check that something is
  visible or that text, a value or the page address matches, or save a value into
  a workflow variable. The browser steps of a run share one page and must form a
  single ordered chain, so a workflow can log in to a dev environment and check
  what the page shows in the same run as its API requests. Values come from
  `{{env.*}}`, `{{variables.*}}` and `{{prev.*}}`; a password comes from
  `{{secrets.NAME}}`, which only a fill accepts. See
  [Browser Steps](docs/features/browser-steps.md).
- **What a failed browser step leaves behind.** The page's address (query string
  and fragment redacted) and title, its ARIA (accessibility) snapshot, and a JPEG
  screenshot of the viewport with password fields painted over, all stored with
  the run and shown in the step's result pane. Secrets and every value typed into
  a password field are masked as `<SECRET>` in the stored result; screenshots are
  taken only on failure and are never exported.
- **Choosing the browser, and browser steps in CI.** **Settings → Browser** picks
  Chrome, Edge, Playwright Chromium, or the first of them that starts on the
  machine, and can show the browser window during runs (off by default; a run an
  agent starts always stays hidden). `apiweave run` takes
  `--browser chrome|msedge|chromium` and `--headed`.
- **Browser evidence over MCP, and `browser_inspect`.** A failed browser step's
  action, page address and title, expected and actual values, Playwright's
  message and masked accessibility snapshot now reach a connected agent through
  `runs_getNodeResult` and `workflows_debugContext`. The new `browser_inspect`
  tool runs a workflow headless up to a step (or to its end) and returns the page
  it left open, so an agent picks role and label locators from the real page
  instead of guessing from source; it records a run like `runs_create`. With
  `screenshot: true`, an inspected page or one failed step also returns its JPEG
  as MCP image content, and screenshots now paint over every element that shows
  a masked value, not only password fields.
- **Recording browser steps.** A **Record** button in the canvas toolbar opens a
  browser window with Playwright's recorder inside the page, and each action
  becomes one `browser` node in a new frame as it happens: page loads, clicks,
  typing, check boxes, options, hover and key presses. A typed value that matches
  an environment variable or a stored secret is saved as `{{env.NAME}}` or
  `{{secrets.NAME}}`, and a password that matches no secret becomes a placeholder
  secret with a **needs secret** badge and a **Save as secret** button, so the
  typed value never reaches the workflow. Popups and file uploads are not
  recorded yet. See
  [Browser Steps](docs/features/browser-steps.md#recording-steps).
- **Checks, dialogs and extracts while recording.** The recorder toolbar's
  visibility, text and value checks now arrive as `expect-visible`,
  `expect-text` and `expect-value` steps, with their expected text templated
  from the selected environment and never holding a secret: a check that would
  store one is dropped with a warning. While recording, a dialog is answered
  with OK and the step that opened it is recorded with `dialog: "accept"`, so a
  confirm flow no longer records as a cancellation. A browser step's
  right-click menu offers **Turn into extract**, which turns it into a **Save a
  value** step read from the same element. See
  [Browser Steps](docs/features/browser-steps.md#recording-steps).
- **Fixing one browser step.** A browser step's right-click menu now offers
  **Re-pick element**, which replays the steps before it in a visible browser,
  then replaces the step's element with the one you click — highlighted, not
  clicked — and changes nothing else, and **Re-record from here**, which
  replays those steps and then records from the page as the replay left it: the
  new steps replace that step and the browser steps after it, and one undo
  restores them. Both are desktop-app only. See
  [Browser Steps](docs/features/browser-steps.md#fixing-one-step).
- **A repository for a workspace an agent creates.** A workspace created over
  MCP now prompts for the same opt-in as **Create workspace**: a **Create a
  repository?** dialog offers to track it in git and create a repository as one
  of your accounts, which an agent cannot do itself. **Sync with GitHub or
  GitLab** in **Create workspace** is on by default once one of your git
  accounts is signed in. See [Git workflows](docs/guides/git-workflows.md).
- **Browser workflows in CI.** `apiweave run --evidence-dir <dir>` writes each
  browser step's screenshot to `<dir>/<runId>/<nodeId>.jpg` and its
  ARIA snapshot to `<dir>/<runId>/<nodeId>.aria.yml`, and every report links the
  files instead of carrying the page's content: the console report lists the two
  paths under the step, JUnit adds `[[ATTACHMENT|…]]` lines GitLab and
  Jenkins show beside the test, and the HTML report shows the screenshot. A
  step that fails inside a workflow reached through Call Workflow is written
  under that call's own run id and linked from the Call Workflow node's case,
  labelled with the called workflow and step. Every report, the app's export
  included, also shows what a failed step expected, what it found and the page's
  address with its query string removed. The CI guide gains a GitHub Actions job
  (the runner's Chrome needs no install) and a GitLab CI job on the Playwright
  image. See [Run APIWeave Tests in CI](docs/guides/ci.md#browser-steps).
- **Agents can build from an OpenAPI or WSDL file.** Two read-only MCP tools,
  `workflows_importOpenapi` and `workflows_importWsdl`, parse spec text into
  node templates without saving anything: OpenAPI nodes keep their
  `responseSchemas` and contract check, WSDL nodes their generated SOAP
  envelopes. Importing from a URL, cURL, HAR, Postman or a bundle stays in the
  app. See [MCP Integration](docs/features/mcp-integration.md).
- **Agents can follow a failed Call Workflow node into the workflow it
  called.** `runs_getNodeResult` and `workflows_debugContext` have a `call`
  section with the child run id, or each For each iteration's run id and
  status, and the new `workflow_call_failed` diagnostic names the child runs to
  read.
- **Tutorials for the features since 1.0.** A new **Browser steps** chapter
  (record, run and read the evidence, fix one step) and lessons on gRPC,
  WebSocket, SOAP and JSON-RPC, on snapshot and contract checks, and on load
  runs: 35 lessons in 9 chapters. Existing lessons now cover the GraphQL,
  JSON-RPC and SOAP body types, `$` JSONPath and `xpath:` paths, every
  assertion operator, For each on Call Workflow, the shared Finish tab of
  stream nodes, git sync defaults and the new CLI flags. See
  [Tutorials](docs/features/tutorials.md).

### Changed

- **Run diagnosis names why an HTTP request failed.** `http_request_failed`
  carries `evidence.cause` (`transport`, `status`, `expected_status`,
  `rpc_error`, `soap_fault` or `post_response`) with a message to match, instead
  of reporting every failure as an error status. A failed contract check is its
  own code, `contract_violation`, pointing at the violations.
- **The MCP guides cover the features since 1.0.** For each, SOAP, `$`
  JSONPath and `xpath:` paths, how to replace a node's config in one
  `workflows_patch` (an agent's Re-pick element and Turn into extract), what to
  do instead of a load run or accepting a snapshot, and a row for every code
  `workflow_diagnose` can return, held to the analyzer by a test.
  `runs_history` rows of a data-driven or load run carry their `iteration`.

- **Browser step evidence is kept for every step, pass or fail.** A browser
  step's screenshot and ARIA snapshot used to be captured only when the step
  failed; the runner now takes them after every step that runs to completion,
  so the result pane shows what the page looked like at each step of a passing
  run too. Agents read a passed step's evidence the same way
  (`runs_getNodeResult` with `sections: ["browser"]`, the screenshot with
  `screenshot: true`), and `apiweave run --evidence-dir` writes every step's
  files, which the console, JUnit and HTML reports link. A cancelled run
  still captures nothing: its browser is already closed.
- **The proxy and `--insecure` reach browser steps.** The proxy configured in
  **Settings → Network**, or `--proxy` / `HTTPS_PROXY` with `NO_PROXY` on the
  CLI, is now the browser's proxy too, for runs, recording, re-pick and
  re-record, and `--insecure` makes the browser accept an untrusted
  certificate. Trusted CAs and client certificates still do not reach the
  browser.
- **SSE and WebSocket share one stream-listener lifecycle.** The executor's
  SSE-only handshake, consumer and completion code is now a protocol-neutral
  seam (`core/runner/stream_listener.ts`) driven by an adapter per protocol,
  and finish rules are one `StreamFinishCondition` evaluated by one function.
  SSE behaves as before. The `SseFinishCondition` type is renamed
  `StreamFinishCondition`.

### Fixed

- **A failed Call Workflow node records why.** Its failure, such as
  `Sub-workflow Login failed at "Fill password": Status 404`, is now the node's
  error, so the run record, the CLI reports and agents see it; it used to reach
  only the canvas. The child step's own error inside it is reduced to an error
  class like any other stored error.
- **A server-streaming gRPC node shows its two outputs.** The canvas drew one
  socket for every gRPC call, so an edge leaving `ready` or `complete` was
  invisible — and clearing its handle to make the edge appear silently skipped
  the branch, which is how the demo's TrackShipment assertion stopped running.
  The node now draws Ready and Complete sockets, as SSE and WebSocket nodes do.
  Switching its call type rewires the edges leaving it in the same change: an
  unnamed edge becomes `ready` when the call becomes server-streaming, and
  `ready`/`complete` edges become unnamed when it goes back to unary, and the
  canvas draws them on their new sockets at once rather than after a reopen.
- **An edge that leaves a handle the node does not have is reported.** A
  `sourceHandle` on a single-output node is a warning: the canvas hides that
  edge while a run still follows it. A stream node's edge without `ready` or
  `complete` is an error: the run never follows it, so the branch disappears.
  Both name the edge and the outputs the node actually has. The canvas Run
  button now refuses a workflow with that error, or with an assertion edge
  that is neither `pass` nor `fail`, and marks the edge's source node.
- **`assertion_apply` and `assertion_validate` keep `ignorePaths`.** Both
  rebuilt each rule from its source, path, operator and expected value, so a
  `matchesSnapshot` rule's ignore list was dropped without a word (and
  `assertion_validate` refused it outright), and the snapshot compared fields
  the caller had asked it to skip.
- **A recorded check keeps the element's accessible name.** Playwright's
  recorder writes a bare `internal:role=heading` when that role is unique on the
  page at pick time, so a check on a product title became "some heading": once
  the page held more than one, the step failed on strict mode or read the wrong
  element. A recorded role locator now carries the name the accessibility tree
  already gives the element (`heading "Mechanical keyboard"`), so the step waits
  for that element instead of whatever shares its role.
- **An agent can create a workspace.** `workspaces_create` without
  `isPersonal` handed back the existing Personal workspace instead of creating
  one, because a create that did not say otherwise was taken to mean the
  Personal workspace. Only the app's first run asks for that one now; every
  other create makes a new workspace.
- **Snapshot baselines survive across CLI runs for every file.** The CLI
  imports its file into a fresh database each run, and an export without a
  `workflowId` got a random one, so `matchesSnapshot` never found its baseline
  and re-recorded. A workflow import now gives the same file the same id every
  time: the declared id when no workflow holds it, otherwise an id derived from
  the workflow's name. A project bundle's workflows keep their declared ids the
  same way, and an id already held (in any workspace) still gets a fresh one.
- **Switching workspace no longer shows the previous one's projects.** The
  sidebar clears its project and workflow lists one commit after the route
  changes, so for that commit it held the old workspace's rows while the
  selected workspace was already the new one. The sidebar and **Projects**
  manager now drop a row that names another workspace during render, which
  stops the row from resolving a local folder with the new workspace and the
  old workspace's project.
- **Recorded locators no longer keep the start of a secret.** Playwright
  shortens an element's name to a unique prefix when it builds a locator, so a
  locator could hold the first characters of a secret. A step whose locator
  shows a secret, or ends in four or more characters of one, is now not
  recorded, and neither is a picked element.
- **`response.status` and `response.fault.*` reach the values they name.** A
  dot path dropped `response.` and read the node result, so on a gRPC node
  `response.status` read the node's own `success` and on a SOAP node
  `response.fault.code` read nothing. Assertions and merge conditions now read
  the response object first, as JSONPath and extractors already did.
- **The analyzer no longer flags valid assertions.** A namespaced
  `xpath[prefix=uri]:` path, a `response.fault.*` path and a `matchesSnapshot`
  rule with no expected value were reported as errors, and a variable written by
  a Call Workflow node's `outputMapping` was reported as never produced.
- **A failed Call Workflow says which step failed.** "Sub-workflow Login failed
  in 1 node(s)" now names the first failed step and why: its error, its
  failed assertions, or the status it failed on (`Status 401`, a gRPC
  `UNAVAILABLE`), as the CLI reports the same step run on its own.
- **Accept snapshot works for an Assertion node.** The button existed only for
  a `matchesSnapshot` rule written on the HTTP node itself, so a snapshot rule
  on an Assertion node (the usual layout, and the one agents write) could only
  be re-baselined from the CLI. An Assertion node's result now lists where each
  failed snapshot differs and accepts the value the inspected node returned.
- **Choosing a WSDL file imports it.** Import nodes → WSDL kept a chosen or
  dropped file aside and imported only the text box, so the file was ignored
  and Add to Nodes stayed disabled. The file now fills the box.
- **A workspace an agent creates opens without a restart.** A workspace page
  whose workspace was missing from the loaded list showed "Workspace
  unavailable" until the app restarted; it now reloads the list once first.

## [1.0.0] — 2026-11-10

APIWeave 1.0 is the first release of the local-first desktop app as a supported
product. It brings the surface together: a visual canvas for building and
running API test workflows, git sync for a workspace's projects, workflows,
environments and node presets, a headless CI runner and standalone CLI package,
a loopback MCP bridge that agents can reach even while the app is closed, with
embedded coding agents beside the canvas, signed update manifests and a release
pipeline ready for OS code signing, and an accessibility-gated UI. It is the
first release covered by the 1.x compatibility policy.

The 1.0.0 installers are **not code-signed**. Windows SmartScreen may warn on
first launch (**More info → Run anyway**), and macOS Gatekeeper blocks the
first launch until you right-click the app and choose **Open**; see
[Installation](docs/getting-started/installation.md). Windows and the Linux
AppImage update in place; macOS and the `.deb`/`.rpm`/`.pacman` packages show
a new-version notice instead. Every update is still verified against the
update signing key built into the app before it can install.

### Added

- **Coding agents can reach APIWeave even when it is not running.** The MCP
  Server settings page now offers a stdio launcher — a small script a client
  runs with its own Node.js 20 or newer — in place of the direct HTTP URL. The
  launcher answers the handshake and lists the available tools from a catalog
  the app writes on every start, so an agent no longer sees the server as
  disconnected before APIWeave is opened. A tool call starts APIWeave hidden in
  the tray when the bridge is unreachable, then forwards the call over the
  existing loopback bridge; a dropped call is retried only when the tool is
  read-only, because a write may already have run. Node.js is the one
  requirement, and the page says so when it is missing.
- **Connect your agents.** One click per client writes the launcher into Claude
  Code's, Codex's, OpenCode's, Cursor's, VS Code's or Claude Desktop's own
  *user* settings, and **Disconnect** removes the `apiweave` entry again.
  Nothing is written until the user clicks, and only that entry is changed:
  JSON files are edited in place, so comments, formatting and other servers
  survive, and a file that cannot be parsed is left alone with an error naming
  it. Claude Code and Codex are written through their own `mcp add` commands.
  A session APIWeave launches for Codex or OpenCode then relies on the user
  entry instead of adding a second one it would merge into.
- **`/apiweave:e2e`.** A new MCP prompt is the one command that puts an agent to
  work testing with APIWeave: it finds the workspace, reads the service's code
  for real routes and fields, reuses existing workflows and conventions, builds
  journey-shaped workflows with extracted ids, assertions and negative cases,
  clears the diagnosis before running, and reports API bugs with evidence
  rather than weakening an assertion to make a run pass.

- **A release pipeline ready for OS code signing.** Once the certificate
  secrets are configured, the workflow signs macOS with a Developer ID
  certificate and notarizes it with Apple, and signs the Windows installer; a
  signed macOS build then updates itself in place. Both macOS architectures are
  packaged in one job, so a single `latest-mac.yml` covers the x64 and arm64
  zips, and update signatures gained a per-file map so the arm64 download is
  verified against its own bytes. Without the certificate secrets — as for
  1.0.0 itself — a release still builds, installs and is clearly labelled
  unsigned.
- **Base environments sync with a workspace's git repository.** An environment's
  base environment is written as its id in the environment file, validated on
  read (same workspace, no cycle, at most eight environments in a chain), and
  imported in two passes so a child may name a base that appears later in the
  snapshot. An environment whose base leaves the repository is cleared. The
  workspace format is now version 2; version 1 is still read, with every
  environment extending none, and a newer version is refused with an update
  message.
- **Node presets sync too.** A workspace's repository now holds
  `presets/<slug>--<id>.json` with the preset's stable id, name, node type and
  config. The config is sanitized like a node's (`{{secrets.NAME}}` references
  stay references), and no revision or timestamps are written. Deleting a preset
  file removes the preset locally; a preset only in the repository is created
  locally.
- **Choose the branch to track, and switch it later.** Connecting a remote and
  opening a workspace from git each offer the remote's branches with **Choose
  branch…**, and Version history has **Switch branch…**. A switch is refused
  while the current branch has commits the remote does not, while a merge waits,
  or when the target branch already exists locally with unpushed commits, so
  nothing is silently discarded; a successful switch imports the target branch's
  tree in one transaction.
- **A standalone CLI package.** Every release now attaches `apiweave-cli.tgz`,
  so a CI pipeline can install the headless runner with
  `npm install -g ./apiweave-cli.tgz` instead of cloning this repository and
  building it. The package is named `@apiweave/cli` and needs Node.js 22.12 or
  newer.
- **A 1.x compatibility policy.** The [compatibility
  reference](docs/reference/compatibility.md) states what stays stable for MCP
  tool names and arguments, the workspace repository format, the
  `.aweproject` schema and CLI flags and exit codes, and how deprecations
  work.
- **A sign-in offers the account's tagged workspaces.** When `gh` or `glab`
  finishes signing in, the dialog lists the repositories the account has
  tagged `apiweave-workspace` that hold a workspace not on this computer yet,
  all ticked, and **Open N workspaces** opens the ticked ones one at a time as
  that account. Nothing is cloned without being asked, so a workspace removed
  here is simply left unticked. Repositories already connected here, and empty
  ones, are not offered; each result, and any repository that could not be
  opened, is shown in the dialog.
- **GitHub accounts show their profile pictures.** The header's accounts menu
  and every GitHub account row load the picture from the host's public
  `/<login>.png` address, with no token and no tool call, and keep the initials
  while it loads and whenever it cannot (offline, or a private Enterprise host
  that requires sign-in). GitLab accounts keep their initials.

### Changed

- **Project bundles use the `.aweproject` extension.** The export filename, the
  import picker and detection, the bundle's `type` identifier, the headless CLI
  and the guides now name the format by its new extension. The JSON shape is
  unchanged.
- **Sync status no longer re-reads git for nothing.** A workspace's status now
  comes from what git last reported until the app next writes to the clone, so
  an edit, a cycle starting and the status Sync now returns cost no git
  processes of their own. On Windows, where starting git costs ~30 ms, an
  edit-and-sync drops from 23 to 14 processes and an idle sync from 16 to 10.
  The one thing it no longer sees is a git command run by hand inside a
  workspace's clone, until the next sync writes there.
- **The release pipeline builds both macOS architectures in one job.** That is
  what lets electron-builder write one `latest-mac.yml` covering both zips
  instead of two contradictory half-manifests, and it removes the finalize
  step that used to delete the manifest.
- **The renderer starts from a much smaller shell.** The canvas, the settings
  screens, the node editor and its export/import dialogs, and the embedded
  terminal are now loaded when they are first opened, and the Monaco editor
  registers only the editing features the app uses instead of its full feature
  set. The launch bundle drops from about 2.5 MB to under 500 KB (about 700 KB
  to 130 KB gzipped), and every JavaScript chunk is now under the 500 KB
  warning threshold; the editor core is split into on-demand chunks.
- **Connect to remote lists the repositories tagged `apiweave-workspace`**,
  including ones with commits, instead of only empty ones. A repository made
  before the topic existed appears once it is tagged, without being recreated.
- **Fonts are bundled.** The app no longer requests Inter or JetBrains Mono
  from Google Fonts at launch, so it loads no third-party font and works fully
  offline.
- **The platform floor is explicit.** The download requirements now state
  macOS 13 Ventura, glibc 2.34 on Linux, and Node.js 22.12 for source builds.
- **The unimplemented Parallel HAR import option is gone.** The import dialog
  only offers the linear mode it actually performs.
- **The embedded agent terminal runs on node-pty 1.1.0**, the current stable
  release, instead of a 1.2 beta. The PTY host still owns every agent session
  in its own process, and the packaged-app smoke test starts a real terminal.

### Fixed

- **Accessibility is gated in the UI suite.** The Playwright checks now scan
  the canvas shell, the workspace and app settings pages, and the node editor
  dialog against WCAG 2.1 A/AA, and fail on serious or critical findings.
  Fixing what the scan found: connection handles no longer carry ARIA labels
  that are illegal on a bare element; the workflow tab strip has one close
  control beside the tabs instead of a button inside each tab; the workspace
  switcher's accessible name includes the workspace it shows; muted text used
  for real labels and hints was raised to the secondary contrast; and the
  template suggestion fields expose the combobox role their ARIA attributes
  require.
- **Canvas edges stay attached after the shell resizes.** Turning the
  off-screen render optimisation off while the canvas is idle stops React Flow
  pruning edges during a sidebar or navigation collapse (issue #106).
- **Opening a workflow no longer flashes the graph in the wrong place.** The
  canvas mounts inside a resizable pane that has no width until after the first
  commit, so the first painted frame showed every node at ReactFlow's default
  transform with the toolbar collapsed to its narrowest tier; the correct view
  arrived a frame later. The canvas's contents now stay invisible until the
  opening view has been applied, so the first thing drawn is already the graph
  where it belongs with the toolbar at its full width. A workflow with no nodes
  opens immediately instead of waiting for a measurement that never comes.

## [0.22.0] — 2026-11-02

Agents can now orient themselves in a workspace and find every node that uses
a route or a credential without reading whole graphs, and APIWeave can keep
running in the tray so the MCP server and git sync stay reachable. See
[MCP Integration](docs/features/mcp-integration.md).

### Added

- **A map of a workspace for agents.** `workspaces_map` returns, per workflow
  and in pages of 30, the endpoints its request and SSE nodes call as
  `METHOD /path/{{…}}`, the variables it produces and consumes, the `env` and
  `secrets` names it references, the workflows it calls, and its latest run's
  status. It is built from names and path templates, never a config value;
  empty lists are left out and a list longer than 20 names is cut and counted
  in `omitted`.
- **Find every node that touches a route or a reference.**
  `workflows_searchNodes` now searches the whole workspace, or one project
  with `collectionId`, when `workflowId` is omitted. `query` matches a literal
  substring of the node id, label, type, request method, URL path or extractor
  name, and `ref` finds the nodes that use `variables.NAME`, `env.NAME` or
  `secrets.NAME` — in URLs, headers, query parameters, cookies, bodies,
  GraphQL, auth, scripts, extractor and assertion paths — marked `produces` or
  `consumes`, with the field each match was found in. Request matches carry
  `method` and `urlPath`. The command palette uses the same search.
- **Node schemas on demand.** `workflows_nodeSchema` returns one node type's
  config as JSON Schema, generated from the definitions the write path
  validates with, so the write tools advertise `config` as an open object
  instead of repeating the full per-type union. A rejected config names its
  node list and index in the error path, such as
  `["nodes", 1, "config", "body"]`.
- **Keep running in the tray.** **Settings > Background > Keep running in the
  tray** makes closing the window hide it instead of quitting, so the MCP
  bridge and git sync stay reachable with no window open; quit from the tray
  menu. **Open at login** starts the app hidden when you sign in, using
  Electron's login items on Windows and macOS and an XDG autostart entry on
  Linux (with an `exec-once` hint for compositors that do not read it). A
  second launch or a dock click shows a hidden window.
- **Skip secret approval for agent runs.** **Settings > MCP Server > Skip
  secret approval for agent runs** — off by default — removes the native
  approval question for every agent-started run. The destination and script
  limits still apply to each run. The preference is owned by the trusted
  bridge, so no MCP client can turn it on.
- **A code map for launched agents.** When a project's folder holds a graphify
  `graphify-out/graph.json`, the session briefing tells the agent to query it
  (`graphify query`, `graphify path`, `graphify explain`) instead of grepping;
  if graphify is installed but no graph exists, it suggests building one
  rather than running it unasked. Detection reads paths only, never repository
  files. **Settings > Agents** has a dismissible card with the install prompt,
  and the `start-here` guide points every other agent at the map.

### Changed

- **MCP reads are outline-first and bounded.** `workflows_get` defaults to an
  outline of node ids, types, labels and edges; `view: "nodes"` reads configs
  for named nodes, and `view: "full"` is refused above 64 KiB. Workflow search
  rows, run history, debug context and node evidence are compact projections
  with short cursors and explicit `omitted` counts, so a large workspace no
  longer arrives in one response.
- **One write path for agents.** `workflows_update` is gone; `workflows_patch`
  changes a subset by id, including name, description and tags, and both write
  tools lay out topology changes automatically. `guides_list` is gone too —
  `server_info` lists the guides and `guides_get` reads one.
- **The renderer stack is current.** React 19, React Router 7, Vite 8 and
  Vitest 5, Tailwind CSS 4 with daisyUI 5.7, Monaco 0.57 and xterm 6, with the
  renderer stylesheet cut from about 350 KB to 218 KB by scanning only the
  files it uses.

### Fixed

- **Settings page headers show the workspace name.** Secrets, Environments and
  Version history used to print the route's workspace id instead of the
  workspace's name.

### Security

- **Shipped dependencies patched.** Electron, the MCP SDK, zod, postcss and
  undici were updated to versions that clear the advisories affecting the
  packaged app.

## [0.21.0] — 2026-10-26

A workspace's git history can now sync as your GitHub or GitLab account, and
APIWeave can create the repository for it. See
[Keep Tests in a Git Repository](docs/guides/git-workflows.md).

### Added

- **GitHub and GitLab accounts.** The round account button at the right of the
  header lists every `gh` and `glab` account by host, shows which one the
  current workspace syncs as, and signs in to another. **Settings > App > Git
  accounts** shows the same accounts with each tool's version, an install link
  when it is missing, and the workspaces that use each account. A workspace
  connected over `https://` can sync as one account instead of whatever your
  credential helper answers with. `gh` keeps several accounts per host, so two
  GitHub accounts can each push to their own repositories; `glab` stores one
  account per host, so a second GitLab account needs a second host.
- **Sign in from APIWeave.** **Add GitHub account** or **Add GitLab account**
  runs the tool's own browser sign-in: the dialog shows the one-time code (with
  a copy button), opens the page to enter it on, offers **Open browser again**
  and stops the tool on **Cancel**. APIWeave stores no token; `gh` and `glab`
  keep it in the system keychain and are asked for one on every fetch, push and
  clone. Signing in does what the same command does in a terminal — on GitHub
  the account becomes `gh`'s active account there, on GitLab it replaces that
  host's account and sets it to HTTPS — and neither tool changes your git
  configuration.
- **Create the workspace's repository from the app.** **Create repository…**
  in **Version history (git)** makes an empty repository — no README, licence
  or first commit — private unless you choose public, owned by the account or
  one of its GitHub organizations or GitLab groups, tagged with the topic
  `apiweave-workspace`, and connects the workspace to it. A name that is
  already taken is refused by name, never reused, and APIWeave never deletes a
  repository; if the topic could not be added, the panel says so.
- **Pick a repository instead of pasting a URL.** When an account is signed in,
  every remote form asks for the **Account** first, then lists its
  **Repository**. **Connect to remote** lists that account's empty repositories
  it can push to, from the account and each of its organizations or groups;
  **Open from git…** lists the ones tagged `apiweave-workspace`, with **Show all
  repositories** for the rest. **Use a URL instead** still takes anything the
  list does not hold, and **Your own git sign-in (credential manager or SSH
  key) — another host** is for other hosts and for choosing no account.
- **Start a workspace already synced.** **Create workspace** has an optional
  **Sync with GitHub or GitLab** section, off by default, with the same account,
  owner, name and visibility fields. It creates the workspace, tracks it,
  creates the repository and connects to it. If git does not know who you are,
  the dialog asks for a name and email and carries on. If a later step fails,
  the workspace stays created — and tracked, once tracking has succeeded — and
  **Open Version history** takes you to finish it there.
- **Sync state in the workspace switcher.** Each tracked workspace's row shows
  the same state-coloured sync icon as the header, with its state as a tooltip;
  untracked rows are unchanged.
- **A tutorial chapter for version history and sync.** The lessons cover
  tracking a workspace, connecting a GitHub or GitLab account and its
  repository, syncing, opening a workspace on another machine, resolving a
  merge, and running a repository in CI.
- **A merge view for settling both copies.** **Review merge** opens a
  full-window **Resolve merge** view: the conflicts grouped under Workspace,
  Projects, Workflows, Environments and Files on the left, each with its count
  and whether it is **Resolved**; the selected item's fields on the right as
  **Yours**, **Result** and **Remote**, with **»** and **«** arrows taking a
  copy into the result (or **Use yours** and **Use remote** when the columns
  stack), an editable **Result**, and **Compare** for a read-only diff of a
  long value. **Accept yours** and **Accept remote** settle one item,
  **Accept all yours** and **Accept all remote** settle everything,
  **Previous conflict** and **Next conflict** (**Alt+↑** / **Alt+↓**) move
  between what is left, and **N changes merged automatically** lists the
  repairs the merge made on its own — positions, order, and an edge or frame a
  deletion left dangling — updated as choices are made, before **Finish
  merge**. Closing the view saves the choices.
- **A value of your own for a conflicted field.** Type into **Result** to
  settle a conflict with neither copy: text is edited as its text and stays
  text, any other value as JSON. The value is checked against the record when
  the merge finishes, a value holding secret storage or over the size limit is
  refused with a plain sentence, and a value that leaves the record invalid
  keeps the merge waiting with one copy as the way out.
- **Reconnect a workspace whose history was restarted.** **Stop tracking**
  deletes this device's history and tracking again starts a new one, so
  connecting the old repository used to be refused as unrelated history. When
  the repository holds the same workspace (the same `workspaceId`), the connect
  now starts a **two-way merge**: identical files pass, a record or file only
  one copy has is kept, and a place both copies hold with different values is a
  conflict in the merge view. A sync that finds the same situation — a recreated history folder,
  or the remote's branch replaced by another copy of this workspace — stops for
  a decision the same way. A repository holding a different workspace is still
  refused, naming it; ids that differ only in letter case say to rename the
  workspace; a repository a newer APIWeave wrote says to update the app.

### Changed

- **A waiting merge is settled in the merge view, not the old card picker.**
  The **Keep your copy** / **Keep remote copy** cards are gone; a field's
  choice is now an arrow into the result, or **Use yours** / **Use remote**
  when the columns stack, and a whole record or file is **Accept yours** /
  **Accept remote**. Closing the view saves the choices instead of losing the
  ones not sent, and **Finish merge** still sends them all.
- **A same-workspace repository with no shared history is merged, not
  refused.** Connecting it after **Stop tracking**, or syncing after this
  device's history folder was recreated, starts the two-way merge described
  above rather than sending you to **Open from git**, which could only answer
  that the workspace is already here. Nothing is pushed until every conflict is
  settled, and **Abandon merge** keeps this device's commits and offers the
  merge again on **Sync now**.
- **A local-only workspace says Local history, not Committed.** **Commit now**
  is offered only while there is something to commit, so a settled local
  history offers no action.
- **Sync icons are coloured by state** in the header and the workspace
  switcher: success when synced, muted for local history, info while syncing or
  with work waiting, warning when you must act, error when a sync failed.

### Requirements and limitations

- **Signing in to GitLab needs GitLab 17.9 or later**, whose device flow
  `glab auth login --device` uses, and a `glab` version whose
  `auth status --output json` APIWeave can read the accounts from.
- `gh` and `glab` are optional. Without them, connect a remote by its URL with
  your own git credentials, as before. Git itself is still required.

## [0.20.0] — 2026-10-22

APIWeave Cloud is gone. A workspace now syncs through a git repository you own,
on any git host. See [Keep Tests in a Git Repository](docs/guides/git-workflows.md).

### Added

- **Track a workspace in git.** **Settings > Workspace settings > Version
  history (git) > Track this workspace** keeps the workspace as a git
  repository on this machine: one JSON file per project, workflow and
  environment, written the same way on every machine, so a change reviews as a
  small diff. In auto mode a commit is made about 30 seconds after your last
  edit; with **Commit automatically** off, **Sync now** commits after listing
  what changed by name. Secret values never reach the repository:
  `{{secrets.NAME}}` references stay as written, and a credential typed into a
  request is written as `<SECRET>`. Git must be installed; APIWeave runs your
  own `git`, so your credentials and author apply.
- **Sync with a remote.** **Connect to remote** takes the HTTPS, SSH or
  `file://` URL of an empty repository and pushes the workspace's history to
  `main`. From then on the app fetches, brings in the remote's changes and
  pushes after each commit, at launch and every 5 minutes. A URL that carries a
  user name or password is refused.
- **Open a workspace from git.** **Open from git…** in the workspace switcher
  clones a repository that holds a workspace, checks every file before
  anything is created, and adds it as a workspace that syncs from then on. The
  repository holds no secret values: set the ones its `{{secrets.NAME}}`
  references use, and the dialog lists any credential withheld as `<SECRET>`.
- **Edits made on two machines merge.** When both sides changed, the app
  merges them by record, node and field. Changes that don't overlap are
  combined into a real merge commit, and nothing either side committed is
  lost. A field both sides changed differently waits as **Merge needed**:
  **Review merge** shows **Your copy** and **Remote copy** side by side, to
  keep one per field or for a whole record. **Abandon merge** keeps every local
  commit, and **Sync now** offers the merge again.
- **Sync status in the header.** A tracked workspace shows **Synced**,
  **Pending**, **Syncing**, **Incoming**, **Merging**, **Diverged**,
  **Read-only** or **Sync error** as an icon and a word, with a popover that
  says what it means and what to do. A host that refuses your push makes the
  workspace read-only instead of failing: edits keep committing locally until
  a push succeeds. Git failures are explained in plain words, with git's own
  text underneath.
- **`apiweave run` runs a workspace repository.** Point it at a checkout of
  the connected repository: `apiweave run ./my-tests`. It runs every project
  in the repository's order, or one with `--project` or `--workflow`, and
  `--bail` stops at the first project that did not complete. JUnit suites are
  named `<project>: <workflow>`. It needs no git and no database.

### Removed

- **APIWeave Cloud.** The Cloud account, Cloud sync, shared Team workspaces,
  devices, roles, end-to-end-encrypted Cloud workspaces and the Cloud conflict
  pages are gone. On upgrade the app deletes its Cloud tables and settings;
  every workspace, workflow, environment and secret on this machine stays. To
  share a workspace, track it in git and connect a remote.
- **Export to Folder and Import from Folder.** A tracked workspace's
  repository replaces them, and `apiweave run` reads it directly.
  `.awecollection` bundles, single workflow exports and Postman collections
  import and run as before.

### Known limitations

- A workspace syncs one branch: `main`, or the default branch of a repository
  opened from git. There is no branch picker.
- An environment's base environment is not written to the repository; put the
  variables a run needs in the environment itself.

## [0.12.1] — 2026-10-13

### Added

- **The agent approval dialog can stop asking.** A run an agent starts that
  would send secrets still asks the first time, but the dialog now also offers
  **Allow for this session** — no more asking for that workflow until APIWeave
  restarts — and **Never ask again**, which remembers the answer across
  restarts. Both stop matching, and the question returns, as soon as the
  workflow's secrets, destinations or scripts change, and remembered answers
  are listed, with a revoke action, under Settings > MCP Server.

## [0.12.0] — 2026-10-13

### Security

- **An agent can no longer send your secrets anywhere without asking.** A
  local agent could write a workflow that sends any stored secret to a host it
  controls, then run it over MCP. A run an agent starts that would send secrets
  now waits for you to approve it in a native dialog that names the agent, the
  workflow, the secrets and the destinations. Deny, or no answer within two
  minutes, fails the run before any request, and the agent sees
  `deniedByUser: true`. A run also now executes the Call Workflow targets as
  they were when it started.
- **The secrets key is sealed by the OS keychain.** `keyfile.json` held the
  master key in plaintext beside the database. It is now sealed with the
  operating system keychain (Keychain, DPAPI, GNOME Keyring or KWallet), and an
  existing plaintext keyfile is sealed in place on first launch. On Linux
  without a keyring it stays unsealed and the log warns. A sealed keyfile opens
  only for the same user on the same machine, so secrets no longer move with a
  copied data folder.
- **A missing keyfile no longer orphans your secrets silently.** If
  `keyfile.json` is missing or cannot be opened while the database holds
  secrets, APIWeave asks whether to quit, so the keyfile can be restored, or to
  delete the secrets it cannot open and continue. It used to create a new
  keyfile without a word.
- **The MCP token can be regenerated.** MCP settings have a **Regenerate
  token** action that replaces the access token and closes the sessions opened
  with the old one.
- **The MCP server only answers to its own address.** Requests whose `Host`
  header is not `127.0.0.1:<port>` or `localhost:<port>` are refused, so a web
  page that rebinds its domain to the loopback address cannot reach it.
- **A workflow name cannot pose as agent instructions.** The session briefing
  quotes the workflow or project name as a JSON string, so a name containing
  line breaks or Markdown cannot add headings or instructions of its own.
- **Prompts are escaped for `cmd.exe` on Windows.** An agent installed as a
  `.cmd` shim (most npm-installed CLIs) runs through `cmd.exe`, which acted on
  `&`, `|`, `%` and similar characters in the prompt. The embedded terminal now
  escapes them; a prompt with a line break is refused there, since `cmd.exe`
  cannot carry one. Launching such an agent in an external terminal refuses
  those characters instead.
- **Updates are signed, and the app refuses one that is not.** Releases sign
  each Windows and AppImage update with a private key held as a CI secret,
  and the app checks the downloaded installer against the key built
  into it before it can install. A download that fails is never installed, and
  the Updates panel says why. Previously anyone able to write a GitHub release
  asset could ship code to every install.
- **Packaged builds are locked down.** Electron fuses now ignore
  `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS` and `--inspect`,
  load only the integrity-checked `app.asar`, and encrypt cookies at rest. A
  packaged build ignores `APIWEAVE_FRONTEND_DIST`. The window has a full
  Content Security Policy instead of one covering only scripts, every web
  permission except clipboard access is denied, and the window can no longer
  be navigated to `file:` or `data:` URLs.

### Fixed

- **The environment editor lists the environment's secrets.** Its Secrets panel
  read a field the app no longer fills, so it always said there were none. It
  now lists the secrets stored for the environment.

- **Node search no longer reads a password written into a URL.** The URL path
  that node search matches (`workflows_searchNodes`) kept the whole URL when it
  could not be parsed, such as `https://user:pass@{{env.HOST}}/login`, so a
  literal password in it was searchable. Search now drops the scheme and
  authority, and matches placeholders as written rather than percent-encoded.

- **A request dragged from an imported OpenAPI group saves.** Its node carried
  `openapiMeta`, which the workflow schema did not accept, so every save of the
  workflow failed afterwards. The field is now part of the HTTP Request node, so
  the `Check API` drift badge also survives a reload.

- **Typing in an assertion rule no longer loses focus after each character.**
  Each rule card was keyed by its own contents and remounted on every
  keystroke.

- **Imported Call Workflow nodes call the imported workflows.** Importing a
  project, in the app or with `apiweave run`, left each Call Workflow node
  pointing at the original workflow, so it failed. It now points at the
  imported copy. A target outside the bundle is kept when it exists in the
  destination workspace and cleared otherwise, and the import lists each
  cleared target. A failing Call Workflow node now says why, such as
  `Called workflow <id> not found`, instead of `Node execution failed`.

- **A workflow imported into a project lands in it, or not at all.** The
  project's **Import Workflows** tab imported the workflow and then added it to
  the project in a second step; if that step failed, the workflow was left
  outside the project. Both now happen in one write.

- **Cancelling a run during a Delay node stops it.** A cancel that landed just
  before a Delay node began was missed, and the run waited out the whole delay
  while still showing as running.

- **Importing cURL commands as nodes no longer creates a workflow.** Adding
  pasted cURL commands to the **Add Nodes** panel also created a stray workflow
  in the sidebar. The commands are now only parsed, as HAR and OpenAPI
  imports already were.

- **A JSON body is always labelled JSON.** A JSON body typed as text went out
  without a `Content-Type`, so servers read it as plain text. It now carries
  `application/json` unless the request sets its own `Content-Type`.

- **An object or array placeholder value is sent as JSON.** A placeholder
  whose value was an object or array, such as an extracted response body, was
  sent as `[object Object]`. It now becomes its JSON text, inserted as a
  nested value when it stands alone in a JSON body.

- **Deleting an environment deletes its secrets.** Environment-scoped secrets
  used to stay in the database, unreachable, after their environment was
  deleted, whether locally or by a cloud sync. They now go with it, and the
  update removes the ones already left behind.

- **A failed workflow import leaves nothing behind.** Importing a workflow
  bundle with its environment created the environment first, so a bundle whose
  workflow was then rejected left a stray environment. Both are now written in
  one transaction, as a project import already was.

- **The database is backed up before an upgrade and checked at every launch.**
  Before a new version changes the database schema, a copy is saved to
  `backups/` in the data folder (the five newest are kept), and a failed
  upgrade names that copy in the startup error. Every launch runs a quick
  integrity check, and a damaged database stops startup with an error that
  points at the backups instead of failing later. Once deletes leave a quarter
  of the file empty, it is compacted at launch.

- **A loop in a workflow no longer sends thousands of requests.** A cycle
  drawn on the canvas ran until a 10,000-step budget gave out, sending a real
  request each time round. The canvas now refuses a connection that leads back
  to an earlier node and says why, and a run of a graph that has a cycle
  anyway fails before any request with `Workflow contains a cycle: A → B → A`.
- **A `"` in a variable or secret no longer breaks a JSON body.** A
  placeholder inside a JSON string is now JSON-escaped, so quotes,
  backslashes and line breaks in its value stay inside the string. A
  placeholder standing alone as a value (`"id": {{variables.id}}`) is still
  inserted as is. This applies to JSON bodies and to raw bodies with a JSON
  `Content-Type`.
- **A huge generated length fails the node instead of the app.**
  `randomString`, `randomAlpha`, `randomNumeric`, `randomHex` and
  `randomNumber` refuse a length above 10,000 and fail the node with that
  message; `{{randomString(1000000000)}}` could exhaust memory. A dynamic
  function that rejects its input now always fails the node instead of
  sending the placeholder text verbatim.
- **`{{randomChoice(a,b,c)}}` picks from every option.** It always returned
  the first one, because the options arrived as separate arguments and only
  the first was read.
- **Ctrl+R during a run no longer reloads the window.** Electron's default
  menu was still installed behind the frameless window, and its Reload
  (Ctrl+R) and Close (Ctrl+W) accelerators answered any keystroke the app did
  not claim, so Ctrl+R while a run was going reloaded the window. Windows and
  Linux now have no application menu; macOS has only the App, Edit and Window
  menus, so Cmd+C, Cmd+V and Cmd+Q keep working.
- **Deleting a synced workspace now deletes it in Cloud.** The deletion was
  queued in a table that the local delete emptied, so it never reached the
  server. It is now kept in its own queue, survives restarts and network
  failures, and is pushed even after the workspace's sync binding is gone.
- **A local edit and its queued cloud change are saved together.** They were
  two separate writes, so a failure between them could keep an edit that never
  synced. Now both are saved, or neither is.
- **Disconnect says what it throws away.** The confirmation now counts the
  changes not yet synced and the failed changes that disconnecting discards,
  and offers **Sync now** first while anything is unsynced.
- **Linking a cloud account asks about unsaved tabs first.** Linking from the
  signed-out state closes every tab, and it did so after the account changed,
  losing unsaved edits. It now asks **Save**, **Discard**, or **Cancel** for
  each such tab before signing in, and **Cancel** stops the link.
- **A canvas save no longer overwrites an agent's edit.** Saves now carry the
  revision the canvas loaded, and a workflow changed elsewhere since (over MCP,
  cloud sync, another window) refuses the save instead of being silently
  replaced. Your edits stay on the canvas, and a notice offers **Load latest**
  or **Overwrite**. `workflows_update` accepts `expectedRevision` as well.

- **Redirects no longer leak credentials or resend a POST.** A followed
  redirect to another origin drops `Authorization`, `Cookie` and
  `Proxy-Authorization`; a redirect from HTTPS to HTTP is refused; a 303, or a
  301/302 answering a POST, is followed with a GET and no body. Previously every
  hop resent the headers, method and body to wherever the server pointed.
- **Every Set-Cookie header is kept.** A response setting several cookies kept
  only the last one, so assertions and extractors on the others failed. The
  `set-cookie` header now holds every cookie, one per line.
- **A failed request says why.** DNS failures, refused or reset connections and
  TLS errors (expired, self-signed or mismatched certificates) are now reported
  with their cause and code, such as "Network error: connection refused by
  localhost:8080 (ECONNREFUSED)", instead of "Node execution failed".
- **Large and binary response bodies are kept honestly.** A body over 1 MiB is
  stored up to 1 MiB and marked truncated with its full size, instead of being
  left empty when the server sent a `Content-Length`. A body that is not UTF-8
  text is stored as base64 instead of corrupted text.
- Turning off TLS verification on a node no longer opens a new connection pool
  for every request.
- **A cancelled run is recorded as cancelled.** Cancelling a run, including one
  waiting in a Delay or a Merge, now saves it as `cancelled` in History and in
  Call Workflow sub-runs, with the interrupted node shown as skipped.
  Previously it was saved as completed or failed, and a cancel during a Delay
  showed the run as passed. A Merge waiting on its branches now stops on cancel
  instead of waiting out its 30 s window.
- **An HTTP request node's timeout is honoured above 30 s.** The node's timeout
  is now the request's only deadline; a hidden 30 s cap cut longer timeouts
  short. A timed-out request now says "Request timed out after Ns", and a
  cancelled one is no longer reported as a timeout.
- **Secrets used only inside a called workflow are resolved.** A
  `{{secrets.*}}` placeholder that appears only in a Call Workflow target (at
  any depth) was sent as literal text; secrets for the whole call tree are now
  resolved when the run starts, and masked in its history like any other.
- **Secret values no longer reach the run history.** Every secret a run
  resolves is now replaced with `<SECRET>` in what the run stores and streams:
  request URLs, response headers and bodies (including an API that echoes your
  `Authorization` header), extracted variables and messages, in Call Workflow
  sub-runs too. URL-encoded and JSON-escaped forms and `Basic` credentials are
  caught as well. Previously only the URL query string was hidden, so a secret
  echoed in a response was stored in plain text. Secrets shorter than four
  characters are not masked.
- **A failed start no longer leaves a dead process behind.** When startup fails
  before the window opens (a database from a newer build, a failed migration, an
  unreadable keyfile), APIWeave shows an error naming the cause, the log file and
  the data folder, then exits. Previously the process stayed running without a
  window and held the single-instance lock, so every relaunch silently did
  nothing.
- **Recent edits are no longer lost on tab close or quit.** The pending 700 ms
  auto-save is sent when a tab is switched or closed and before the app quits,
  instead of being dropped. Closing a tab or quitting with changes that are still
  unsaved (auto-save off, or a failed save) now asks **Save**, **Discard** or
  **Cancel** instead of discarding them silently.
- **Switching tabs no longer discards unsaved edits.** With auto-save off (or
  after a failed save), a tab you switch away from keeps its unsaved changes,
  shows the unsaved dot, and brings them back when you return to it. Closing
  that tab, quitting, or disconnecting the cloud account asks **Save**,
  **Discard** or **Cancel** about it, and **Cancel** keeps the account linked.
- **The node editor no longer throws away edits.** Escape, a click outside the
  editor and its close button now keep the edits, as Previous and Next already
  did; only **Cancel** discards them. `Ctrl+S` (`Cmd+S` on macOS) inside the
  editor, including in its text fields, applies the edits to the node and saves
  the workflow, and the editor stays open.
- **A crashed window can be recovered.** If the renderer process dies, a dialog
  offers **Reload** or **Quit** instead of leaving a blank window.
- **A render error no longer blanks the window.** A view that fails to draw
  (a page, the canvas, or the response inspector in the node editor) is replaced
  by a message with the error and **Try again**, **Reload** and **Copy error
  details**; the rest of the app keeps working, and the error is written to the
  log.
- **The JSON editor no longer throws away edits.** Escape, a click outside and
  the close button used to discard unapplied JSON. With changed text they now
  ask **Apply**, **Discard** or **Keep editing**.

- **Run history no longer grows without limit or slows down long runs.** Each
  workflow keeps its newest 100 runs; older finished runs are deleted, with
  their node results and response bodies, whenever a run finishes. The History
  panel loads compact run summaries a page at a time and fetches a run's full
  results only when you open it. Storing each node's result no longer rewrites
  every earlier result of the run, so a run with many nodes no longer gets
  slower with every node that completes.
- **Importing a file into a project works.** From a project's import dialog, a
  workflow bundle always failed validation, and an OpenAPI or HAR file failed
  to create its workflow. Both now create the workflow in the project. The HAR
  preview also now honours the chosen import mode and the **Sanitize** option,
  which it used to ignore.
- **Large JSON responses no longer freeze the window.** The response tree
  opened every row of the body, so a 1 MB response mounted hundreds of
  thousands of elements. A collection with more than 100 entries now starts
  collapsed, and a body over 100 KB opens one level at a time.
- **The node editor's header badges show their tooltips.** The rule count,
  delay, merge strategy and called-workflow badges had tooltips that never
  appeared.
- **The import dialogs, Run History and the tab bar work from the keyboard
  and with a screen reader.** The curl, HAR, OpenAPI, project and Import to
  Add Nodes dialogs and Run History are modal dialogs: they are announced with
  their title, keep focus inside while open and close on Escape. The workflow
  tab bar and every panel tab strip are tab lists: the arrow keys, Home and End
  move between tabs.
- **Keyboard shortcuts use ⌘ on macOS.** Every Ctrl shortcut now answers ⌘
  on a Mac (Ctrl+Tab stays on Control, since ⌘Tab switches apps), the labels
  in the help, command palette and hints show ⌘, and Backspace deletes the
  selected nodes, since a Mac keyboard has no Delete key. The shortcuts help
  now lists every shortcut, undo, redo and grouping included: it reads the
  same table the key handlers match against.
- **Copy, paste and duplicate act on the whole selection.** They used to take
  one node and drop its connections. They now take every selected node, the
  nodes inside a selected frame, and the edges between them; the paste gets
  new ids, lands offset from the originals and is selected.

### Added

- **Import environment variables from a file.** **Import variables…** in the
  environment editor reads a `.env` file, a flat JSON object or a Postman
  environment export, previews each key as new, changed or unchanged, and keeps
  or overwrites existing values as you choose. Keys that look like credentials
  are imported as secrets by default: sealed into the environment's secret
  store and never shown or written as plain variables. **Export .env** saves
  the plain variables.

- **Search workflows and nodes from the command palette.** `Ctrl+K` now finds
  workflows by name and nodes in any workflow by label, method, URL path or
  extractor name, with the match highlighted. Choosing a node opens its
  workflow and centres the canvas on it.

- **Keep tests in a git repository.** **Export to Folder** writes a project
  as plain JSON: `project.json` (order, enabled / continue on fail, secret
  names), one file per workflow under `workflows/` and one per environment
  under `environments/`. Files are written deterministically (sorted keys,
  nodes and edges by id, whole-pixel positions, no timestamps or revisions),
  so a one-node change diffs as one line and teammates merge cleanly.
  Exporting again updates the folder in place and removes only the files it
  wrote for deleted or renamed workflows. **Import from Folder** creates or
  updates the project by id; a changed workflow keeps its previous version in
  history, an unchanged one is not touched, and one missing from the folder
  is moved out of the project, not deleted. `apiweave run <folder>` runs the
  folder in CI. Secret values are never written. See
  `docs/guides/git-workflows.md`.
- **Version history.** Every workflow keeps its earlier versions — the
  workflow as it was before a change replaced it — so a bad auto-save, an
  agent's edit, an import or a cloud sync can be undone. A version is kept at
  most every 10 minutes of canvas editing and always before any other change;
  the newest 50 are kept, for up to 90 days. **Version history** on the
  toolbar shows what restoring a version would change and restores it, as a
  change you can undo the same way. Versions stay on this computer. Agents can
  list them (`workflows_listRevisions`); restoring is the user's.

- **Rerun from a node, or rerun failed branches.** After fixing a failed step,
  rerun only that part of the workflow: **Run from here** on a step (its node
  menu or right-click), or **Rerun failed branches** from the Run menu or a
  failed run in History. Upstream steps are not sent again — their stored
  results and variables are reused, merges join the branches that passed, and
  a rerun that would need a value history only holds masked is refused instead
  of sending `<SECRET>`. The new run is marked **Rerun of** its source in
  History. Agents pass `resume` to `runs_create`.

- **JWT Bearer auth.** HTTP nodes can sign a fresh JWT for every request
  (HS256, RS256 or ES256) from a payload template with placeholders, adding
  `iat` and, by default, a five-minute `exp`, and send it as a bearer token or
  in a header of your choice. The signing key is a `{{secrets.NAME}}`
  reference (a PEM key that lost its line breaks still works), and every
  signed token is masked in run history and reports.
- **HTTP Digest auth.** HTTP nodes can authenticate with Digest (RFC 7616,
  MD5 or SHA-256 and their `-sess` variants, `qop=auth`): the request is sent,
  and answered once more with credentials when the server challenges it. The
  password is a `{{secrets.NAME}}` reference.
- **AWS Signature V4 auth.** HTTP nodes can sign their requests for AWS APIs
  with an access key ID, a secret access key and an optional session token
  (both `{{secrets.NAME}}` references), a region and a service. The request is
  signed last, after the pre-request script, and again on every retry attempt;
  a signed request does not follow redirects. Works in the CLI with secrets
  from the environment.
- **GraphQL requests.** HTTP nodes gain a GraphQL body type with a
  highlighted query editor, a JSON variables editor and an optional operation
  name. It is sent as `{query, variables, operationName}` JSON, or as query
  parameters for a `GET`. Placeholders work in all three; the variables are a
  JSON template, so a standalone `{{variables.id}}` can be a number. Postman
  GraphQL bodies now import as GraphQL. To fail on a `200` that carries GraphQL
  `errors`, assert `response.body.errors` **not exists**.
- **Proxy, private CAs and client certificates (mTLS).** Settings > Network
  sends every request through an http(s) proxy (with a bypass list and Basic
  credentials), trusts the operating system's certificate store (on by
  default, so a corporate root installed there just works in the packaged app,
  which ignores `NODE_EXTRA_CA_CERTS`) and extra PEM CA files, and presents a
  client certificate (PEM certificate and key, or PFX) to the hosts it names.
  Files are checked when saved; the proxy password and passphrases are stored
  encrypted and never shown again. The settings are not reachable over MCP. The
  CLI gains `--proxy` (and honours `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY`),
  `--ca-cert`, `--use-system-ca` and `--client-cert host=cert,key[,SECRET]`.
- **Automatic cookies.** Each run keeps a cookie jar: a cookie a response sets,
  including on a redirect, is sent by every later request of the run that it
  matches by domain, path, `Secure` and expiry, so a session-cookie login works
  across nodes without extracting the cookie. A Call Workflow child shares its
  caller's jar. A node's own cookie rows override the jar's cookie of the same
  name, and **Use cookie jar** (on by default) turns it off for one request.
- **Response validation: regex, type and JSON Schema operators.** Assertion
  rules (and Retry `until` rules and SSE finish conditions) gain `matches` and
  `notMatches` (a regular expression, bare or `/pattern/flags`), `type`
  (`string`, `number`, `integer`, `boolean`, `object`, `array`, `null`) and
  `matchesSchema` (an inline JSON Schema, draft 2020-12 by default, or draft-07,
  2019-09 or draft-04 by its `$schema`). A failed schema rule lists its first 10
  violations with where in the value and why, in the node's result, JUnit and
  HTML reports and the CLI console. A regex match runs in the QuickJS sandbox
  and is stopped after 100 ms, so a backtracking pattern cannot freeze the app;
  values over 100,000 characters fail the rule. Schemas are interpreted by
  `@cfworker/json-schema`, never compiled to code. A value of the wrong shape
  for its operator is flagged before the run (`assertion_expected_invalid`).
- **Contract checks from OpenAPI.** An HTTP Request node can carry
  `responseSchemas`: a JSON Schema per status (`200`, `2XX`, `default`) that the
  response body must match, or the node fails with the violations. OpenAPI and
  Swagger import fills it from each operation's JSON responses, with every
  `$ref` resolved into the schema and OpenAPI 3.0's `nullable` and Swagger's
  dialect converted; **Add schema assertions** in the import dialog turns it
  off. **Settings → Response schemas** lists and removes them.
- **Scripts on HTTP requests.** An HTTP Request node has a **Scripts** tab
  with a pre-request script, which runs on the resolved request just before it
  is sent and can change its method, URL, headers and body (sign it with
  `aw.crypto.hmacSha256`), and a post-response script, which reads the
  response, sets workflow variables and runs custom checks with
  `aw.test(name, fn)` and `aw.expect(value)`; a failed test or a thrown error
  fails the node, naming the script's line and column. Scripts are synchronous
  JavaScript in a sandbox (QuickJS compiled to WebAssembly) with no network,
  file system or timers, a time limit (1 s by default, up to 30 s) and a 32 MB
  memory limit. They read secrets only by literal name, `aw.secrets.get("NAME")`,
  so those secrets are resolved up front, masked in console output and results,
  required by `apiweave run`, and covered by the approval an agent's run needs;
  the approval dialog now also says when a workflow runs scripts. Console
  output and test results appear in the node's output, run history, JUnit
  (`<system-out>`), HTML and console reports. Imported Postman scripts are
  still kept as notes, and can now be ported by hand. See
  [Scripting](docs/features/scripting.md).
- **Import Postman collections.** **Projects → Import → Postman** turns a
  Postman Collection v2.1, and optionally a Postman environment, into a new
  project: one workflow per folder (nested folders named `Parent / Child`) or
  one per request, each request with its method, URL, query, path variables,
  headers, body (raw, urlencoded, form-data text fields, GraphQL) and
  inherited auth (bearer, basic, API key, OAuth 2.0). Variables go to one
  **Postman: …** environment, dynamic variables such as `{{$guid}}` to
  APIWeave's dynamic functions, and test scripts that check the status or
  store a response value to Expected status and extractors; other scripts are
  kept in a note. Credential values are never imported: each becomes a
  `{{secrets.NAME}}` reference, and the preview lists the secrets to create.
  `apiweave run` runs a Postman collection directly. Collection v1 and v2.0
  files are refused with a request to re-export. See
  [Migrate from Postman](docs/guides/migrating-from-postman.md).
- **OAuth 2.0 for HTTP requests.** The Auth tab offers OAuth 2.0 with two
  grant types. **Client credentials** runs headless, in the app and in
  `apiweave run`: the token is fetched before the request, reused until it
  nears expiry, and fetched again once if the API answers 401. **Authorization
  code with PKCE** signs in once through **Get token**, which opens your
  browser and receives the redirect on a one-time `127.0.0.1` listener; the
  access and refresh token are sealed in a secret you name, refreshed
  automatically when they expire, and never stored in the workflow or an
  export. The CLI takes a refresh token as that secret. Client secrets are
  `{{secrets.NAME}}` references only, and every fetched token is masked in run
  history, events and reports.
- **Data-driven runs from a CSV or JSON file.** A workflow can run once per
  row of a data file, each row's values read as `{{data.<column>}}`: a CSV
  file's header names the columns, a JSON file is an array of objects. In the
  app, **Run with data** beside **Run** picks the file; the toolbar shows
  **Iteration 3/10**, each iteration is its own History entry with its place,
  a failed iteration does not stop the next, and Cancel stops the rest. In CI,
  `apiweave run --iteration-data <file>` (`-d`) does the same for a workflow or
  a whole project, `--iteration-count` (`-n`) repeats a run, `--bail` stops at
  the first failed iteration, and the reports have one suite per iteration
  (`Health check [iteration 2]`). Agents pass one row as `data` on
  `runs_create`. Row values are never stored with a run and are not masked:
  keep secrets in the secret store.
- **Poll async APIs with Retry.** An HTTP request can now repeat itself:
  **Settings → Retry** sets the attempts, the wait (fixed or exponential with
  a cap) and **Until** rules, the same rules an Assertion node takes, checked
  against the request's own response — for example status 200 and
  `response.body.status` equals `done`. Without rules it retries network
  errors, timeouts and 5xx responses. A run cancel stops it mid-wait; the
  result keeps every attempt, the output panel and canvas node show the
  count, and a condition that never holds fails the node with "Condition not
  met after N attempts". Reports and `apiweave run` list the attempts.
- **Run tests in CI with `apiweave run`.** A headless command runs an exported
  workflow or `.awecollection` project under plain Node, with no Electron and
  no window, and exits 0 when every run passes, 1 when a test fails and 2 on a
  usage or configuration error. Pick an environment from the file with
  `--env`, layer values on it with `--env-file` and `--var`, and supply
  secrets as `APIWEAVE_SECRET_<NAME>` variables, `--secret` or
  `--secrets-file`; a missing secret stops the run before any request, and
  secret values are masked in all output. It prints a per-step console report
  and writes the JUnit and HTML reports (`--reporter cli,junit,html`), with
  `--bail`, `--timeout-request` and `--insecure`. Build it from `app/` with
  `npm run build:cli`; see the new CI guide for a GitHub Actions job.
- **Run a whole project.** The project page has a **Run project** button: pick
  an environment and every enabled workflow runs in the project's order, each
  as an ordinary run with its own History entry. A failed workflow stops the
  project unless its row says **Continue**; the workflows after a stop are
  skipped. The card follows the run live, opens any workflow's run, cancels,
  and lists earlier project runs (the newest 50 per project are kept). Agents
  can do the same over MCP with `projects_run`, `projects_getRun`,
  `projects_listRuns` and `projects_cancelRun`; an agent's project run still
  asks before any workflow sends secrets.
- **JUnit and HTML run reports.** Export a finished run from History, or a
  finished project run from its card, as JUnit XML for CI or as one
  self-contained HTML page; APIWeave asks where to save it. A project run
  report has one test suite per workflow. Reports are built from the stored,
  masked run and leave out headers, bodies and variables. The unused
  temp-folder report artifacts and their handlers are gone.
- **Delete runs from History.** Each finished run in the History panel has a
  delete button, and **Clear history** deletes every finished run of the
  workflow. Runs still in progress are kept. Agents connected through MCP
  cannot delete run history.
- **Crash capture in the log.** Uncaught exceptions and unhandled rejections in
  the main process, renderer and child-process crashes (including the agent PTY
  host), failed loads and unresponsive windows are recorded in the daily log
  file, and each session's log opens with the app, Electron and OS versions.

### Changed

- **The installed app is about 165 MB smaller.** Every library the window
  uses was shipped twice: once inside the bundled renderer and again as a
  loose copy in the app archive, which grew to 183 MB. The archive now holds
  only the five packages the main process loads at runtime, and is 18 MB.

### Removed

- **The project-wide Continue on Failure toggle** in Manage Workflows. Project
  runs follow each workflow row's own Continue/Stop flag, so the project-wide
  switch had nothing to decide. The setting behind it is gone too: projects no
  longer store it, export it in `.awecollection` bundles or sync it. A bundle
  or a synced project that still carries it imports as before, without it.
- **The workflow-level Continue on Fail toggle.** It was never saved and the
  runner never read it, so it had no effect. Failure handling is per node:
  each node's **Continue on failure** toggle in its Settings tab.
- The renderer's startup gate, left over from the retired HTTP backend. Its
  spinner never showed and its error screen was unreachable.
- The web sign-in leftovers: the marketing landing page, the `/login` route,
  the admin route guard, the deployment-mode switch and an "Auth bootstrap
  failed" screen. The desktop app has one local owner, so none of them could
  be reached. The workspace switcher's **Manage workspaces** entry, which did
  nothing, is gone with them.
- The sidebar's workflow paging. The workflow list always returned every
  workflow, so the infinite scroll never loaded a second page; its "Showing
  all N workflows" footer is gone with it.
- Two unused packages: `@fallow-cli/beacon`, a coverage-telemetry SDK that
  nothing imported, and `axios`. Neither ran, but both shipped inside the app.

## [0.11.0] — 2026-09-23

### Added

- **In-app tutorial library.** A bundled, offline learning library — 24 lessons
  across seven chapters (First steps, Requests and data, Control flow, Debug and
  observe, Organize and reuse, Agents, App) — reachable from the header book
  icon, the workspace empty state, and the command palette (`learn`, `guide`,
  `tour`, `help`). Lessons open as a route in the same shell as the canvas, so
  opening one never closes a workflow tab, and each carries its outcome,
  prerequisites, numbered steps, an example, the expected result,
  troubleshooting, and related lessons. Progress and the last-read position are
  kept locally, and lessons that call a public endpoint say so.
- **Follow-along practice.** **Follow along** starts a practice session for a
  lesson and returns to the workspace, where the instructions float beside the
  canvas — a lower-left panel on a wide region, a resume strip on a narrow one.
  The practised lesson and step persist across restarts, and opening another
  lesson to consult it neither changes nor ends the session.
- **`{{...}}` autocomplete where references are typed.** The HTTP node's
  variable cheat sheet — which grew with the workflow until the node was mostly
  documentation — is gone; names now complete in the fields themselves. One
  matcher (prefix, then substring, then subsequence, so `{{variable.` still
  finds `variables.token`) drives a popover for plain inputs and textareas and a
  Monaco provider for the JSON body. Suggestions come from the workflow's
  variables, the active environment's, the reachable secret *names* (never
  values), the dynamic functions, and the response paths, and are wired into the
  node's URL, query, path, headers, cookies and body, the modal URL and
  JSON/raw bodies, every key/value row, the auth fields, the SSE URL, merge
  conditions, call-workflow mappings, and assertion values. The same pass
  corrects `{{prev.response.cookies.session}}`, an example that went out as
  literal text because the executor's result carries no cookies — only an
  assertion reads one.
- **Labelled JSON tree actions.** The response and node-output JSON trees show
  copy and save-as-variable as labelled pill buttons instead of unlabelled
  glyphs.

### Changed

- **Private-network targets are no longer blocked.** `SafeHttp` stopped
  blocklisting loopback, RFC1918, link-local, and IPv6 ULA addresses, so a node
  reaches a dev service on the machine that authored it, the way Postman or curl
  would. The **Settings → Private networks** opt-in added in 0.7.8 is removed
  end to end, with its IPC handlers and the `http.allow_private_networks`
  setting.
- **Electron 33 → 44** (Chromium 130 → 144). This fixes a GPU process
  segfault against Mesa 26.2 — on both the Wayland GBM scanout path and
  `EGL_CreateWindowSurface` under X11 — where Chromium silently demoted itself
  to SwiftShader for the rest of the session. better-sqlite3 12 → 13 (N-API) and
  electron-builder 25 → 26 come with it, and the now-unnecessary native-rebuild
  machinery is deleted.

### Fixed

- **Secret references survive sync and export.** A config field whose *key*
  looked sensitive (`token`, `apiKey`, …) dropped the whole field rather than
  keeping the key with a blanked value, so a `{{variables.token}}` /
  `{{secrets.*}}` / `{{env.*}}` wiring vanished from the cloud payload and the
  `.awecollection` bundle and dangled on the next pull. Sensitive leaves now
  keep their key and preserve a reference verbatim while blanking literals —
  including nested leaves, URL query values (duplicate parameters judged one by
  one, and base-reference templates), and extractor paths, which are response
  paths rather than credentials.
- **JSON body editor typing lag and dropped spaces.** The Body tab's Monaco
  editor fought a self-feedback loop: every keystroke normalized the whole HTTP
  config three times and echoed it back through a prop-synced effect, re-setting
  the editor's draft on every character. The panel now resyncs only from the
  node's saved config.
- **Expanded-node query, path, header and cookie fields save the shape they
  claim to.** Those textareas hold raw `key=value` text while the persisted
  contract is `KeyValuePair[]`; the save boundary now reduces them, the way the
  main process does on write, and existing arrays pass through so the optional
  `active` flag survives.

## [0.10.2] — 2026-09-16

### Added

- **Windows MSI installer.** The `msi` target was configured but the release
  workflow overrode it with an explicit `nsis`-only build, so no `.msi` ever
  shipped. The Windows build now produces both installers and the release
  checklist requires the `.msi` asset.

## [0.10.1] — 2026-09-14

### Fixed

- **Cloud sync "Keep local" conflict loop.** Resolving a push-detected
  conflict with Keep Local asked the server to apply the local copy, then
  discarded the server's `resultingRev` and re-enqueued the same payload at
  the superseded `cloud_rev`. The next push returned `CONFLICT` with the
  user's own payload as the cloud winner ("No structural differences"),
  looping forever. Resolution now converges to the server-returned revision
  (`convergeServerKeepLocal`), writes the winning copy when the local record
  is a tombstone or missing, and re-pushes only genuinely newer queued edits.
- **Canvas toolbar clipping.** The toolbar picked its density from hard-coded
  width thresholds that no longer matched the button set, so Run could hang
  off the edge at widths that still passed the labels tier. It now resets to
  labels on width change and steps down tiers by measuring
  `scrollWidth > clientWidth` in a layout effect before paint.
- **Blurry node text on zoom.** The scrollable node textarea wrapper stayed a
  scroll container (`overflow: auto`), promoting it to its own composited
  layer that the compositor resampled under the canvas zoom transform. The
  wrapper now uses `overflow: clip` at rest (no composited layer) and becomes
  a real scroller only on `focus-within`, preserving caret, wheel, and resize
  behavior while editing.

## [0.10.0] — 2026-09-11

### Added

- **SSE Stream node.** A bounded Server-Sent Events listener for contract
  tests. Its **Ready** output fires once the handshake succeeds, so a
  downstream trigger cannot race the subscription; **Complete** fires with the
  collected events after an event cap, a matching finish trigger, a timeout or
  cancellation.
- **Right-click to add a node.** The canvas context menu is now the node
  palette anchored at the cursor, with search, saved presets and imported
  OpenAPI groups. A clicked or Enter-selected node lands at the cursor.
- A workflow can have more than one End node.

### Changed

- **Leaner MCP bridge for edit-and-debug loops.** The tool catalogue shrank
  from about 528 KB to 300 KB across 54 tools, seven superseded tools were
  removed, and new focused reads and a debug context replace whole-workflow
  dumps. Patch schemas are strict, so an unknown key is rejected.
- The conflict merge view is a three-pane layout with per-field accept and
  reset controls.
- Call Workflow nodes show the target workflow's name instead of its id.

### Fixed

- Cloud sync heals a missing cached config on the next launch instead of
  stopping with "not linked to any workspace", and a paused sync shows a
  readable reason.
- MCP previews truncate on UTF-8 boundaries and no longer overrun their byte
  budget; debug context no longer reports unreached End nodes and untaken
  branches as blocked.
- Run creation over MCP survives a deleted idempotency replay target.

## [0.9.1] — 2026-09-08

### Added

- **End-to-end encryption for Cloud workspaces.** A Cloud workspace can be
  encrypted with a passphrase, so the server stores only ciphertext.
- **Cloud attention.** Locked workspaces, conflicts, encryption choices, sync
  errors and expired sign-ins are surfaced in one banner, on the account menu
  and in the workspace switcher. A workflow with an unresolved conflict shows a
  banner on its canvas.
- **Opening prompt for agents.** The agent launch menu takes a prompt that is
  sent to the agent it starts. Agent sessions show their start time, and the
  stdin prompt mode can be chosen in agent settings.
- The update banner also announces available and downloading updates.

### Fixed

- The unlock dialog no longer blames a wrong passphrase for a network,
  sign-in or access problem, and names a passphrase rotation by an admin as a
  possible cause.
- A record that is still sealed is never written to local tables.
- The login-shell PATH merge no longer collapses PATH on Windows test runs.

## [0.9.0] — 2026-09-04

### Added

- **Group frames and notes.** Frames group nodes on the canvas and move them
  together; notes hold free text. Neither runs, and both round-trip through
  export and Cloud sync.
- **Undo and redo** for canvas edits.
- **Command palette and focus mode.** Search actions and nodes from the
  keyboard, and step through a workflow's nodes one at a time.
- **Canvas navigation.** Drag modes, camera lock, snap to grid, a pane
  overview and per-node focus.
- **Partial MCP edits.** `workflows_patch` merges node fields instead of
  replacing the node, `workflows_get` can return a subset of nodes, and node
  results can be read while a run is still going. Unknown dynamic functions
  are flagged before a run.

### Changed

- The canvas moved from React Flow 11 to React Flow 12 (`@xyflow/react`).
- A warmer light theme, and node chrome that shows each node's kind on a cap.
- Each node renders inside its own error boundary, so one broken node no
  longer blanks the canvas.
- Periodic background work pauses while the window is hidden.

### Fixed

- Text no longer blurs while the canvas camera moves.
- Auto-layout reads each node's measured size, and lays framed nodes out
  inside their frame.
- Swagger refresh caches are bounded.

## [0.8.6] — 2026-08-31

### Added

- **Duplicate and move for environments and secrets.** Environments can be
  duplicated (copy without secrets or default flag, dangling cross-workspace
  base links dropped) or moved to another workspace (re-homes the row, clears
  dangling workflow `selectedEnvironmentId` / sibling `baseEnvironmentId`
  references and the default flag, and reassigns scoped secrets so they are not
  orphaned by cascade delete). Secrets can be duplicated or moved across scopes
  with sealed ciphertext carried without ever exposing plaintext; deliberately
  excluded from the MCP surface alongside `set`/`delete`. The workspace pages
  now group environments and secrets by owning workspace with duplicate/move
  dialogs and warnings about what gets cleared. Also fixes an
  `EnvironmentStore` / `ScopedSecretList` race where a slow response for an
  abandoned workspace could clobber the current list.

- **Agent-driven runs and writes visible in the renderer.** A run started over
  MCP was invisible: now a `apiweave:run-started` broadcast (with workflow
  identity) lets any open canvas adopt a matching run and stream it exactly like
  one of its own, including camera follow; on mount it also picks up a run
  already in flight. A companion `apiweave:agent-write` fact (`{domain, action,
  workspaceId?}`) emitted from the MCP bridge triggers a refresh of workspace,
  project, environment and node-preset lists instead of waiting for window
  focus. Deleting a workspace over MCP or via cloud tombstone now correctly
  removes its workflows from any open canvas and no longer throws
  `FOREIGN KEY constraint failed` on `cloud_record_state` writes.

### Fixed

- **Beautify button no longer minifies.** `BeautifyButton` toggled between
  format/minify on a flaky indentation heuristic, collapsing the body back to
  one line on the second click; now it is format-only (`tryFormatJson`), the
  unused `tryMinifyJson`/`formatOrMinifyJson`/`isBeautified` helpers are
  removed, the JSON body auto-formats when opening the panel or switching body
  type to JSON so bodies imported via cURL/HAR/Postman/MCP display readably,
  and the Monaco editor chunk is warmed on mount in parallel with its config.

## [0.8.5] — 2026-08-27

### Fixed

- **Sync variable redaction kept the key.** `sanitizeVariables()` dropped a
  workflow/environment variable entirely when its name looked sensitive
  (`token`, `apiKey`, `password`, …) instead of keeping the key and blanking
  just the value like every other sensitive field. A variable named `token`
  holding a credential vanished from the cloud payload, breaking
  `{{variables.token}}` references on the next pull (including the same device
  after logout/login). Now the key survives with the value blanked — or
  preserved verbatim if it is a credential-free `{{...}}` reference — matching
  the header/cookie contract.

## [0.8.4] — 2026-08-27

### Fixed

- **Secret withholding on export preserves variable refs.** Auth leaves that
  carried a `{{variables.*}}` reference alongside a secret-shaped key were
  incorrectly blanked on `.awecollection` export and sync. The shared redaction
  walk now preserves `{{...}}` references in auth leaves. Also tightens leaf
  detection so credentials smuggled alongside a reference are still caught.

## [0.8.3] — 2026-08-27

### Fixed

- **Agent roster missing/stale on Linux and macOS.** A GUI-launched app does
  not inherit the user's shell PATH, so the Agents roster's `--version` probes
  ran against whatever a `.desktop` entry or Finder launch happened to hand
  the process — reporting an installed CLI (e.g. Claude Code in `~/.local/bin`)
  as not-found, and resolving another (e.g. `opencode`) to a stale copy earlier
  system directories instead of the newer one on the user's real PATH. The app
  now runs the user's login shell once at startup (`$SHELL -ilc 'env'`, with a
  `passwd`-entry fallback when `SHELL` is unset, as on a Finder launch) and
  merges its PATH into the process's before any agent detection, embedded PTY
  launch, or external-terminal launch resolves an executable.

## [0.8.2] — 2026-08-27

### Added

- **Daily log files.** Main-process and renderer output goes to one
  structured log file per day instead of the console.
- **MCP auto-layout.** Graph writes over MCP lay out the nodes they add, and a
  `workflows_layout` tool lays out a whole workflow.

### Changed

- App-wide settings open as routed pages instead of modals.

### Fixed

- The run camera follows the nearer branch at a fan-out instead of the first
  one to report.
- The `environments_setVariable` tool description says which namespace it
  writes and points at the secrets tools.

## [0.8.1] — 2026-08-23

### Fixed

- Packaged builds failed to load the database: better-sqlite3 is rebuilt for
  Electron before packaging.

## [0.8.0] — 2026-08-23

### Added

- **Embedded agents.** Launch a local coding agent (Claude Code, Codex,
  OpenCode, Gemini and others) attached to a workflow or project, in a
  terminal docked in the app or in an external terminal. Sessions run in a
  separate PTY host process, survive a window reload, show whether the agent
  is working or idle, and can be resumed after they finish. Each agent is
  briefed on the workflow it is attached to and wired to the MCP bridge.
- **Live updates from agent writes.** A workflow an agent changes over MCP
  refreshes on the open canvas.
- **Move workflows and projects between workspaces.**
- Swagger UI pages that list several API definitions can be imported.
- The Windows installer is also published as a `.zip` for manual download.

### Changed

- The canvas toolbar adapts to its own width instead of the window's.
- Cloud conflict resolution defers the push until you confirm, with a revised
  merge view.

### Fixed

- The last selected workspace is remembered across restarts, and open tabs
  are scoped to their workspace.
- Toasts can be closed: the close button sat under the window drag region.
- A stale default environment id from local storage no longer breaks a run.
- Autosave no longer fires right after a workflow loads.
- Minimap display glitches.

## [0.7.8] — 2026-08-14

### Added

- **Run camera.** While a run executes, the canvas camera follows the active
  branch with a physics-based tracker (attention focus plus damped spring) that
  tracks one run front at a time. Any manual zoom, pan, or fit-view suspends the
  follow immediately; a **Follow run** pill on the canvas hands control back.
  The minimap freezes while the camera is in motion and unfreezes the moment you
  take over.
- **Expected status on HTTP Request.** A per-node `expectedStatus` (one code or
  a comma-separated list, e.g. `409` or `409, 422`) fully replaces the default
  2xx-passes rule, turning the request itself into a negative test: a match
  passes (a matched 409 renders green with its status text), anything else —
  even a 2xx — fails. The expected status is echoed on transport errors and
  persisted in run results. The analyzer suggests this control over the
  `continueOnFail`-plus-status-assertion pattern
  (`continue_on_fail_status_check_migratable`), and a new
  `assertion_fail_wired_on_all` notice flags assertion `fail` handles that all
  land on `end` (same behavior as leaving them unconnected).
- **Private networks opt-in.** A new **Settings → Private networks** toggle
  (off by default) lifts the SSRF block on RFC1918/unique-local hosts (`10/8`,
  `172.16/12`, `192.168/16`, `fc00::/7`) for HTTP request nodes and URL imports
  through the one shared `SafeHttp` instance; link-local, metadata, and
  multicast addresses stay blocked either way. The choice is persisted under
  `app_settings` (`http.allow_private_networks`) through new
  `settings.get` / `settings.setPrivateNetworks` handlers, and takes effect
  immediately.
- **Sync failure visibility.** `cloud.listFailedRecords` plus an in-app Failed
  Records dialog surface dead-lettered sync records; rejected IPC dispatches are
  logged to `main.log`; the real server rejection reason reaches save toasts
  instead of a generic failure.

### Fixed

- **Workflow last run disappearing.** Opening a node's editor after a run no
  longer drops the last run's results from the canvas.
- **Sync credential redaction.** Push, pull, and export now share one redaction
  contract: request bodies and headers sync with leaf-level credential
  redaction (secret-shaped leaves blanked, `{{...}}` references preserved),
  cookie values are always withheld, URLs are stripped of credentials, and a
  fail-closed `assertNoSecretValues` pass runs on every outgoing payload.
  `.awecollection` export redacts bundle bodies leaf-by-leaf with the same walk.

### Security

- The renderer CSP now pins `wasm-unsafe-eval`, closing a vector on the
  packaged renderer.

## [0.7.7] — 2026-08-13

### Added

- **Expected status on HTTP Request nodes** and the
  `assertion_fail_wired_on_all` analyzer notice (both described under 0.7.8).
- MCP authoring improvements: run results list each node's unresolved
  placeholders, `runs_getNodeResult` returns node-level diagnostics, and write
  tools take a `return` option (`summary`, `diagnosis` or `full`).

### Changed

- The window title bar is merged into the app header.

### Fixed

- The analyzer diagnoses a failure from the runner's verdict, not the raw
  status code.

## [0.7.6] — 2026-08-09

### Fixed

- The account menu crashed when the avatar URL was missing, and showed a
  rectangular avatar.

## [0.7.5] — 2026-08-09

### Added

- **Store response values as variables** by picking them in the response
  tree of an HTTP Request node.
- Workflow authoring over MCP is discoverable and can be verified by the
  agent.

### Changed

- Side-panel tips open as an on-demand sheet instead of a footer.

### Fixed

- Start and End nodes and branch edges are painted with the run status.
- Switching Cloud accounts scopes the workspace list to the new account.

## [0.7.0] — 2026-08-06

### Added

- **Auto-update** from GitHub Releases on a pinned update channel, under the
  policy chosen in **Settings → Updates** (notify by default; automatic only
  where the platform can self-install), with staged rollouts and a kill switch
  for bad releases.
- The app icon is set for the installer, taskbar and Start menu.

### Fixed

- Update errors are shown as a short message instead of a raw error dump.

## Current — local-first desktop

APIWeave is a single-process Electron app. The renderer is the ReactFlow canvas;
the Electron main process owns the IPC handler registry, the workflow executor,
the SQLite store, the encrypted secret store, and the local MCP bridge. There is
no separate backend, worker, or database server, and no Docker stack to run.

### Added

- **Local-first single process.** Workflows, projects, environments, runs, and
  secrets live in a single SQLite database file under the OS user data
  directory. No account is required to use the app.
- **Visual workflow canvas.** ReactFlow canvas with drag and drop, 700ms
  debounced auto-save, adaptive polling, copy and paste of nodes, and persistent
  node templates. A **Save** toolbar button and the `Ctrl+S` shortcut flush the
  workflow to disk immediately, bypassing the debounce; auto-save still runs in
  the background.
- **Seven node types.** HTTP Request, Assertion, Delay, Merge, Call Workflow,
  Start, and End.
- **Call Workflow node.** Runs another workflow in the same workspace inline as
  one step, mapping caller variables in and the sub-workflow's variables back
  out. The sub-workflow shares the run's environment and secrets, so only
  `{{variables.*}}` need mapping, and a `{{secrets.*}}` reference in an input
  mapping is refused rather than copied into a plain child variable. Execution
  is inline: no child run row and no new run-history surface, with the calling
  node's result carrying the sub-workflow summary. A cross-workspace target or a
  direct self-call is rejected on save; nesting is capped at 8 levels so a cycle
  created by editing a target later fails the node cleanly instead of hanging.
- **Node presets.** A workspace-scoped library of saved node configurations
  (`node_presets` table, `nodePresets.*` IPC domain, `nodePresets_*` MCP tools).
  Save any configurable node from its `⋯` menu, then drag it onto any canvas in
  the workspace; rename and delete from the palette. Configs are canonicalised
  and validated against the node type on write. Presets are local-only — there
  is no sync record type for them, so they never leave the machine.
- **Workflow variables and extractors.** JSONPath extractors pull values from a
  response into workflow variables; four placeholder namespaces plus dynamic
  functions resolve values before a request goes out.
- **Projects.** Ordered groups of workflows with a per-workflow `continueOnFail`
  flag and a color tag. Projects export as `.awecollection` bundles that carry
  references only — never secret values, ciphertext, or per-scope private keys.
  A workflow belongs to at most one project at a time, or to none.
- **Environments.** Named bundles of variables that you select for a run. The
  effective environment feeds `{{env.*}}` and is the narrowest scope the runner
  checks for `{{secrets.*}}`. The header's **Default environment** selector is a
  per-machine convenience preference that preselects the environment for new
  workflows; each workflow keeps its own selection.
- **Environment inheritance.** An environment can extend a base environment in
  the same workspace (`baseEnvironmentId`), and the run resolves the chain
  base-first with each descendant overriding the names it redefines. Plain
  variables only — the `environment > workspace` secret scope chain is
  unchanged and secrets are never inherited. Self-reference, cross-workspace
  bases, and cycles are rejected, and chains are bounded at 8 levels. The base
  link is not yet part of the Cloud sync payload, so it stays on this machine.
- **Encrypted secret store.** Libsodium sealed-box write-only ingress against a
  single per-install keypair; the sealed ciphertext is stored verbatim and
  opened at run time with the key derived from the per-install keyfile. The
  `{{secrets.NAME}}` placeholder resolves through a local scope
  chain: the selected environment wins, then the workspace store
  (`environment > workspace`). The metadata-only display shows name, scope, key id,
  and last update time — never the value or ciphertext. There is no read API
  for stored secret values reachable by a user, IPC handler, or MCP tool.
- **In-process runner.** The `RunScheduler` claims pending runs, the
  `WorkflowExecutor` walks the node graph, `safe_http` makes outbound HTTP
  calls with SSRF guards, and `dynamic_functions` evaluates placeholder
  functions. Progress streams to the renderer over IPC; no polling. Large
  response payloads live in a separate blob table. A node that two paths
  converge on is entered once: the second arrival joins the first instead of
  re-sending the request and re-walking the subtree behind it.
- **Resume groundwork.** Run records carry `resumeFromRunId` / `resumeFromNodeIds`
  lineage links and the executor supports starting from chosen node ids, but the
  resume UI is not exposed in this release: **Run** always executes the full
  workflow from Start.
- **Local MCP bridge.** An opt-in loopback HTTP server at `127.0.0.1:<port>`
  exposes the IPC handler registry as a second transport so local AI agents on
  the same machine can drive the app. It uses a static per-install token and is
  off by default. No remote trigger, no webhook, no public port.
- **Import.** OpenAPI 3.x, Swagger 2.0, HAR, and cURL import.
- **Optional APIWeave Cloud sync.** An optional Cloud account enables two-way
  sync of test structure (workflows, environments, projects, and secret
  references) and collaboration in shared Cloud Workspaces (owned by a Cloud
  Team) across machines. The desktop app is fully usable
  without a Cloud account. Cloud never builds or runs tests, never stores run
  history, and rejects `secrets` and `runs` fields on sync and conflict paths.
- **Cloud conflict resolution.** When a local and a Cloud copy diverge, the
  conflict list shows a semantic diff per field, detection time, and the
  author of the Cloud-side change. Resolutions cover keep-local, take-remote,
  and field-level picking; mergeable conflicts auto-merge, and conflicts
  resolved on another machine are reconciled on the next sync.
- **Team-aware workspace switching.** The workspace switcher labels every
  workspace with its source (Personal workspace, Personal Cloud space,
  Team · <Team name>, On this device) so duplicate names stay distinguishable.
  The creation dialog offers Personal or Team ownership, consults the
  server-authoritative `canCreateWorkspaces` capability, and creates Team-owned
  Cloud Workspaces from the desktop.
- **Run event broker.** Run lifecycle events stream through a broker, and MCP
  clients can subscribe to resources over the bridge instead of polling.
- **Rebuilt assertion engine.** Assertions resolve the upstream HTTP result
  through graph predecessors, persist structured value-free evidence for every
  configured rule (including rules skipped by `failureMode: "first"`), support
  header and cookie sources, expected-value templates with secret references,
  and canonical JSON comparison semantics.
- **MCP safety hardening.** Streamable HTTP requests are origin-validated
  against DNS rebinding, every tool carries intent annotations (read-only,
  destructive, idempotent, open-world) plus output schemas and structured
  content, and run projections redact bodies, headers, cookies, URLs, variable
  values, raw errors, and assertion actual values.
- **Run playback on the canvas.** The canvas plays a run back rather than
  mirroring it. Status events queue in the runner's order and release under two
  rules: a node cannot light up until the traversal into it has landed, and a
  node that lights up holds that state for a minimum dwell. Playback trails the
  run and compresses its tempo as the backlog builds, so a workflow of fast
  responses reads as a sequence instead of arriving in one frame. The toolbar
  and the end-of-run hydration wait for playback to settle, and hydration
  ignores a result that a newer run has superseded. The camera now follows the
  active branch during a run (see [0.7.8](#078--2026-08-14)); any manual zoom or
  pan takes over immediately.
- **Node and edge visual language.** All seven node types share one shell that
  carries idle, running, passed, failed, and skipped state. Edges are bezier
  paths that take their state from the node they leave, with a single
  GPU-composited dot travelling an active edge instead of a marching dash across
  the SVG layer; nothing on the canvas animates while no run is executing.
  Connection handles are 8px sockets inside a 20px hit area, and deleting an
  edge is keyboard-reachable. Both themes are held to WCAG contrast floors by
  test: light mode expresses state as a tighter coloured ring plus a body tint
  where dark mode uses luminance.
- **Keyboard shortcuts and dark mode.** `Ctrl+N`, `Ctrl+S` (flush to disk now;
  auto-save still runs), `Ctrl+R`/`F5` (run), `Ctrl+J` (JSON editor), plus
  context-aware copy and paste.

### Fixed

- **Arch (`.pacman`) install.** The pacman package's dependency list carried a
  Debian-only package name (`http-parser`) that has no Arch equivalent,
  which made `pacman -U` refuse the install with an unresolvable-dependency
  error. The pacman target now declares its own `depends` (`gtk3`, `nss`,
  `libxss`, `libxtst`, `at-spi2-core`) instead of inheriting electron-builder's
  Debian-oriented default list.

### Security

- Secrets are write-only at every layer. Plaintext secret values are never
  accepted on a write path and can never be read back through any UI, IPC
  handler, or MCP tool.
- The masking layer scrubs every resolved secret value before persistence, so
  run history never holds plaintext.
- The MCP bridge is loopback-only and token-gated; the token is treated like a
  private key.
- Secret values and run history are never synchronized to Cloud.

## Retired surface

The earlier self-hostable web application was retired and its stack removed.
The following, present in earlier builds, are gone and not coming back to the
desktop app:

- The Python backend, FastAPI, Beanie, Motor, and the separate worker.
- MongoDB and GridFS storage.
- The Docker Compose self-hosting stack.
- Webhooks, HMAC webhook execution, and remote triggers.
- The multi-tenant organization/workspace/member model, outside collaborators,
  invites, and the append-only audit log.
- Scoped service tokens, environment protection with required reviewers, and
  the trusted-token bypass.
- OAuth/OIDC and SSO login on the desktop side.
- APIWeave Cloud (removed in 0.20.0): the Cloud account and sync, shared Team
  workspaces, devices and roles. A workspace syncs through a git repository
  instead.
- The `SECRET_ENCRYPTION_KEY` server env var, per-instance DEK/KEK envelope
  model, and the `environment > workspace > organization` secret scope chain.
  The desktop uses a per-install keyfile and the `environment > workspace` local
  scope chain.
- `runtime_secrets` ad-hoc run-time secret input. Every secret must exist in the
  local store at the right scope before a run starts.
- The global `Environment.isActive` flag. The single global "one active
  environment" model is gone, replaced by a per-machine default-environment
  preference (the header selector) plus a per-workflow selection that overrides
  the preference for that run.
- The flat `/api/environments`, `/api/collections`, `/api/workflows`,
  `/api/webhooks`, and `/api/runs` HTTP paths and the
  `/api/orgs/{orgSlug}/...` scoped paths. The desktop renderer talks to the
  main process over a typed IPC channel; it does not call a separate HTTP
  backend.

Migration from the retired web surface to the local-first desktop app is a
clean install. There is no automatic upgrade path from the retired stack. See
[Installation](docs/getting-started/installation.md) and
[Architecture](docs/reference/architecture.md) for the current product.

[1.6.1]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.6.1
[1.5.1]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.5.1
[1.5.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.5.0
[1.4.2]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.4.2
[1.4.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.4.0
[1.3.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.3.0
[1.2.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.2.0
[1.1.1]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.1.1
[1.1.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.1.0
[1.0.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v1.0.0
[0.22.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.22.0
[0.21.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.21.0
[0.20.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.20.0
[0.12.1]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.12.1
[0.12.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.12.0
[0.11.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.11.0
[0.10.2]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.10.2
[0.10.1]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.10.1
[0.10.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.10.0
[0.9.1]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.9.1
[0.9.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.9.0
[0.8.6]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.8.6
[0.8.5]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.8.5
[0.8.4]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.8.4
[0.8.3]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.8.3
[0.8.2]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.8.2
[0.8.1]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.8.1
[0.8.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.8.0
[0.7.8]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.7.8
[0.7.7]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.7.7
[0.7.6]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.7.6
[0.7.5]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.7.5
[0.7.0]: https://github.com/Kaysharp42/apiweave/releases/tag/v0.7.0
