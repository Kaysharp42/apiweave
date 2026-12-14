import { z } from "zod"
import { ASSERTION_VALUE_TYPES } from "../analysis/assertion_expected"
import { AssertionOperatorSchema } from "./AssertionOperatorSchema"
import { AssertionSourceSchema } from "./AssertionSourceSchema"
import { JsonValueTypeSchema } from "./JsonValueTypeSchema"
import { SchemaViolationSchema } from "./SchemaViolationSchema"

export const AssertionEvaluationSchema = z
  .object({
    ruleIndex: z.number().int().nonnegative(),
    source: AssertionSourceSchema,
    path: z.string(),
    operator: AssertionOperatorSchema,
    sourceNodeId: z.string().min(1).nullable(),
    expectedState: z.enum(["not-required", "literal", "resolved-template", "unresolved-template", "legacy"]),
    // The type the rule expects: for "type" the asserted name (which also allows
    // "integer"), otherwise the expected value's own JSON type.
    expectedType: z.enum(ASSERTION_VALUE_TYPES).nullable(),
    actualState: z.enum(["present", "missing", "source-unavailable", "ambiguous-source", "not-evaluated"]),
    actualType: JsonValueTypeSchema.nullable(),
    outcome: z.enum(["pass", "fail", "skipped"]),
    reasonCode: z.enum([
      "passed",
      "comparison-failed",
      "source-unavailable",
      "ambiguous-source",
      "template-unresolved",
      "comparison-error",
      "skipped-after-failure",
      "legacy-result",
    ]),
    // Why a comparison could not run (a bad regex or schema, a regex timeout), or how many schema violations there were.
    detail: z.string().optional(),
    // "matchesSchema": the first violations, each with where in the value and why.
    schemaErrors: z.array(SchemaViolationSchema).optional(),
  })
  .strict()
