import type { ProjectRun } from "@shared/types/ProjectRun"
import type { RunFilm } from "@shared/types/RunFilm"
import { NotFoundError } from "../ipc/errors"
import { RunFilmService } from "../services/run_film_service"
import type { Pictures } from "./bundle_evidence"
import type { Mask } from "./bundle_mask"
import type { BundleRecords } from "./bundle_runs"

const FINISHED: ReadonlySet<string> = new Set(["completed", "failed", "cancelled", "interrupted"])

interface FilmSource {
  readonly records: BundleRecords
  readonly projectRuns: readonly ProjectRun[]
  readonly projects: readonly { readonly projectId: string; readonly name: string }[]
  readonly pictures: Pictures
}

/**
 * `films/<id>.json`: what the desktop's Watch dialog plays, one for each run
 * the invocation started itself and one for each project run.
 */
export async function* filmFiles(runIds: readonly string[], { records, projectRuns, projects, pictures }: FilmSource, mask: Mask): AsyncGenerator<RunFilm> {
  const service = new RunFilmService({
    runs: {
      get: async (_workspaceId, runId) => {
        const run = records.run(runId)
        if (run === undefined || !FINISHED.has(run.status)) throw new NotFoundError(`run ${runId} not found`)
        return run
      },
    },
    // Nothing edits a workflow while the CLI runs it, so the version that ran is the only one.
    workflows: { getByIdInWorkspace: (workflowId) => records.workflow(workflowId), revisions: { list: () => [], get: () => undefined } },
    environments: { getById: (environmentId) => named(records.environmentName(environmentId)) },
    projectRuns: {
      get: async (_workspaceId, projectRunId) => {
        const projectRun = projectRuns.find((candidate) => candidate.projectRunId === projectRunId)!
        return { ...projectRun, items: projectRun.items.map((item) => ({ ...item, workflowName: mask(item.workflowName) })) }
      },
    },
    collections: { getById: (projectId) => named(mask(projects.find((project) => project.projectId === projectId)?.name ?? null)) },
  })
  const withPictures = (film: RunFilm): RunFilm => ({
    ...film,
    steps: film.steps.map((step) => ({ ...step, screenshotId: hashOf(step.screenshotId, pictures), footageId: hashOf(step.footageId, pictures) })),
  })
  for (const runId of runIds) if (FINISHED.has(records.run(runId)?.status ?? "")) yield withPictures(await service.get("", runId))
  for (const { projectRunId, status } of projectRuns) if (FINISHED.has(status)) yield withPictures(await service.getProject("", projectRunId))
}

const named = (name: string | null): { readonly name: string } | undefined => (name === null ? undefined : { name })

const hashOf = (artifactId: string | null, pictures: Pictures): string | null => (artifactId === null ? null : pictures.get(artifactId) ?? null)
