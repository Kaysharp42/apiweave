# Run Bundle

*The one file `apiweave run --bundle <file>` writes: every run with its steps, films, screenshots, footage of browser steps and answers, which workflows did not run and why, how it ended, and which commit and CI job it belongs to. It is for programs that read results, not for people.*

```bash
apiweave run ./tests --bundle results/apiweave-results.awb
```

## Container

A gzip-compressed POSIX tar file, so any `tar` opens it:

```bash
tar -xzOf apiweave-results.awb manifest.json
```

| File | Holds |
|---|---|
| `manifest.json` | What the file is, where the run came from, how it ended, and every other file with its size and SHA-256. Always the first entry |
| `report.json` | The projects, every workflow of the source, and which runs there are |
| `runs/<runId>.json` | One run and its steps. Runs of called workflows and of each data row have their own file |
| `load/<loadRunId>.json` | The figures of a load run. Its single runs are not kept |
| `films/<id>.json` | What the app's Watch dialog plays: one for each run in `runIds`, and one for each project run |
| `evidence/<runId>.json` | What each step asked, and what came back. For a load run, by its `loadRunId`, that of its first failures |
| `blobs/<sha256>` | A screenshot, the footage of a browser step, or a text of more than 16 KB. Kept once, however often it is used |
| `workflows/<workflowId>.json` | A workflow as it ran, once, however often it ran |

Only the manifest has a fixed place. A workflow id names a file here, so `--bundle` refuses one with more than 64 characters, or with others than letters, digits, `-` and `_`, before anything runs.

The name of the bundle is up to you. It appears only once it is complete.

## `manifest.json`

| Field | Meaning |
|---|---|
| `format`, `version` | `apiweave-run-bundle` and `1` |
| `requires` | Names of fields a reader must understand. Refuse the bundle if one is unknown. Empty in version 1 |
| `kind` | `results` |
| `bundleId` | New for each bundle |
| `createdAt` | UTC, by the clock of the machine that ran the tests |
| `generator` | The CLI, its version, Node.js, the operating system, and each browser that started |
| `pipeline` | `key` joins the bundles of one CI run. `attempt` counts re-runs of that CI run from 1. `shard` is `--shard`, a label |
| `context` | Below |
| `options` | The options that change what the results mean: what was chosen, the environment, `--contract`, `--update-snapshots`, `--insecure`, `--bail`, `--browser`, and the names given with `--var` and `--env-file`, never their values |
| `outcome` | `passed`, `failed` or `cancelled`, and the exit code |
| `evidence` | Of which runs evidence was asked for with `--bundle-evidence`: `all`, `failed` or `none` |
| `masking` | How many secrets the run was given, and how many of them are too short (under 4 characters) to be masked |
| `counts` | By workflow. One that ran several times passed only when every run did. `notRun` counts the workflows that were meant to run and did not. `runs` and `steps` count what is in `runs/` |
| `files` | `path`, `size`, `sha256` and `mediaType` of every other file |

### `context`

| Field | Meaning |
|---|---|
| `code` | `repository`, `commit` and `branch` of the software under test, `mergeCommit` when CI built a temporary merge for a pull request, and `buildDigest` |
| `tests` | The same for the tests, when they have their own repository; otherwise equal to `code` |
| `pullRequest` | `number`, `targetBranch`, `headCommit` and `fork`, or null |
| `trigger` | `push`, `pull-request`, `schedule`, `manual`, `runner` or `other` |
| `ci` | `system`, `runId`, `jobId`, `jobName`, `url` and `runner`, or null outside CI. On Azure Pipelines `jobName` is `<stage> / <job>`, or the job alone in the implicit stage |

What nobody stated is null. The CLI reads it from the CI system's variables, and [your own variables](../guides/ci.md#which-commit-a-report-belongs-to) win over them.

### `pipeline.key`

By default `<ci>:<host>/<repository>:<number of the CI run>`, for example `github-actions:github.com/shopflow/shop:9182736450`, so that every job of one CI run arrives at the same key.

- **Jenkins:** the address of the server and `BUILD_TAG`.
- **GitLab:** `APIWEAVE_TESTS_COMMIT` is added when it is set, because GitLab keeps the pipeline's number when jobs run again.
- **Your own:** `--pipeline <key>`, or `APIWEAVE_PIPELINE_KEY`. At most 200 characters.
- **Outside CI:** a new key for each bundle.

## `report.json`

| Field | Meaning |
|---|---|
| `kind` | `run`, `project`, `iterations`, `projects` or `load` |
| `title` | The name of the workspace, project or workflow |
| `source` | `repository`, `project-bundle`, `workflow-export` or `postman`. Only a repository keeps the same ids from one bundle to the next |
| `workspace` | `id`, `name` and `formatVersion` of a workspace repository, else null |
| `projects` | `projectId` and `name` |
| `plan` | Every workflow of the source, below |
| `projectRuns` | One for each project and data row, with its workflows in run order |
| `runIds`, `loadRunIds` | The runs started directly, in order |
| `hosts` | `host` and `steps`: the systems the steps called or whose pages they showed. Empty for a load run |

