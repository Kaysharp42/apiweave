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
  /** Its own command line options. One named like an option of `run` is ignored. */
  readonly options: NonNullable<ParseArgsConfig["options"]>
  /** Their lines, added to the help as they are. */
  readonly help: string
  /**
   * Called before any test runs, also when none of its options was given.
   * Undefined: there is nothing to write. What it throws is a usage error:
   * nothing runs, and the exit code is 2.
   */
  prepare(start: RunStart): Promise<PreparedOutput | undefined>
}

export interface PreparedOutput {
  /** Whether screenshots and footage of browser steps are kept for it. */
  readonly pictures: boolean
  /**
   * Called after the reports, also when the run was stopped. What it throws is
   * printed masked and does not change the exit code of the tests.
   *
   * NOTHING IN `run` IS MASKED, only what the run masked when it stored a step.
   * Secrets may stand in names, workflows, results, variables and file
   * contents: mask whatever leaves this process.
   */
  write(run: FinishedRun): Promise<void>
}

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
  /** Whether a workflow that will run, or one it calls, has browser steps. */
  readonly usesBrowser: boolean
}

export interface FinishedRun {
  readonly input: ReportInput
  /** Every workflow of the source, also those that did not run. */
  readonly plan: readonly PlannedWorkflow[]
  /** Whether every run passed. A stopped run ends with 1 whatever this says. */
  readonly passed: boolean
  readonly options: CliOptions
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
  /** Replaces those secrets in every text of a value. */
  readonly mask: <T>(value: T) => T
}
