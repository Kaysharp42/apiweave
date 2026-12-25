# Run Bundle

*The one file `apiweave run --bundle <file>` writes: every run with its steps, which workflows did not run and why, how it ended, and which commit and CI job it belongs to. It is for programs that read results, not for people.*

```bash
apiweave run ./tests --bundle results/apiweave-results.awb
```

It does not hold pictures, headers or bodies. For those use the [reports and the evidence folder](../guides/ci.md#evidence).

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
| `evidence` | `none` |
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
| `ci` | `system`, `runId`, `jobId`, `jobName`, `url` and `runner`, or null outside CI |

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
| `projectRunId`, `iteration` | Its project run and its data row, `index` of `count` from 1. Both null for a called run. The values of the row are not in the bundle |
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

## `load/<loadRunId>.json`

`loadRunId`, `workflowId`, `status`, `startedAt`, `completedAt`, `durationMs`, `iterationCount`, the `settings`, `nodeStats` with the times and errors of each node, `breachedThresholds`, and `firstFailures`: for each node that failed, its first failure as a step like above.

## `workflows/<workflowId>.json`

The fields of a workflow in a workspace repository. Credentials are withheld as in the repository, and known secrets are masked. What `--var` changed is not in it, so for tests from a repository the same workflow has the same SHA-256 in every bundle.

## Secrets

Text is masked like in the reports: names of workspaces, projects, workflows, steps, environments, CI jobs and machines, error messages, hosts, paths, and everything a workflow file says. Ids, hashes, times and fixed words are not, and neither are the repository, branch and pipeline key: they are compared with those of other bundles. A login in an address is removed.

## Changes to the format

A new optional field, a new file or a new value in a list keeps the version, so ignore what you do not know. A removed or renamed field, or one with another meaning, gets a new version number.

## Related

- [Run Tests in CI](../guides/ci.md)
- [Compatibility and Deprecation Policy](compatibility.md)