An entry of `plan`:

| Field | Meaning |
|---|---|
| `workflowId`, `name`, `projectId` | `projectId` is null for a workflow in no project |
| `enabled` | From the project's order |
| `selected` | Whether this run was meant to run it |
| `state` | `ran`, `not-run` (selected, but it never ran) or `not-selected`. A workflow that only ran because another one called it is `ran` and not selected |
| `reason` | `disabled`, `no-project`, `filtered`, `earlier-failure`, `bail` or `cancelled`. Null when it ran |

## `runs/<runId>.json`

| Field | Meaning |
|---|---|
| `runId`, `workflowId`, `workflowName`, `projectId` | `projectId` is null for a workflow in no project |
| `environmentName` | Null when the workflow has no environment, also when `--var` gave it values |
| `status` | `completed`, `failed`, `cancelled` or `interrupted` |
| `startedAt`, `completedAt`, `durationMs` | Null when it never got that far |
| `error`, `failureMessage`, `failedNodes` | Why it did not complete |
| `failureKind` | That of the first failed step |
| `projectRunId`, `iteration` | Its project run and its data row, `index` of `count` from 1. Both null for a called run. The row itself is not in the bundle; a step's [evidence](#evidencerunidjson) has the values its request carried |
| `calledBy` | For a called run the `runId` and `nodeId` that called it, and `item`, the index in a for-each from 0. When the call was stopped, `nodeId` is null and `runId` is the run the chain of calls began with |
| `secretNames` | The secrets it used, by name |
| `steps` | In the order they ran, without Start and End |

A step. What does not apply to it is absent:

