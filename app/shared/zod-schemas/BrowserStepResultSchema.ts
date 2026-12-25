import { z } from "zod"

/**
 * What a `browser` node did, stored on its run result. Every string here is
 * page content or a value the step compared, so the run's secret masker
 * scrubs it like a response body before it is stored; the node's `error` is
 * kept to the runner's own value-free message.
 */
export const BrowserStepResultSchema = z
  .object({
    action: z.string().min(1),
    /** The page URL after the step, as visited, without embedded userinfo. */
    url: z.string().optional(),
    /** The page title after the step. */
    title: z.string().optional(),
    /** `expect-*`: what the step waited for. */
    expected: z.string().optional(),
    /** `expect-*`: what the page showed last. `extract`: the value read. `fill`: the value typed (`<SECRET>` for a secret or a password field). */
    actual: z.string().optional(),
    /** On failure of any action but `navigate`: Playwright's own account of the failure, capped. */
    detail: z.string().optional(),
    /** The page's ARIA (accessibility) snapshot after the step, capped. */
    ariaSnapshot: z.string().optional(),
    /** The screenshot's id in run artifacts, read with `runs.getArtifact`. */
    screenshotArtifactId: z.string().min(1).optional(),
    /** The step's moving pictures in run artifacts (`footage_file.ts`), kept for a workflow's last run and last passing run. */
    footageArtifactId: z.string().min(1).optional(),
    /**
     * Why a step of a recorded run has none: `secret_on_page`, `nothing_moved`
     * or `limit`. A string, because the run's masker rewrites it too when a
     * secret is part of the word.
     */
    footageSkipped: z.string().optional(),
    /** Why evidence is missing or incomplete. */
    evidenceNote: z.string().optional(),
  })
  .strict()
