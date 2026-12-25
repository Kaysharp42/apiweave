# Run Bundle

*The one file `apiweave run --bundle <file>` writes: which workflows ran, which did not and why, how the run ended, and which commit and CI job it belongs to. It is for programs that read results, not for people.*

```bash
apiweave run ./tests --bundle results/apiweave-results.awb
```

It does not hold the single steps, pictures or requests. For those use the [reports and the evidence folder](../guides/ci.md#evidence).

## Container

A gzip-compressed POSIX tar file, so any `tar` opens it:

```bash
tar -xzOf apiweave-results.awb manifest.json
```

| File | Holds |
|---|---|
| `manifest.json` | What the file is, where the run came from, how it ended, and every other file with its size and SHA-256. Always the first entry |
| `report.json` | The projects, every workflow of the source, and the runs |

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
| `counts` | By workflow. One that ran several times passed only when every run did. `notRun` counts the workflows that were meant to run and did not |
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

An entry of `plan`:

| Field | Meaning |
|---|---|
| `workflowId`, `name`, `projectId` | `projectId` is null for a workflow in no project |
| `enabled` | From the project's order |
| `selected` | Whether this run was meant to run it |
| `state` | `ran`, `not-run` (selected, but it never ran) or `not-selected`. A workflow that only ran because another one called it is `ran` and not selected |
| `reason` | `disabled`, `no-project`, `filtered`, `earlier-failure`, `bail` or `cancelled`. Null when it ran |

## Secrets

Names of workspaces, projects, workflows, environments, CI jobs and machines are masked like in the reports. Ids, hashes, times and fixed words are not, and neither are the repository, branch and pipeline key: they are compared with those of other bundles. A login in an address is removed.

## Changes to the format

A new optional field, a new file or a new value in a list keeps the version, so ignore what you do not know. A removed or renamed field, or one with another meaning, gets a new version number.

## Related

- [Run Tests in CI](../guides/ci.md)
- [Compatibility and Deprecation Policy](compatibility.md)
