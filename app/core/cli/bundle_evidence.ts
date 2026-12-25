import type { RunBundleBody, RunBundleEvidence } from "@shared/run-bundle/format"
import type { RunResult } from "@shared/types/RunResult"
import { field } from "../runner/reporters"
import type { BundleFiles } from "./bundle_files"

/** A longer text is a file of its own, so that opening a run stays quick. */
const INLINE_MAX_BYTES = 16 * 1024

/** The hash of each picture the bundle holds, by the id its run knows it by. */
export type Pictures = Map<string, string>

export type LoadPicture = (artifactId: string) => { readonly mime: string; readonly body: Buffer } | undefined

/**
 * `evidence/<runId>.json`: what each step sent, got and saw. `results` are
 * masked, also by the run itself, which knew more secrets than we do here, such
 * as a token it fetched.
 */
export function evidenceFile(results: readonly RunResult[], files: BundleFiles, pictures: Pictures, load: LoadPicture): RunBundleEvidence {
  return Object.fromEntries(results.flatMap((result) => {
    const evidence = stepEvidence(result, files, pictures, load)
    return Object.values(evidence).some((value) => value !== undefined) ? [[result.nodeId, evidence]] : []
  }))
}

function stepEvidence(result: RunResult, files: BundleFiles, pictures: Pictures, load: LoadPicture): RunBundleEvidence[string] {
  const { attempts, assertions, scripts, extractorOutcomes, sentCookies, secretRefs, unresolvedPlaceholders, expectedStatus } = result
  const response = splitBody(result.response, files)
  return {
    // Run history knows the method and the address of a request, not its headers and body.
    request: result.request,
    response: response.message,
    responseBody: response.body,
    attempts,
    assertions,
    scripts,
    extractorOutcomes,
    sentCookies,
    secretRefs,
    unresolvedPlaceholders,
    expectedStatus,
    ...pageOf(result.browser, files, pictures, load),
  }
}

function pageOf(browser: RunResult["browser"], files: BundleFiles, pictures: Pictures, load: LoadPicture): Pick<RunBundleEvidence[string], "browser" | "ariaSnapshot"> {
  if (browser === undefined) return {}
  const { ariaSnapshot, screenshotArtifactId, footageArtifactId, ...facts } = browser
  const picture = (id: string | undefined): string | undefined => {
    const stored = id === undefined ? undefined : load(id)
    if (id === undefined || stored === undefined) return undefined
    const hash = files.addBlob(stored.body, stored.mime)
    pictures.set(id, hash)
    return hash
  }
  const long = ariaSnapshot === undefined ? undefined : blobOf(ariaSnapshot, "text/yaml", files)
  return {
    browser: {
      ...facts,
      ariaSnapshot: long === undefined ? ariaSnapshot : undefined,
      screenshotArtifactId: picture(screenshotArtifactId),
      footageArtifactId: picture(footageArtifactId),
      // Why there is none is said once, in `runs/`.
      footageSkipped: undefined,
    },
    ariaSnapshot: long,
  }
}

type Message = RunResult["response"]

/** A response, its body apart when it is long. */
function splitBody(message: Message, files: BundleFiles): { readonly message: Message; readonly body?: RunBundleBody | undefined } {
  const body = field(message, "body")
  if (body === undefined || body === null) return { message }
  // As recorded: a body in base64 stays so, because a secret in it would be legible once decoded.
  const blob = typeof body === "string" ? blobOf(body, "text/plain", files) : blobOf(JSON.stringify(body), "application/json", files)
  if (blob === undefined) return { message }
  const rest = Object.entries(message as Record<string, NonNullable<Message>>).filter(([key]) => key !== "body")
  return { message: Object.fromEntries(rest), body: { ...blob, truncated: field(message, "truncated") === true } }
}

/** A text that is too long to be inline, as a file; undefined when it is not. */
function blobOf(text: string, mediaType: string, files: BundleFiles): RunBundleBody | undefined {
  const bytes = Buffer.from(text, "utf8")
  return bytes.length <= INLINE_MAX_BYTES ? undefined : { blob: files.addBlob(bytes, mediaType), size: bytes.length, mediaType, truncated: false }
}
