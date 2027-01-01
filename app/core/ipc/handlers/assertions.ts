import { z } from "zod"
import {
  AssertionApplyResultSchema,
  AssertionItemSchema,
  AssertionSuggestionResultSchema,
  AssertionValidationResultSchema,
  JsonValueSchema,
  ResponseTimeCheckResultSchema,
  RevisionSchema,
} from "@shared/zod-schemas"
import type { IpcRouter } from "../router"
import type { HandlerDeps } from "./common"
import { writeSource } from "./common"

const id = z.string().min(1)
const baseInput = z.object({ workspaceId: id, workflowId: id, sourceNodeId: id }).strict()
const draftRule = z
  .object({
    source: z.string().min(1),
    path: z.string().optional(),
    operator: z.string().min(1),
    expectedValue: JsonValueSchema.optional(),
    ignorePaths: AssertionItemSchema.shape.ignorePaths,
  })
  .strict()

export function registerAssertionHandlers(router: IpcRouter, deps: HandlerDeps): void {
  const { assertionAuthoring } = deps

  router.register("assertions", "suggest", {
    input: baseInput.extend({ runId: id }).strict(),
    output: AssertionSuggestionResultSchema,
    handle: (input) => assertionAuthoring.suggest(
      input.workspaceId,
      input.workflowId,
      input.runId,
      input.sourceNodeId,
    ),
  })

  router.register("assertions", "validate", {
    input: baseInput.extend({ rules: z.array(draftRule), runId: id.optional() }).strict(),
    output: AssertionValidationResultSchema,
    handle: (input) => assertionAuthoring.validate(
      input.workspaceId,
      input.workflowId,
      input.sourceNodeId,
      input.rules,
      input.runId,
    ),
  })

  router.register("assertions", "addResponseTimeCheck", {
    input: z
      .object({
        workspaceId: id,
        workflowId: id,
        method: z.string().min(1),
        path: z.string().min(1),
        maxMs: z.number().int().min(1).max(600000),
      })
      .strict(),
    output: ResponseTimeCheckResultSchema,
    handle: (input, context) => assertionAuthoring.addResponseTimeCheck(
      input.workspaceId,
      input.workflowId,
      { method: input.method, path: input.path },
      input.maxMs,
      context?.agent === undefined ? "home" : writeSource(context),
    ),
  })

  router.register("assertions", "apply", {
    input: z
      .object({
        workspaceId: id,
        workflowId: id,
        expectedRevision: RevisionSchema,
        assertionNodeId: id,
        mode: z.enum(["append", "replace"]),
        rules: z.array(AssertionItemSchema).min(1),
        runId: id.optional().describe("Optional run to validate rules against. When omitted only rule shape is checked; that is not evidence-checked. Pass the runId you validated against (or want checked) to validate and mutate in one call."),
      })
      .strict(),
    output: AssertionApplyResultSchema,
    handle: (input, context) => assertionAuthoring.apply(
      input.workspaceId,
      input.workflowId,
      input.expectedRevision,
      input.assertionNodeId,
      input.mode,
      input.rules,
      input.runId,
      writeSource(context),
    ),
  })
}