| Field | Meaning |
|---|---|
| `nodeId`, `name`, `type` | |
| `status` | `passed`, `failed` or `skipped`. A step that never finished is `skipped`, and `error` says so |
| `startedAt`, `durationMs`, `error` | |
| `failureKind` | `status`, `check`, `no_answer`, `timeout`, `element_not_found`, `element_not_ready`, `page`, `script`, `called_workflow`, `could_not_start` or `other`. Null unless it failed |
| `method`, `host`, `path` | Of the request; `host` and `path` also of the page a browser step ended on. Without the query |
| `queryNames`, `queryNamesHidden` | The names of the query parameters of an HTTP request, never their values. A part without `=`, and a name that looks like a secret or an email address, is only counted. At most 100 |
| `statusCode`, `attempts` | `attempts` for a step that may retry |
| `checks` | How many `passed`, `failed` and were `skipped` |
| `contract` | The check against `responseSchemas`: its `mode`, whether an answer was `checked`, and how many `violations` were recorded |
| `warnings` | How many a step that passed has |
| `openapi` | The operation it was imported from |
| `calls` | The runs it started |
| `screenshot` | Of a browser step: `kept`, or why the bundle has none. `not_asked` (by `--bundle-evidence`), `limit` (over 1 MB) or `not_possible` |
| `footage` | The same for its [moving pictures](#footage): `kept`, `not_asked`, `secret_on_page`, `nothing_moved` (fewer than two pictures), `limit` (this step's would take the run over 50 MB) or `not_possible` |

## `films/<id>.json`

A run or a project run told as a list of steps, the ones that did not run included: a caption, the checks with the compared values where they are short and harmless, and why a step failed or did not run. It has no headers, bodies or query strings. `screenshotId` and `footageId` are names of files in `blobs/`, or null. A for-each call is one step. Load runs have no film.

These fields are for programs and are optional: a film without them is as valid.

| Field | On | Meaning |
|---|---|---|
| `ruleIndex` | A check made by a rule | Which rule of its step, counted from 0. The check of an expected status and that of a browser step have none |
| `sourceStepId` | The same | The `id` of the step in this film whose response the rule read. It is the step itself for a rule about its own answer. Absent when that is not one certain step: the rule read a variable, several requests lead to it, or the request did not run |
| `noteCode` | A step, or a part, that did not run | `earlier-failure`, `not-in-rerun`, `cancelled`, `interrupted` or `not-on-path`. `note` says the same to people |

## `evidence/<runId>.json`

An object by `nodeId`. Which runs have such a file:

| `--bundle-evidence` | |
|---|---|
| `all` (default) | Every run |
| `failed` | Runs that did not pass, and the runs they called |
| `none` | None, and the bundle has no pictures |

| Field | Meaning |
|---|---|
| `request` | `method` and `url`, the step's address. An HTTP step that sent, or tried to send, something also has `headers`, `body` and `bodySizeBytes`. `body` is the text as sent, or for a multipart form a list of fields: `name` and `value`, or `name`, `fileName`, `type` and `sizeBytes`, never a file's contents. A body of bytes has `binary` and its size only, and `truncated` marks one cut at 1 MiB. After a redirect, `redirectedTo` (`method`, `url`) says where it led, and `headers` and `body` are those of that last request. `notSent` means that no connection was made. Credentials, by place and by name, read `<SECRET>`: see [what a run keeps of a request](../features/nodes/http.md#what-a-run-keeps-of-a-request) |
| `requestBody` | Like `responseBody`, instead of `request.body` when that is over 16 KB. A form's fields are `application/json` |
| `response` | `statusCode`, `headers`, `body`. A body of more than 1 MiB is cut and marked `truncated`; one that is no text is in base64, with `bodyEncoding` |
| `responseBody` | `blob`, `size`, `mediaType` and `truncated`, instead of `response.body` when that is over 16 KB. The text is what the server sent: never show it as a web page |
| `attempts`, `assertions`, `scripts`, `extractorOutcomes`, `expectedStatus` | What was tried, compared, printed and saved |
| `sentCookies`, `secretRefs`, `unresolvedPlaceholders` | Names only |
| `browser` | The `action`, the page's `url` and `title`, what was `expected` and found, Playwright's `detail`, the page structure in `ariaSnapshot`, and in `screenshotArtifactId` and `footageArtifactId` the names of files in `blobs/` |
| `ariaSnapshot` | Like `responseBody`, instead of `browser.ariaSnapshot` when that is over 16 KB |

## Footage

The moving pictures of one browser step, which the Watch dialog plays. Its `mediaType` in the manifest is `application/x-apiweave-footage`. The file is:

1. four bytes: the length of the header, big-endian;
2. the header, JSON;
3. the JPEG pictures, one after another.

| Header field | Meaning |
|---|---|
| `durationMs` | How long the step took |
| `frames` | `atMs` and `size` of each picture, in order. A picture stands until the next |
| `start` | `x` and `y` of the pointer before the step, or null |
| `points` | Where the step clicked or typed: `atMs`, `x`, `y`, and the `box` of the element when known |

Places and sizes are shares of the page's width and height. A step has at most 60 pictures, about 12 a second, and the last one can be the step's screenshot. A run has at most 50 MB of footage, those of the workflows it calls included; a data row is a run of its own.

Footage is recorded with `--bundle`, unless `--bundle-evidence` is `none`. With `failed`, every run is recorded, because nobody knows yet which will fail, and only the footage of the runs that level keeps goes in. Load runs are not recorded. Neither are the steps of a workflow that is called for each item: they say `not_possible`.

A step also says `not_possible` when the browser cannot be recorded, when its page could not be checked for secrets, such as the browser's own error page or a page that is gone, or when the disk was full. On a full disk the CLI gives up the footage of every step, keeps the rest of the bundle and says so on stderr.

## `load/<loadRunId>.json`

`loadRunId`, `workflowId`, `status`, `startedAt`, `completedAt`, `durationMs`, `iterationCount`, the `settings`, `nodeStats` with the times and errors of each node, `breachedThresholds`, and `firstFailures`: for each node that failed, its first failure as a step like above.

## `workflows/<workflowId>.json`

The fields of a workflow in a workspace repository. Credentials are withheld as in the repository, and known secrets are masked. What `--var` changed is not in it, so for tests from a repository the same workflow has the same SHA-256 in every bundle.

## Secrets

Text is masked like in the reports: names of workspaces, projects, workflows, steps, environments, CI jobs and machines, error messages, hosts, paths, answers, pages, and everything a workflow file says. Ids, hashes, times and fixed words are not, and neither are the repository, branch and pipeline key: they are compared with those of other bundles. A login in an address is removed.

Cookies a response sets keep their name and attributes, and every value reads `<SECRET>`, also when the run did not know it was secret: `session=<SECRET>; Path=/; HttpOnly`. This covers `set-cookie` in headers and trailers. An empty value, as when a cookie is deleted, stays empty. A line that does not read as one cookie, such as two gRPC metadata values joined with a comma, reads `<SECRET>` as a whole. A cookie repeated in another header or in a body is not recognised. Run history, reports and checks are not changed.

What masking cannot do:

- A secret of fewer than 4 characters stays. `masking.unmaskedShortSecrets` counts them.
- Something the run did not know was secret stays: a password typed into a workflow and not given to the CLI, or a token the tested system made up.
- Pictures cannot be masked afterwards, so they are protected while they are taken. In a run with `--bundle`, every secret the CLI was given counts, also one that no workflow reads, such as one typed into a workflow as plain text. A screenshot paints it over. A step keeps no footage when it typed a secret or a password, or when its page showed one before or after it.
- Footage can still show a secret that appears and disappears within one step. Both kinds of picture can show one that is not text on the page as written: drawn into an image or a canvas, encoded, or inside a closed shadow root. If that can happen on your pages, use `--bundle-evidence none`.
- Personal data in answers, on pages and in footage is not masked. Test with invented data, or use `--bundle-evidence none`.

## Changes to the format

A new optional field, a new file or a new value in a list keeps the version, so a reader ignores what it does not know. A removed or renamed field, or one with another meaning, gets a new version number.

## Related

- [Run Tests in CI](../guides/ci.md)
- [Compatibility and Deprecation Policy](compatibility.md)
