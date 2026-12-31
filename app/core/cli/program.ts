/**
 * How another program is built on this CLI: it calls `runCli` with its own
 * name and version, and may add one more thing that `run` writes about a run,
 * asked for with options of its own. Its entry file first imports a module that
 * calls `requireNodeVersion`, then calls `runAsProcess`.
 */

import type { ParseArgsConfig } from "node:util"
import type { Environment } from "@shared/types/Environment"
import type { ReportInput, ReportOrigin } from "../runner/reporters"
import type { WorkspaceSnapshot } from "../services/workspace_repo_format"
import type { ArtifactFiles } from "./artifact_files"
import type { CiContext } from "./ci_context"
import type { CliIo, CliOptions, CliRepositories } from "./cli"
import type { PlannedWorkflow } from "./not_run"

export interface CliProgram {
  /** Starts every line it prints about itself. */
  readonly name: string
  /** How the HTML report names it, beside its version. Absent: its name. */
  readonly title?: string
  readonly version: string
  readonly output?: RunOutput
}

/** One more thing `run` can write. */
export interface RunOutput {
  /** `runCli` rejects a name or short option already used by `run` before parsing the command line. */
  readonly options: NonNullable<ParseArgsConfig["options"]>
  /** Their lines, added to the help as they are. */
  readonly help: string
  /**
   * Picks the projects to run when a repository is run without `--project`,
   * `--workflow` and data rows. Given those that would run, in their order.
   * What it leaves out is in the plan as not selected. None at all is allowed.
   * Absent: all of them.
   */
  pickProjects?(options: CliOptions, projects: readonly ProjectToRun[]): ReadonlySet<string>
  /**
   * Called before any test runs, also when none of its options was given.
   * Undefined: there is nothing to write. What it throws is a usage error:
   * nothing runs, and the exit code is 2.
   */
  prepare(start: RunStart): Promise<PreparedOutput | undefined>
}

export interface ProjectToRun {
  readonly projectId: string
  /** How many workflows of it would run. */
  readonly workflows: number
}

export interface PreparedOutput {
  /** Whether screenshots and footage of browser steps are kept for it. */
  readonly pictures: boolean
  /**
   * Called after the reports, also when the run was stopped or a report could
   * not be written. What it throws is printed masked and does not change the
   * exit code.
   */
  write(run: FinishedRun): Promise<void>
}

/**
 * Nothing here is masked: `options`, `io.env`, `ci` and workflow names can
 * contain secrets. Mask anything that leaves the process. `FinishedRun.mask`
 * knows only secrets of 4 characters or more supplied to the run. It does not
 * detect logins in `--proxy` or `ci.repository`.
 */
export interface RunStart {
  readonly options: CliOptions
  readonly io: CliIo
  readonly origin: ReportOrigin
  /** What the CI system says, before the `APIWEAVE_…` variables that `origin` puts over it. */
  readonly ci: CiContext | undefined
  /** The commit the tests' folder has checked out. */
  readonly checkedOut: string | undefined
  /** Every workflow of the source. */
  readonly workflows: readonly { readonly workflowId: string; readonly name: string }[]
  /** Whether a browser step is reachable from Start, including through workflow calls. */
  readonly usesBrowser: boolean
}

/**
 * Unmasked except where a step was masked on storage. Names, workflows,
 * results, variables and files can contain secrets. Mask anything that leaves
 * the process. `mask` knows only secrets of 4 characters or more supplied to
 * the run. It does not detect logins in `--proxy` or `ci.repository`.
 */
export interface FinishedRun {
  readonly input: ReportInput
  /** Every workflow of the source, also those that did not run. */
  readonly plan: readonly PlannedWorkflow[]
  /** Whether every run passed. A stop or a report error can still give a nonzero exit code. */
  readonly passed: boolean
  readonly workspaceId: string
  /** The repository the tests came from; undefined when they came from a file. */
  readonly repository: WorkspaceSnapshot | undefined
  /** The parsed content of that file. */
  readonly file: unknown
  /** The data rows the run was given; 0 when it had none. */
  readonly rows: number
  /** The environment `--env` picked. */
  readonly environment: Environment | undefined
  /** The names `--var` and `--env-file` set. */
  readonly overriddenVariables: readonly string[]
  /** The environment made to hold only those, which is in no file. */
  readonly ownEnvironmentId: string | undefined
  readonly repositories: CliRepositories
  /** The screenshots and footage; undefined when none were kept. */
  readonly pictures: ArtifactFiles | undefined
  /** The browsers that started. */
  readonly browsers: readonly { readonly name: string; readonly version: string }[]
  readonly secrets: readonly string[]
  /** Replaces the known secrets of 4 characters or more in every text of a value. */
  readonly mask: <T>(value: T) => T
}
