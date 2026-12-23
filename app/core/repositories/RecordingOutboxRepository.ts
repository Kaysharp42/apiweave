import { z } from "zod"
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus"
import type { SequencedRecordedStep } from "@shared/types/SequencedRecordedStep"
import { BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema"
import { BrowserRerecordScopeSchema } from "@shared/zod-schemas/BrowserRerecordScopeSchema"
import { WorkflowBrowserSettingsSchema } from "@shared/zod-schemas/WorkflowBrowserSettingsSchema"
import type { KVStore } from "../db"
import { deleteSetting, getSetting, setSetting } from "./settings_table"

/** The `app_settings` key holding the last recording's unsaved steps across an app quit. */
export const RECORDING_OUTBOX_KEY = "browser.recording.outbox"

/**
 * One recording's unacknowledged steps and last sequence number, as persisted on
 * quit. It carries only the converter's step templates — never raw recorder
 * events, warnings or typed secrets — plus the ordered IDs whose first
 * publication was already acknowledged, without their configs.
 */
export interface PersistedRecordingOutbox {
  readonly status: BrowserRecordingStatus
  readonly steps: readonly SequencedRecordedStep[]
  readonly lastSeq: number
  readonly acknowledgedStepIds: readonly string[]
}

const statusBase = {
  recordingId: z.string().min(1),
  workspaceId: z.string().min(1),
  workflowId: z.string().min(1),
  browser: WorkflowBrowserSettingsSchema.optional(),
}

const BrowserRecordingStatusSchema = z.discriminatedUnion("operation", [
  z
    .object({
      ...statusBase,
      operation: z.literal("record"),
      anchorId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      ...statusBase,
      operation: z.literal("rerecord"),
      nodeId: z.string().min(1),
      rerecordScope: BrowserRerecordScopeSchema,
    })
    .strict()
    .refine((status) => status.rerecordScope.replacedIds[0] === status.nodeId, {
      path: ["nodeId"],
      message: "A re-record's node must be the first step its scope replaces.",
    }),
  z
    .object({
      ...statusBase,
      operation: z.literal("record-after"),
      nodeId: z.string().min(1),
    })
    .strict(),
])

const RecordedBrowserStepSchema = z
  .object({
    stepId: z.string().min(1),
    config: BrowserNodeDataSchema,
  })
  .strict()

const SequencedRecordedStepSchema = z
  .object({
    seq: z.number().int().min(1),
    step: RecordedBrowserStepSchema,
  })
  .strict()

const PersistedRecordingOutboxSchema = z
  .object({
    status: BrowserRecordingStatusSchema,
    steps: z.array(SequencedRecordedStepSchema).min(1),
    lastSeq: z.number().int().min(1),
    acknowledgedStepIds: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine((saved, context) => {
    const seqs = new Set<number>()
    const stepIds = new Set<string>()
    let newest = 0
    saved.steps.forEach((entry, index) => {
      if (entry.seq > saved.lastSeq) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["steps", index, "seq"],
          message: "A step sequence cannot pass the last step.",
        })
      }
      if (seqs.has(entry.seq)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["steps", index, "seq"],
          message: "Step sequence numbers must be unique.",
        })
      }
      if (stepIds.has(entry.step.stepId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["steps", index, "step", "stepId"],
          message: "Each step may appear only once.",
        })
      }
      seqs.add(entry.seq)
      stepIds.add(entry.step.stepId)
      newest = Math.max(newest, entry.seq)
    })
    if (newest !== saved.lastSeq) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lastSeq"],
        message: "The last step sequence must hold the newest persisted step.",
      })
    }
    const acknowledgedIds = new Set<string>()
    saved.acknowledgedStepIds.forEach((stepId, index) => {
      if (acknowledgedIds.has(stepId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["acknowledgedStepIds", index],
          message: "Acknowledged step IDs must be unique.",
        })
      }
      acknowledgedIds.add(stepId)
    })
  })

/**
 * The persisted recording outbox in `app_settings`. Loading validates the stored
 * blob and drops anything corrupt or invalid, so a bad row can never stop startup.
 */
export class RecordingOutboxRepository {
  public constructor(private readonly store: KVStore) {}

  public load(): PersistedRecordingOutbox | undefined {
    const raw = getSetting(this.store, RECORDING_OUTBOX_KEY)
    if (raw === undefined) return undefined
    let value: unknown
    try {
      value = JSON.parse(raw) as unknown
    } catch {
      this.delete()
      return undefined
    }
    const parsed = PersistedRecordingOutboxSchema.safeParse(value)
    if (!parsed.success) {
      this.delete()
      return undefined
    }
    const validated = parsed.data
    const saved: PersistedRecordingOutbox = {
      status: validated.status,
      steps: validated.steps,
      lastSeq: validated.lastSeq,
      acknowledgedStepIds: validated.acknowledgedStepIds,
    }
    return saved
  }

  public save(saved: PersistedRecordingOutbox): void {
    const parsed = PersistedRecordingOutboxSchema.parse(saved)
    setSetting(this.store, RECORDING_OUTBOX_KEY, JSON.stringify(parsed))
  }

  public delete(): void {
    deleteSetting(this.store, RECORDING_OUTBOX_KEY)
  }
}
