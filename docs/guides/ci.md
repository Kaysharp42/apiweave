# Run APIWeave Tests in CI

*How to run a workspace repository, an exported workflow or a project from the command line with `apiweave run`, so a CI pipeline can fail a build on a broken API. For anyone wiring APIWeave tests into GitHub Actions, GitLab CI or any other runner.*

## Prerequisites

- Something to run: a workspace repository (a folder holding `.apiweave/format.json`, see [Keep Tests in a Git Repository](git-workflows.md)), a workflow export (`.json`, from **Export…** on the workflow's sidebar row, or the row's hover **Export workflow**) or a project bundle (`.aweproject`, from **Export…** on the project's sidebar row, or the row's hover **Export project**). See [Projects](../features/projects.md) for exporting a bundle. A Postman Collection v2.1 runs too, converted on the fly; see [Migrate from Postman](migrating-from-postman.md).
- Node.js 22.14 or later (on the 23 line, 23.6 or later) on the machine that runs the tests.
- The released CLI tarball (see [Install the CLI](#install-the-cli)), or a checkout of this repository if you are [building the CLI from source](#build-the-cli-from-source).

## How it works

`apiweave run` is a plain Node program: no Electron, no window and no APIWeave data folder. It reads the file or folder you give it, imports it into a temporary in-memory database with the same importer the app uses, runs it with the same runner, prints the result and exits:

| Exit code | Meaning |
|---|---|
| `0` | Every run passed. |
| `1` | A test failed: a node or assertion failed, or the run was cancelled. |
| `2` | Usage or configuration error. Nothing was run. |

![apiweave run passing its steps in a terminal, writing JUnit XML and exiting 0](https://apiweave.app/media/docs/ci-loop.webp)

### When the job is cancelled

On Ctrl+C or `SIGTERM`, the signal a CI system sends when a job is cancelled, the CLI cancels the running workflow, writes the reports and evidence with what ran until then, and exits `1`. The interrupted workflow is reported as cancelled and the later ones of its project as skipped. A second signal ends the CLI at once, without reports.

On GitHub Actions' Linux runners, write `exec apiweave run` as the last command of the step, as the examples below do. GitHub sends the signal only to the step's shell, and `exec` puts the CLI in its place. Without it the CLI never hears of the cancel and there is no report. The steps that save the reports need `if: always()`.

A Postman collection is converted exactly as the app's [Postman import](migrating-from-postman.md) converts it, then runs as a project; a Postman environment passed to `--env-file` becomes its environment, named `Postman: <environment name>`.

A project bundle runs as a project run: its enabled workflows, one after another, in the project's order. A workflow that fails stops the project unless its row is set to **Continue**. A workflow export runs that one workflow.

A workspace repository runs every one of its projects the same way, one after another, as one report named after the workspace (see [Run a workspace repository](#run-a-workspace-repository)). Git is never involved: the CLI reads the files of a checkout and does not need git installed.

## Install the CLI

Every release attaches a small, npm-compatible CLI package. It contains the
headless runner, its worker and the migrations; it does not contain Electron.

```bash
curl -fsSL -o apiweave-cli.tgz \
  https://github.com/Kaysharp42/apiweave/releases/latest/download/apiweave-cli.tgz
npm install -g ./apiweave-cli.tgz
apiweave run ./tests --env Staging
```

For a repeatable pipeline, replace `latest` with the release tag you want to
pin. Pin 1.7.1 or later for a repository in format version 3; see
[Format version 3](git-workflows.md#format-version-3-and-older-apiweave-versions):

```bash
curl -fsSL -o apiweave-cli.tgz \
  https://github.com/Kaysharp42/apiweave/releases/download/v1.7.1/apiweave-cli.tgz
```

The package is named `@apiweave/cli`; it is distributed as the release tarball
for now, not from the npm registry. The command it installs is `apiweave`, and
it needs Node.js 22.14 or newer (on the 23 line, 23.6 or newer).

## Build the CLI from source

From the repository's `app/` folder:

```bash
npm ci --ignore-scripts   # --ignore-scripts skips the Electron download the CLI does not need
npm run build:cli         # writes dist/cli/apiweave.cjs
node dist/cli/apiweave.cjs run ../tests/api.aweproject --env Staging
```

To build the installable package locally, run `npm run build:cli:package`; the
tarball lands in `dist/`. During development, `npm run cli -- run <file> ...`
builds and runs in one step. `npm link` inside `app/` puts an `apiweave`
command on your `PATH`.

## Run a file

```bash
apiweave run ./tests --env Staging
apiweave run api.aweproject --env Staging
apiweave run api.aweproject --workflow "Create order" --env Staging
apiweave run login.json --var baseUrl=http://localhost:8080
```

| Option | What it does |
|---|---|
| `--project <name\|id>` | Run one project of a workspace repository, by name or id. Without it, every project runs. |
| `-w, --workflow <name\|id>` | Run one workflow of a repository (of the `--project` when given, else of the whole repository) or of a bundle, by name or by id. |
| `-e, --env <name>` | Run against this environment from the repository or file. Without it, each workflow uses the environment it was saved with. |
| `--env-file <file>` | Environment variables from a JSON object or a dotenv file, layered on the environment. For a Postman collection, a Postman environment export. |
| `--var <key=value>` | Set one environment variable (`{{env.key}}`). Repeatable; wins over `--env-file`. |
| `--secret <NAME=value>` | A secret value (`{{secrets.NAME}}`). Repeatable. |
| `--secrets-file <file>` | Secret values from a JSON object or a dotenv file. |
| `--allow-file <path>` | Let the tests read and send this file, or the files of this folder. Repeatable. See [Files the tests may read](#files-the-tests-may-read). |
| `-r, --reporter <list>` | `cli`, `junit`, `html`, comma separated. Default `cli`. |
| `--reporter-junit-export <path>` | Where to write JUnit XML (default `apiweave-report.xml`). Naming a path turns the JUnit report on. |
| `--reporter-html-export <path>` | Where to write the HTML report (default `apiweave-report.html`). Naming a path turns the HTML report on. |
| `--evidence-dir <dir>` | Write each browser step's screenshot and ARIA snapshot to this folder; the reports link them. See [Browser steps](#browser-steps). |
| `--bundle <file>` | Also write one file with everything the run produced, for other tools to read: results, films, screenshots, answers, what did not run and where it ran. See [Run Bundle](../reference/run-bundle.md). |
| `--bundle-evidence <level>` | Whose answers, screenshots and footage go into it: `all` runs (default), `failed` runs, or `none`, which also records no footage. |
| `--pipeline <key>` | Join the bundles of one CI run under this key. Default: taken from the CI system. |
| `--shard <i>/<n>` | Name this run part `i` of `n` in the HTML report. A label only: it does not choose the tests, `--project` does. |
| `-d, --iteration-data <file>` | Run once per row of a CSV or JSON array file; each row's values are `{{data.<column>}}`. See [Data-driven runs](#data-driven-runs). |
| `-n, --iteration-count <n>` | Run `n` times; with `--iteration-data`, its first `n` rows. |
| `-c, --concurrency <n>` | Load mode: run `n` iterations at once and report latency percentiles. Needs one workflow (`--workflow`). See [Load runs](#load-runs). |
| `--duration <time>` | Load mode: stop starting iterations after this long (`30s`, `500ms`, `2m`). |
| `--ramp-up <time>` | Load mode: grow from 1 to `--concurrency` over this long. |
| `--threshold <expr>` | Load mode: exit `1` when breached, e.g. `p95<500`, `errors<1%`. Repeatable. |
| `--bail` | Stop a project run at its first failed workflow, whatever its row says, a repository run at the first project that did not complete, and a data-driven run at its first failed iteration. |
| `--timeout-request <ms>` | Timeout for every request, replacing each node's own timeout. |
| `--contract <off\|warn\|fail>` | Override every node's contract check against its `responseSchemas` (default: each node's own setting, `fail` for OpenAPI-imported nodes). |
| `--snapshots <file>` | Where `matchesSnapshot` baselines live (default `.apiweave-snapshots.json`). Commit it so CI compares against the accepted responses. Secrets in a baseline are stored as `<SECRET>`, so a snapshot does not notice one secret replacing another. Baselines are keyed by workflow id, and the CLI gives a file the same id on every run (the declared `workflowId`, or one derived from the workflow's name when the file has none), so renaming an id-less workflow orphans its baselines. |
| `--update-snapshots` | Record every snapshot baseline again instead of comparing. Use it when a response change is intended, then commit the updated file. |
| `-k, --insecure` | Do not verify TLS certificates, for HTTP, SSE, WebSocket and gRPC nodes and for browser steps (self-signed test servers). TLS is still used. |
| `--proxy <url>` | Send every request through this proxy. Default: the `HTTPS_PROXY` (or `HTTP_PROXY`) variable. See [Network](#network-proxy-and-certificates). |
| `--ca-cert <file>` | Also trust this CA certificate (PEM). Repeatable. |
| `--use-system-ca` | Also trust the operating system's certificate store. |
| `--client-cert <spec>` | Present a client certificate (mTLS) to a host. Repeatable. See [Network](#network-proxy-and-certificates). |
| `--browser <chrome\|msedge\|chromium\|firefox>` | Drive browser steps with this browser. Default: the first of `chrome`, `msedge` and `chromium` that starts on the machine. Automatic never picks `firefox`; choose it explicitly. See [Browser steps](#browser-steps). |
| `--headed` | Show the browser window while browser steps run. |
| `--version` | Print the version and exit `0`. |
| `-h, --help` | Print the usage text and exit `0`. |

`--env-file`, `--var` and secret values stay in memory for the run. Nothing is written to disk except the reports and evidence files you ask for.

The console report lists each workflow, a line per step with its time, and the failure message and failed assertion rules under a failed step, then a summary table. It uses colour only on a terminal, and never when `NO_COLOR` is set. An [extractor that finds no value](../features/variables-and-extractors.md#when-a-value-is-missing) is a warning under the step and does not change the exit code, unless the step is set to fail on it. The JUnit and HTML files are the same reports the app exports; see [Run reports](../features/visualization-and-debugging.md#5-run-reports-junit-and-html). Report files keep values as received, so a tool that prints them must escape them.

This recording is from `apiweave run` in a terminal, not the desktop app: the terminal output is the command's own, followed by its HTML report.

[![The apiweave run terminal output followed by the HTML report](https://apiweave.app/media/posters/ci-run-terminal.webp)](https://apiweave.app/media/video/ci-run-terminal.mp4)

### Files the tests may read

An HTTP step can send a file by its path: a **File** row of a form, or a **Binary** body. A relative path counts from the folder the command runs in. The tests may send:

- files in the folder of the tests, and in the git checkout that holds it (a folder with a `.git` that git itself would take for a repository);
- files you name with `--allow-file <path>`, or the files of a folder you name.

Everything else is refused before anything is sent, with exit code `2`. The message names the workflow and the file, and ends with the `--allow-file` options to copy into your command. Refused are also a link in the checkout that leads out of it, and the `.git` folder, where CI systems leave the token they cloned with. A home folder does not count as the tests' folder or checkout: for a file run from there, name what it may read.

The rule protects the computer from tests that somebody else wrote. It does not protect what is in the checkout: do not run tests you do not trust in a job that has secrets.

### Why steps failed

When steps failed, the HTML report starts with a list of them, grouped by kind, the most common first: unexpected status, check failed, no answer, timed out, page element not found, page element not ready, page did not load, script failed, called workflow failed, could not start, or other. Each step links to its details below. "Could not start" means that something was missing before the step ran, such as the value of a placeholder, a secret or the browser.

### What did not run

The HTML report counts the workflows of the file or repository that did not run, and lists each with the reason: disabled, in no project, not chosen by `--project` or `--workflow`, after a failed workflow, after a failure with `--bail`, or because the run was stopped. A workflow that ran because another one called it is not listed. The JUnit file stays as it is, because pipelines count its test cases.

### Which commit a report belongs to

In GitHub Actions, GitLab CI, Azure Pipelines, Bitbucket Pipelines and Jenkins, the HTML report starts with the repository, branch, commit, pull request and a link to the CI job. The CLI reads them from the CI system's own variables. On a pull request it names the branch's own commit, not the temporary merge some systems test. What the CI system does not say is left out.

Set these variables to correct a value, or on another CI system:

| Variable | Meaning |
|---|---|
| `APIWEAVE_CODE_REPOSITORY` | Address of the code's repository. A login in it is removed. |
| `APIWEAVE_CODE_COMMIT` | The commit under test. Jenkins needs it on pull requests, because its variables do not say whether it built the branch or a temporary merge. |
| `APIWEAVE_BRANCH` | The branch. |
| `APIWEAVE_PULL_REQUEST` | The pull request's number. |
| `APIWEAVE_TESTS_COMMIT` | The commit of the tests, when they are in their own repository. By default it is read from the `.git` folder of the tests; the CLI does not start git. |
| `APIWEAVE_PIPELINE_KEY` | The same as `--pipeline`. |
| `APIWEAVE_BUILD_DIGEST` | The build under test, as `sha256:` and 64 hexadecimal digits. A tag such as `latest` exits `2`, because it can move to another build. |

## Data-driven runs

`--iteration-data` runs the file once per row of a data file, the way `newman run -d` does:

```bash
apiweave run api.aweproject --env Staging --iteration-data users.csv --reporter cli,junit
```

A CSV file's header row names the columns; a JSON file is an array of objects. Iterations run one after another, each reading its row as `{{data.<column>}}`; a project bundle runs the whole project per row. A workspace repository runs one project per row, so with more than one project to run, pick it with `--project` (without it the CLI exits `2` and names the flag). The exit code is `1` if any iteration failed, and `--bail` stops at the first one that does. The console report adds an **Iterations** row to its summary, and the JUnit report has one `<testsuite>` per workflow per iteration, named `Health check [iteration 2]`.

Data values are not masked. Keep credentials in secrets (`--secret`, `APIWEAVE_SECRET_<NAME>`), not in the data file. See [Data-Driven Runs](../features/data-driven-runs.md).

## Load runs

`--concurrency` turns the run into a load run of one workflow:

```bash
apiweave run api.aweproject --workflow "Search" --env Staging \
  --concurrency 20 --duration 60s --ramp-up 10s \
  --threshold "p95<500" --threshold "errors<1%" --reporter cli,html
```

The console report ends with a latency table, and the HTML report carries the same table. The exit code is `1` when any step failed in any iteration or a threshold is breached. See [Load Runs](../features/load-runs.md).

## Secrets

Repositories and bundles carry secret names only, never values, so CI supplies them. Each `{{secrets.NAME}}`, and each secret a [script](../features/scripting.md) reads with `aw.secrets.get("NAME")`, is read from, in rising priority:

1. `--secrets-file`
2. the environment variable `APIWEAVE_SECRET_NAME`
3. `--secret NAME=value`

```bash
export APIWEAVE_SECRET_API_TOKEN="$TOKEN"
apiweave run api.aweproject --env Staging
```

Before anything is sent, the CLI checks every `{{env.NAME}}` and `{{secrets.NAME}}` the workflows that will run reference — Call workflow targets included — and every secret a script reads with `aw.secrets.get("NAME")`. An environment variable counts as missing when no environment in the run's chain defines it, including the ones it extends, or its value is `null`; an empty string is a value and is sent as written. A secret counts as missing when no scope holds it, or the value in the scope that wins is blank. If any are missing the run is refused with exit code `2`, and nothing is sent:

```text
apiweave: Run not started: it reads environment variables that are not set, or secrets that are not set or are empty. Nothing was sent. environment variables {{env.API_BASE}} are not set (missing, or null) in environment 'CI' (env_ci). Set environment variables in the environment, or pass --var NAME=value or --env-file.
```

```text
apiweave: Run not started: it reads environment variables that are not set, or secrets that are not set or are empty. Nothing was sent. secrets {{secrets.API_TOKEN}} have no value in environment 'CI' or the workspace. Set APIWEAVE_SECRET_API_TOKEN, or pass --secret NAME=value or --secrets-file.
```

A run with no environment says so instead: `environment variables {{env.NAME}} need an environment, and this run has none.` Pass `--env <name>`, or supply the value with `--var` or `--env-file`.

Secret values are masked in everything the CLI writes: console output, error messages and report files. As in the app, values shorter than four characters are not masked.

### OAuth 2.0

A client-credentials node runs as in the app: supply its client secret like any other secret. One token is fetched per `apiweave run` and reused by every request and iteration until it nears expiry. Fetched tokens are masked in the output too.

The CLI cannot sign in through a browser, so an authorization-code node takes a refresh token instead: set the node's token secret to it, and the CLI exchanges it for an access token before the first request.

```bash
export APIWEAVE_SECRET_API_OAUTH="$REFRESH_TOKEN"
```

The refreshed tokens are not saved anywhere. If your provider rotates refresh tokens on every use, the one you supplied stops working after one run: use a client-credentials client for CI where you can.

### AWS Signature V4

Signed requests run as in the app. Supply the secret access key (and the session token for temporary credentials) as secrets, for example from the credentials your CI's AWS role provides:

```bash
export APIWEAVE_SECRET_AWS_SECRET_ACCESS_KEY="$AWS_SECRET_ACCESS_KEY"
export APIWEAVE_SECRET_AWS_SESSION_TOKEN="$AWS_SESSION_TOKEN"
```

### Digest and JWT Bearer

Supply the Digest password or the JWT signing key like any other secret, `APIWEAVE_SECRET_<NAME>`. A PEM private key can be passed with real line breaks or with `\n` in their place:

```bash
export APIWEAVE_SECRET_JWT_SIGNING_KEY="$(cat signing-key.pem)"
```

Signed JWTs are masked in the output like secrets.

## Network: proxy and certificates

The CLI has the flags for what the app's [Settings > Network](../features/network.md) holds:

```bash
export HTTPS_PROXY=http://user:password@proxy.corp:3128
export NO_PROXY=localhost,.internal
export APIWEAVE_SECRET_CLIENT_PFX_PASSPHRASE="$PFX_PASSPHRASE"
apiweave run api.aweproject --env Staging \
  --ca-cert corp-root.pem \
  --client-cert "api.example.com=client.pem,client.key" \
  --client-cert "*.partner.example=partner.pfx,CLIENT_PFX_PASSPHRASE"
```

- **Proxy.** `--proxy <url>`, or else the `HTTPS_PROXY` / `https_proxy` variable, or else `HTTP_PROXY` / `http_proxy`, carries every request, http and https, through an http(s) proxy with `CONNECT`. Credentials go in the URL. `NO_PROXY` lists the hosts sent directly. gRPC calls and schema discovery go through it too; for those, only an `http://` proxy can carry them, and an `https://` one is refused.
- **CAs.** `--ca-cert` adds a PEM CA certificate to the bundled roots; `--use-system-ca` adds the operating system's store, which is where a CI image usually installs a corporate root. `NODE_EXTRA_CA_CERTS` works too, as it does for any Node program.
- **Client certificates.** `--client-cert host=cert.pem,key.pem[,SECRET]` or `--client-cert host=client.pfx[,SECRET]`. The host may be `*.example.com` and may end in `:port`; the first matching flag is used. `SECRET` names the secret holding the key's or PFX's passphrase, supplied like any other secret (`APIWEAVE_SECRET_<NAME>`, `--secret`, `--secrets-file`), so it is masked in the output. Browser steps present the same certificates, with two exceptions: a certificate is given to the browser only for the exact origin it names (a host without a port covers 443, and a wildcard host is skipped there).

A file that cannot be read, a key that does not match its certificate or a wrong passphrase exits `2` before any request is sent.

## Browser steps

A workflow with `browser` nodes runs headless with the same one-browser-per-run rules as the app. A failed browser step fails the run, so the CLI exits `1`; a browser that cannot start fails its step, and the error names the browser.

```bash
apiweave run api.aweproject --env Staging                       # first browser that starts
apiweave run api.aweproject --env Staging --browser msedge --headed
```

### Footage and busy pages

With `--bundle`, the CLI records [footage](../reference/run-bundle.md#footage) of browser steps, so that a run can be watched afterwards. Give a CI machine 4 cores for browser tests of busy pages. `--bundle-evidence none` turns recording off; it also leaves answers and screenshots out of the bundle.

Recording costs time where a page keeps changing. It was measured on GitHub's `ubuntu-latest` runner with Chrome, using all 4 of its CPUs and only 2 of them. **Tests** is the time the workflows take. **Whole command** also counts writing the bundle, which is what a CI job waits for.

| Page | CPUs | Tests | Whole command |
|---|---|---|---|
| Not moving | 4 | 1 to 3% more | 2 to 3% more |
| Not moving | 2 | 4 to 6% more | 5 to 7% more |
| 400 moving elements | 4 | 6 to 9% more | 12 to 15% more |
| 400 moving elements | 2 | 23 to 30% more | 29 to 35% more |

The lower number is without any secret given to the CLI, the higher one with a secret: the CLI then also reads each page for it. GitHub's machines are not all alike, so your numbers can differ a lot from these.

Footage makes a bundle larger: in those measurements about 0.1 MB for each run of the still page and about 4 MB for the moving one, and never more than 50 MB for a run. The pictures wait in the system's temporary folder until the bundle is written, and the bundle is a second copy of them, so leave free space for twice their size. When the disk is full, the CLI gives up the footage rather than the bundle, and says so.

### Which browser

`--browser chrome|msedge|chromium|firefox` picks the browser. Without it the CLI starts the first of Google Chrome, Microsoft Edge and Playwright's Chromium that starts on the machine; Automatic never picks Firefox, and an explicit choice is never replaced. `--headed` opens its window, for watching a run locally. No display is needed when headless.

GitHub Actions' `ubuntu-latest` runner has Google Chrome preinstalled, so the default finds it and a workflow that runs browser steps needs no browser install step. On every pull request and push to `main`, the Quality workflow runs the built CLI on a browser workflow with `--browser chrome`. You can also run Quality manually on a branch before opening a pull request.

A container or a machine without Chrome or Edge needs Playwright's Chromium at the exact version the CLI uses, `playwright-core` 1.66.0:

```bash
npx playwright@1.66.0 install --with-deps chromium
apiweave run api.aweproject --env Staging --browser chromium
```

`--with-deps` installs the Linux system libraries the browser needs, so it wants root or `sudo`. A different version is not found, and the step fails with `no supported browser was found on this machine`. The alternative is the image `mcr.microsoft.com/playwright:v1.66.0-noble`, which holds that Chromium and Node.

Playwright's Firefox is installed and chosen separately with the same version:

```bash
npx playwright@1.66.0 install --with-deps firefox
apiweave run api.aweproject --env Staging --browser firefox
```

It is Playwright's build of Firefox, not an ordinary Firefox installation. A machine without it fails with a message naming `npx playwright@1.66.0 install firefox`.

### Language and time zone

A workflow's stored language and time zone (`browser.locale` and `browser.timezoneId`, set by a recording or in **More actions → Browser for this workflow…**) apply in `apiweave run` too, on any machine and in every browser. There is no CLI flag or environment variable for them: they describe how the checks were recorded. A stored value this machine does not know is refused before the first step with exit `1`; a language this machine knows but the chosen browser cannot format in is refused when the browser starts, before its first page, after any earlier HTTP steps, also with exit `1`. Language support differs by browser: some languages work in one browser and not in another. A malformed value in a file exits `2` on import. A workflow that calls other workflows uses the root's value when set, else the one value the called workflows agree on — a called workflow's settings count only when it, or a workflow it calls at any depth, has a browser step — and refuses a conflict before the first step. See [Language and Time Zone](../features/browser-steps.md#language-and-time-zone).

### Credentials

Keep the test account out of the workflow file. The email comes from an environment variable and the password from a secret:

```bash
apiweave run api.aweproject --env Dev --var TEST_EMAIL="$TEST_EMAIL"
```

```bash
export APIWEAVE_SECRET_TEST_PASSWORD="$TEST_PASSWORD"
```

The workflow reads the password as `{{secrets.TEST_PASSWORD}}`. A missing secret, or an environment variable the workflow reads and the environment does not set, exits `2` before anything runs, as for any other node (see [Secrets](#secrets)).

### Evidence

`--evidence-dir <dir>` writes what each browser step left behind, so the files outlive the run and a pipeline can publish them:

```bash
apiweave run api.aweproject --env Dev \
  --reporter cli,junit,html \
  --reporter-junit-export reports/apiweave.xml \
  --reporter-html-export reports/apiweave.html \
  --evidence-dir reports/evidence
```

For each browser step, passed or failed, the CLI writes `<dir>/<runId>/<nodeId>.jpg`, the screenshot, and `<dir>/<runId>/<nodeId>.aria.yml`, the page's ARIA (accessibility) snapshot. A character in an id that is not a letter, a digit, `.`, `_` or `-` becomes `_`. Every run has a new id and nothing in the folder is deleted. Without the flag nothing is written. If a screenshot could not be taken or kept, one line on stderr says how many are missing; the exit code does not change.

A step that fails inside a workflow reached through Call workflow is written under that call's own run id — one per iteration of a `forEach` call — and linked from the Call workflow node's test case instead, labelled with the called workflow and step: `Screenshot (Login › Check heading)`.

The screenshot has every element that shows a value the run masks painted over — a secret, a typed password — and the ARIA snapshot is masked like the rest of the run. Text the page displays that is not a known secret stays visible in the screenshot.

The reports link the files and never hold the page's content:

- **Console.** `Screenshot: <path>` and `ARIA snapshot: <path>` under the failed step.
- **JUnit.** `[[ATTACHMENT|<path>]]` lines in the failed test case's `<system-out>`, the convention GitLab and Jenkins (JUnit Attachments plugin) read to show the screenshot beside the test.
- **HTML.** The screenshot itself, and links to both files.

Console and JUnit paths are relative to the working directory. HTML paths are relative to the HTML file, so upload the evidence folder with the report and keep their relative layout.

Every report, the app's own report export included, also shows `Expected: "…"`, `Found: "…"` and `Page: <url>` under a failed browser step: what a check waited for, what the page showed last, and the page's address without its query string. Values are masked like assertion rule values.

### Network

The proxy and the client certificates reach browser steps too: `--proxy`, or else `HTTPS_PROXY` / `HTTP_PROXY`, is the browser's proxy, and `NO_PROXY` lists the hosts that bypass it; `--client-cert` presents a certificate to the exact host it names (port 443 when it names none; a wildcard entry is skipped); `--insecure` (`-k`) also makes the browser accept an untrusted TLS certificate, which is what a dev server with a self-signed certificate needs. In the desktop app, the proxy and client certificates in **Settings > Network** apply to browser steps, recording, re-pick and re-record.

`--ca-cert` and `--use-system-ca` are not passed to the browser, and neither are the app's trusted CAs: the page uses the browser's own trust store. A client certificate does not change that, because Playwright verifies the server in Node against Node's roots even while presenting one. For a dev server with a private CA in CI, use `--insecure`, or install the CA into the browser's or the operating system's store yourself.

### A GitHub Actions job

This job runs a browser workflow on the Chrome the runner already has:

```yaml
name: API tests
on: [push, pull_request]

jobs:
  browser-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
      - name: Install the APIWeave CLI
        run: |
          curl -fsSL -o apiweave-cli.tgz \
            https://github.com/Kaysharp42/apiweave/releases/latest/download/apiweave-cli.tgz
          npm install -g ./apiweave-cli.tgz
      - name: Run API tests
        env:
          APIWEAVE_SECRET_TEST_PASSWORD: ${{ secrets.TEST_PASSWORD }}
        run: >
          exec apiweave run .
          --env Dev
          --var TEST_EMAIL=${{ vars.TEST_EMAIL }}
          --reporter cli,junit,html
          --reporter-junit-export reports/apiweave.xml
          --reporter-html-export reports/apiweave.html
          --evidence-dir reports/evidence
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: apiweave-reports
          path: reports/
```

The run step fails the job on exit code `1` or `2`. `if: always()` keeps the reports and the evidence when it does, and the JUnit file carries the attachment lines.

### A GitLab CI job

The `mcr.microsoft.com/playwright:v1.66.0-noble` image already holds the Chromium the CLI drives, so no install step is needed:

```yaml
api-tests:
  image: mcr.microsoft.com/playwright:v1.66.0-noble
  variables:
    APIWEAVE_SECRET_TEST_PASSWORD: $TEST_PASSWORD
  script:
    - >
      curl -fsSL -o apiweave-cli.tgz
      https://github.com/Kaysharp42/apiweave/releases/latest/download/apiweave-cli.tgz
    - npm install -g ./apiweave-cli.tgz
    - >
      apiweave run . --env Dev --browser chromium
      --var TEST_EMAIL="$TEST_EMAIL"
      --reporter cli,junit,html
      --reporter-junit-export reports/apiweave.xml
      --reporter-html-export reports/apiweave.html
      --evidence-dir reports/evidence
  artifacts:
    when: always
    paths:
      - reports/
    reports:
      junit: reports/apiweave.xml
```

GitLab reads the `<system-out>` attachments and shows the screenshot with the test in its report. See [Browser Steps](../features/browser-steps.md).

## Run a workspace repository

A workspace repository is a folder holding `.apiweave/format.json`, with one JSON file per project, workflow and environment (the layout is in [Keep Tests in a Git Repository](git-workflows.md)). Give `apiweave run` its path:

```bash
apiweave run ./tests --env Staging                        # every project
apiweave run ./tests --project "Shop API" --env Staging   # one project, by name or id
apiweave run ./tests --workflow "Login" --env Staging     # one workflow, in any project or none
```

- **Every project by default**, one after another, in the repository's own order (projects by id), as one report: the console summary has a **Projects** row, and the JUnit suites are always named `<project>: <workflow>`, because two projects can both hold a "Login" and a suite keeps its name whether or not the other projects ran. A project with no enabled workflow is skipped, with a line on stderr saying so. A workflow in no project is not part of a default run; `--workflow` reaches it.
- **`--project <name|id>`** runs one project. An unknown or ambiguous name exits `2` and lists the projects in the repository. A project with no enabled workflow exits `2` too, saying `project 'X' has no enabled workflows to run`. A single project reports as that project, and its suites are named after its workflows alone.
- **`--workflow <name|id>`** runs one workflow, of the `--project` when given and of the whole repository otherwise. An unknown or ambiguous name exits `2` and lists the candidates.
- **`--env`** names one of the repository's environments; `--env-file`, `--var` and secrets work as for any other file.
- **`--bail`** stops at the first project that did not complete, on top of stopping a project at its first failed workflow.
- **Exit codes** are the same: `0` passed, `1` a test failed in any project, `2` usage or configuration. An unreadable or invalid file exits `2` with its path in the message, and a folder without `.apiweave/format.json` exits `2` saying that file is missing.

A literal credential the repository withheld (`<SECRET>`) cannot authenticate a request; the CLI prints a warning on stderr for each workflow that holds one, whether or not it runs, and the fix is a `{{secrets.NAME}}` reference.

## Send the results to a server

`apiweave upload` sends [run bundles](../reference/run-bundle.md) to a self-hosted server that receives them. The server's administrator creates the token; store it in your CI system's secrets. The CLI reads it from `APIWEAVE_TOKEN` only. There is no `--token` option, because command lines show up in logs and process lists.

```bash
apiweave run ./tests --env Staging --bundle out/results.awb
apiweave upload out/results.awb --server https://results.example.com
```

```text
apiweave: out/results.awb: uploaded. Result: https://results.example.com/runs/1
```

`apiweave run` exits `1` when a test fails. A failed run is one you want to see, so the upload step has to run after a failure too. On GitHub Actions, with the token in a repository secret named `APIWEAVE_TOKEN`:

```yaml
name: API tests
on: push

jobs:
  api-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
      - name: Install the APIWeave CLI
        run: |
          curl -fsSL -o apiweave-cli.tgz \
            https://github.com/Kaysharp42/apiweave/releases/latest/download/apiweave-cli.tgz
          npm install -g ./apiweave-cli.tgz
      - name: Run API tests
        env:
          APIWEAVE_SECRET_API_TOKEN: ${{ secrets.API_TOKEN }}
        run: exec apiweave run . --env Staging --bundle out/results.awb
      - name: Upload the results
        if: always()
        env:
          APIWEAVE_TOKEN: ${{ secrets.APIWEAVE_TOKEN }}
        run: apiweave upload out/results.awb --server https://results.example.com
```

When `run` exits `2`, nothing ran and there is no bundle, so the upload step fails too, with `cannot read it`. A pull request from a fork gets no secrets, so its upload would fail with `no token`; this example runs on `push` only.

| Option | What it does |
|---|---|
| `--server <url>` | The server's address. Default: `APIWEAVE_SERVER_URL`. It must be `https`, except for `localhost`. |
| `--ca-cert <file>` | Also trust this CA certificate (PEM). Repeatable. `NODE_EXTRA_CA_CERTS` works too. |
| `--untrusted` | Ask the server to treat the results as untrusted. |

Give several bundles to send them one after another. All are tried. The CLI does not expand wildcards: `out/*.awb` works in bash, but in PowerShell or `cmd` name each file.

| Exit code | Meaning |
|---|---|
| `0` | Sent. Also when the server is read-only and takes no uploads, so that this does not fail the job. The line says so. |
| `2` | Refused by the server, or a set-up error: no token, a wrong address, a file that is not a bundle. |
| `4` | Not sent: the server did not answer or kept failing, its certificate is not trusted, or the job was stopped. |

With several bundles, `2` wins over `4`, and `4` over `0`.

- A file goes up in parts, so a large one is not loaded into memory. Sending it again is safe, and goes on where a broken upload stopped.
- Network errors, `408`, `429` and `5xx` answers are tried again for up to 5 minutes, and not sooner than `Retry-After` says. The whole command stops after 30 minutes. Other refusals are not tried again.
- Once the CLI has given up on the server, each later bundle gets one try, so that a server that is down does not hold the job for 30 minutes.
- After sending, the CLI waits up to 60 seconds for the server to read the bundle. If the server is still reading then, the exit code is `0` and the line says that the result is not known yet.
- When the server imported the bundle but did not store every workflow of the plan, because the token does not cover their project, a second line for the bundle says how many, for example `apiweave: out/results.awb: 3 planned workflows were not stored: this token does not cover their project.` The exit code stays `0`.
- `HTTPS_PROXY` and `NO_PROXY` apply. Redirects are not followed, so the token is sent only to the address you gave. `--insecure` is refused.
- The bundle file is never deleted or changed. The CLI cannot keep it for you: on a hosted CI machine it is gone when the job ends.

## GitHub Actions

Check out the repository the workspace is connected to (or a `.aweproject` bundle), store each secret as a repository secret, and add a job. The app pushes every commit to the connected remote, so the pipeline checks out the same repository you connected in [Connect a remote](git-workflows.md#connect-a-remote) — see [Get a repository into CI](git-workflows.md#get-a-repository-into-ci) for how that repository is kept up to date:

```yaml
name: API tests
on: [push, pull_request]

jobs:
  api-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
      - name: Install the APIWeave CLI
        run: |
          curl -fsSL -o apiweave-cli.tgz \
            https://github.com/Kaysharp42/apiweave/releases/latest/download/apiweave-cli.tgz
          npm install -g ./apiweave-cli.tgz
      - name: Run API tests
        env:
          APIWEAVE_SECRET_API_TOKEN: ${{ secrets.API_TOKEN }}
        run: >
          exec apiweave run .
          --env Staging
          --reporter cli,junit,html
          --reporter-junit-export reports/apiweave.xml
          --reporter-html-export reports/apiweave.html
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: apiweave-reports
          path: reports/
```

The run step fails the job on exit code `1` or `2`. `if: always()` keeps the reports when it does. Any JUnit-aware test reporter action can read `reports/apiweave.xml`.

## Test a code pull request with the matching tests branch

When the tests live in their own repository, a pull request in the **code** repository can run the tests from the branch of the same name, or from `main` when there is none. These jobs go in the code repository.

The branch name is written by whoever opens the pull request, so treat it as untrusted input. Pass it to the script as an environment variable and quote it; never put `${{ }}` inside a script. Give the job a token that can only read the tests repository. The name also chooses which existing tests branch runs with your test secrets, so limit who can push to that repository.

### GitHub Actions

Make a fine-grained personal access token for the tests repository only, with **Contents: Read-only**, and store it as the `TESTS_TOKEN` secret.

```yaml
name: API tests
on: pull_request

jobs:
  api-tests:
    # A fork gets no secrets, so this job could not run for it.
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v4
        with:
          # Its token would otherwise be sent for the tests repository too.
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
      # Start the service under test here.
      - name: Fetch the matching tests
        env:
          BRANCH: ${{ github.head_ref }}
          TESTS_URL: https://github.com/acme/shop-api-tests.git
          TESTS_TOKEN: ${{ secrets.TESTS_TOKEN }}
        run: |
          set -eu
          git config --global credential.https://github.com.helper '!f() { echo username=x-access-token; echo "password=$TESTS_TOKEN"; }; f'
          found=$(git ls-remote --heads "$TESTS_URL" "refs/heads/$BRANCH")
          if [ -z "$found" ]; then BRANCH=main; fi
          echo "Tests from branch: $BRANCH"
          git clone --depth 1 --branch "$BRANCH" "$TESTS_URL" "$RUNNER_TEMP/tests"
      - name: Run API tests
        env:
          APIWEAVE_SECRET_API_TOKEN: ${{ secrets.API_TOKEN }}
        run: |
          curl -fsSL -o apiweave-cli.tgz \
            https://github.com/Kaysharp42/apiweave/releases/latest/download/apiweave-cli.tgz
          npm install -g ./apiweave-cli.tgz
          exec apiweave run "$RUNNER_TEMP/tests" --env Staging
```

The credential helper answers for `github.com` only; for GitHub Enterprise Server, put your server's address in `credential.https://….helper`. A failure to reach the tests repository fails the job; it does not fall back to `main`. A pull request from a fork is skipped, and GitHub shows the job as skipped. Do not switch to `pull_request_target` to run it: that hands your secrets to the fork's code.

### GitLab CI

Make a project access token for the tests project with only the `read_repository` scope, and store it as the `TESTS_TOKEN` CI/CD variable, **masked**. Do not mark it **protected**, or merge request branches will not receive it. Every script in the job can read it.

```yaml
api-tests:
  image: node:24
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event" && $CI_MERGE_REQUEST_SOURCE_PROJECT_ID == $CI_MERGE_REQUEST_PROJECT_ID
  variables:
    TESTS_URL: https://gitlab.com/acme/shop-api-tests.git
  script:
    - |
      set -eu
      git config --global credential.https://gitlab.com.helper '!f() { echo username=oauth2; echo "password=$TESTS_TOKEN"; }; f'
      BRANCH="$CI_MERGE_REQUEST_SOURCE_BRANCH_NAME"
      found=$(git ls-remote --heads "$TESTS_URL" "refs/heads/$BRANCH")
      if [ -z "$found" ]; then BRANCH=main; fi
      echo "Tests from branch: $BRANCH"
      git clone --depth 1 --branch "$BRANCH" "$TESTS_URL" /tmp/tests
    - curl -fsSL -o apiweave-cli.tgz https://github.com/Kaysharp42/apiweave/releases/latest/download/apiweave-cli.tgz
    - npm install -g ./apiweave-cli.tgz
    - apiweave run /tmp/tests --env Staging
```

The rule leaves out merge requests from forks: their pipelines run in the fork, without your variables. A member can still run one in your project by hand from the merge request; that runs the fork's code with your variables, so read it first. The credential helper answers for `gitlab.com` only; a self-hosted GitLab needs its own address in `credential.https://….helper`, as well as in `TESTS_URL`.

## Troubleshooting

- **If `apiweave run` exits `2` saying the run was not started and names an `{{env.…}}` or `{{secrets.…}}`**, the run reads a value that is not set: pass `--env <name>` for an environment that defines it, or supply it with `--var`/`--env-file` or `--secret`/`--secrets-file`. Nothing was sent.
- **If you get `environment 'X' is not in the file` (or `in the repository`)**, the message lists the environments it has. A workflow export only carries the environment it was saved with, and only when it was exported with its environment.
- **If the CLI exits `2` with `workflow 'X' is saved with environment '…', which is not in the repository`**, the workflow was saved with an environment a repository does not hold (a user-scoped one is never written). Pass `--env <name>` to run it against one of the repository's.
- **If the CLI exits `2` naming a file as `must be a plain file` or `must be a plain folder`**, a link or something that is not a regular file stands where the format expects a file or folder; the CLI never follows a link out of the repository. A file it does not know under `projects/`, `workflows/` or `environments/` (a subfolder, `x.json.orig`, `X.JSON`) is refused by name the same way, so a test that cannot run never passes silently.
- **If the CLI exits `2` with `.apiweave/format.json is missing`**, the folder is not a workspace repository: point `apiweave run` at the folder that holds `.apiweave/`.
- **If the CLI exits `2` saying the repository was `written by a newer APIWeave`**, the pipeline pins or caches an older CLI than the one that committed the tests. Install the latest release, or the version your team uses.
- **If a variable shows `<SECRET>` in the request**, the export replaced a secret-looking environment value with a placeholder. Supply the real value with `--var`, or move it to a secret.
- **If the CLI exits `2` with `Unknown option`**, check the spelling against `apiweave --help`.
- **If a browser step fails with `no supported browser was found on this machine`**, the machine has no Chrome, Edge or Playwright Chromium the CLI can start. GitHub Actions' `ubuntu-latest` image has Chrome already; a container needs the version the CLI uses, `npx playwright@1.66.0 install --with-deps chromium`, because a different version is not found.
- **If a browser step fails with `Playwright Firefox was not found on this machine`**, install Playwright's Firefox at the CLI's version with `npx playwright@1.66.0 install --with-deps firefox`, or pass another `--browser`.
- **If a browser step fails on a dev server's certificate**, the browser does not trust the server's CA. Pass `--insecure`.
- **If pages fail to load behind a corporate proxy**, pass `--proxy`, or set `HTTPS_PROXY`, and list the hosts that bypass it in `NO_PROXY`. A wrong proxy login shows `Browser step: the proxy refused its login. Check Settings → Network, or --proxy.`; proxy authentication is Basic only, matching HTTP nodes. `--ca-cert` and `--use-system-ca` do not reach the browser: use `--insecure` for a private CA, or install the CA in the browser's or the operating system's store. `--client-cert` does reach the browser, for the exact host it names, but it does not make the browser trust a private CA.
- **If a Call workflow node fails with `Call workflow node has no target workflow configured`**, its target was not in the file. A workflow export carries none of its Call workflow targets: export the project that holds both workflows instead, and run the caller with `--workflow`.

## Related

- [Projects](../features/projects.md): project runs and `.aweproject` export.
- [Keep Tests in a Git Repository](git-workflows.md): the workspace repository layout and what this release does with it.
- [Data-Driven Runs](../features/data-driven-runs.md): CSV and JSON data files and `{{data.<column>}}`.
- [Environments and Secrets](../features/environments-and-secrets.md): environments, secrets and how references resolve.
- [Visualization and Debugging](../features/visualization-and-debugging.md#5-run-reports-junit-and-html): what the JUnit and HTML reports contain.
