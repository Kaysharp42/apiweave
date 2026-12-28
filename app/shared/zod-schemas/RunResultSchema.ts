import { z } from "zod"
import { RunJsonValueSchema } from "./RunJsonValueSchema"
import { RunnerNodeStatusSchema } from "./RunnerNodeStatusSchema"
import { TimestampSchema } from "./TimestampSchema"
import { AssertionEvaluationSchema } from "./AssertionEvaluationSchema"
import { BrowserStepResultSchema } from "./BrowserStepResultSchema"
import { ExtractorOutcomeSchema } from "./ExtractorOutcomeSchema"
import { FailureKindSchema } from "./FailureKindSchema"
import { HttpAttemptSchema } from "./HttpAttemptSchema"
import { ScriptOutcomeSchema } from "./ScriptOutcomeSchema"
import { SentCookieSchema } from "./SentCookieSchema"

export const RunResultSchema = z
  .object({
    nodeId: z.string().min(1),
    status: RunnerNodeStatusSchema,
    duration: z.number().int().nonnegative(),
    // Per-node execution window (ISO). Populated by the executor so the run
    // timeline/waterfall can place bars on an absolute run timeline. Absent on
    // runs recorded before this field existed — the view falls back to duration.
    startedAt: TimestampSchema.nullable().optional(),
    completedAt: TimestampSchema.nullable().optional(),
    // Names of {{secrets.NAME}} placeholders referenced by this node's config.
    // Safe metadata only (names); never values. Drives masked-secret confidence.
    secretRefs: z.array(z.string()).optional(),
    // Reference-shaped placeholders ({{env.*}}, {{variables.*}}, {{prev...}},
    // {{secrets.*}}) that went out as literal text because they could not be
    // resolved. Names only, per node — a request leaving with a literal
    // {{env.EMAIL}} commonly surfaces as a 401 that looks like bad credentials.
    unresolvedPlaceholders: z.array(z.string()).optional(),
    // An http-request node's Cookie header as sent: each cookie's name and
    // whether the cookie jar or the node supplied it. Names only, never values.
    // Empty means none were sent; absent means nothing was recorded (a request
    // that never left, or a run recorded before this field existed).
    sentCookies: z.array(SentCookieSchema).optional(),
    // What an HTTP or SSE node's redirect to another origin did not take along: header names, never values.
    redirectWarning: z.string().optional(),
    request: RunJsonValueSchema.nullable().optional(),
    response: RunJsonValueSchema.nullable().optional(),
    error: z.string().nullable().optional(),
    // Only where masking a secret changed words of `error` that its kind is read from.
    errorKind: FailureKindSchema.optional(),
    // Configured `expectedStatus` (http-request), echoed back so a matched
    // negative test (e.g. a passed node showing a 409) is legible without
    // cross-referencing the node's config.
    expectedStatus: z.union([z.number(), z.array(z.number())]).optional(),
    // Every request a retrying http-request node sent, in order; `response` is the last one's.
    attempts: z.array(HttpAttemptSchema).optional(),
    assertions: z.array(AssertionEvaluationSchema).nullable().optional(),
    // An http-request node's pre-request and post-response scripts, in the order they ran.
    scripts: z.array(ScriptOutcomeSchema).optional(),
    extractorOutcomes: z.array(ExtractorOutcomeSchema).optional(),
    // A browser node's step: the page after it, compared values, and on failure its evidence.
    browser: BrowserStepResultSchema.optional(),
    // Call Workflow summary only — never the sub-workflow's own raw per-node
    // results, which would bypass the top-level redaction pass in scheduler.ts.
    subWorkflow: z
      .object({
        workflowId: z.string().min(1),
        /** The sub-execution's own run row — its entry in the target workflow's history. */
        runId: z.string().min(1).optional(),
        status: z.enum(["passed", "failed", "cancelled"]),
        nodeCount: z.number().int().nonnegative(),
        failedNodeCount: z.number().int().nonnegative(),
        outputVariableNames: z.array(z.string()),
        /** Steps in the called workflow, nested calls included, that passed with a warning; absent when none did. */
        warningCount: z.number().int().positive().optional(),
        /** The called workflow's name, for that warning. */
        workflowName: z.string().optional(),
        /** Present only when the node ran with `forEach`. */
        forEach: z
          .object({
            itemCount: z.number().int().nonnegative(),
            ranCount: z.number().int().nonnegative(),
            failedCount: z.number().int().nonnegative(),
            iterations: z.array(
              z.object({
                index: z.number().int().nonnegative(),
                runId: z.string().min(1).optional(),
                status: z.enum(["passed", "failed", "cancelled"]),
              }),
            ),
          })
          .optional(),
      })
      .optional(),
  })
  .strict()
