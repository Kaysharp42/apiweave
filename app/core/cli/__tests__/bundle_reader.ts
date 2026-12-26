import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import { expect } from "vitest"
import {
  RunBundleEvidenceSchema,
  RunBundleFilmSchema,
  RunBundleLoadSchema,
  RunBundleManifestSchema,
  RunBundleReportSchema,
  RunBundleRunSchema,
  RunBundleWorkflowSchema,
  type RunBundleEvidence,
  type RunBundleLoad,
  type RunBundleManifest,
  type RunBundleReport,
  type RunBundleRun,
  type RunBundleWorkflow,
} from "@shared/run-bundle/format"
import type { RunFilm } from "@shared/types/RunFilm"

export interface OpenedBundle {
  readonly manifest: RunBundleManifest
  readonly report: RunBundleReport
  readonly runs: RunBundleRun[]
  readonly workflows: RunBundleWorkflow[]
  readonly loads: RunBundleLoad[]
  readonly films: RunFilm[]
  /** By run id. */
  readonly evidence: Map<string, RunBundleEvidence>
  /** By hash. */
  readonly blobs: Map<string, Buffer>
  /** Everything in it as text, pictures too. */
  readonly text: string
}

/** The entries of a ustar archive in order, refusing anything a careful reader would. */
function untar(file: string): Map<string, Buffer> {
  const tar = gunzipSync(fs.readFileSync(file))
  expect(tar.length % 512).toBe(0)
  const entries = new Map<string, Buffer>()
  let at = 0
  for (; tar[at] !== 0; ) {
    const header = tar.subarray(at, at + 512)
    const text = (from: number, length: number): string => header.toString("latin1", from, from + length).replace(/\0.*$/s, "")
    const sum = header.reduce((total, byte, index) => total + (index >= 148 && index < 156 ? 32 : byte), 0)
    expect(parseInt(text(148, 8), 8)).toBe(sum)
    expect([header.toString("latin1", 257, 265), text(156, 1)]).toEqual(["ustar\u000000", "0"])
    const name = text(0, 100)
    expect(entries.has(name)).toBe(false)
    const size = parseInt(text(124, 12), 8)
    entries.set(name, tar.subarray(at + 512, at + 512 + size))
    at += 512 + Math.ceil(size / 512) * 512
  }
  expect(tar.subarray(at).equals(Buffer.alloc(1024))).toBe(true)
  return entries
}

/** The bundle at `target`, checked against its schemas, its own list of files and their hashes. */
export function openBundle(target: string): OpenedBundle {
  const entries = untar(target)
  const read = (name: string): unknown => JSON.parse(entries.get(name)!.toString("utf8"))
  const manifest = RunBundleManifestSchema.strict().parse(read("manifest.json"))
  expect([...entries.keys()]).toEqual(["manifest.json", ...manifest.files.map((file) => file.path)])
  for (const file of manifest.files) {
    const body = entries.get(file.path)!
    expect({ size: body.length, sha256: createHash("sha256").update(body).digest("hex") }).toEqual({ size: file.size, sha256: file.sha256 })
  }
  expect(fs.readdirSync(path.dirname(target)).filter((name) => name.endsWith(".tmp"))).toEqual([])

  const names = (folder: string): string[] => [...entries.keys()].filter((entry) => entry.startsWith(`${folder}/`))
  const all = <T>(folder: string, parse: (value: unknown) => T): T[] => names(folder).map((name) => parse(read(name)))
  const report = RunBundleReportSchema.strict().parse(read("report.json"))
  const runs = all("runs", (value) => RunBundleRunSchema.strict().parse(value))
  // A schema drops the fields it does not know: what the writer wrote must come back whole.
  const whole = <T>(parse: (value: unknown) => T) => (value: unknown): T => {
    const parsed = parse(value)
    expect(parsed).toEqual(value)
    return parsed
  }
  const films = all("films", whole((value) => RunBundleFilmSchema.parse(value)))
  const evidence = new Map(names("evidence").map((name) => [path.basename(name, ".json"), whole((value) => RunBundleEvidenceSchema.parse(value))(read(name))]))
  const blobs = new Map(names("blobs").map((name) => [path.basename(name), entries.get(name)!]))

  expect(runs.map((run) => run.runId)).toEqual(expect.arrayContaining(report.runIds))
  expect(manifest.counts).toMatchObject({ runs: runs.length, steps: runs.flatMap((run) => run.steps).length })
  expect(films.map((film) => film.id)).toEqual([...report.runIds, ...report.projectRuns.map((projectRun) => projectRun.projectRunId)])
  // Every blob is used, and every one that is used is there.
  const steps = [...evidence.values()].flatMap((steps) => Object.values(steps))
  const used = [
    ...steps.flatMap(({ browser, requestBody, responseBody, ariaSnapshot }) => [browser?.screenshotArtifactId, browser?.footageArtifactId, requestBody?.blob, responseBody?.blob, ariaSnapshot?.blob]),
    ...films.flatMap((film) => film.steps.flatMap((step) => [step.screenshotId, step.footageId])),
  ].filter((hash) => typeof hash === "string")
  expect(new Set(used)).toEqual(new Set(blobs.keys()))
  return {
    manifest,
    report,
    runs,
    films,
    evidence,
    blobs,
    workflows: all("workflows", (value) => RunBundleWorkflowSchema.strict().parse(value)),
    loads: all("load", (value) => RunBundleLoadSchema.strict().parse(value)),
    text: [...entries.values()].map((body) => body.toString("latin1")).join("\n"),
  }
}
