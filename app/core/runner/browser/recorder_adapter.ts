// fallow-ignore-file code-duplication -- one action schema per recorder action; shared fields repeat by construction
import { z } from "zod"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import { BrowserLocatorSchema } from "@shared/zod-schemas/BrowserLocatorSchema"

/** A raw click point with finite coordinates. */
export type RawClickPoint = { readonly x: number; readonly y: number }

/** The fields of a Playwright recorder action this converter reads; extra payload keys are dropped at this boundary. */
export interface RecorderAction {
  readonly name: string
  readonly scrollTo?: number
  readonly selector?: string
  readonly url?: string
  readonly text?: string
  readonly options?: readonly string[]
  readonly key?: string
  readonly modifiers?: number
  readonly button?: string
  readonly clickCount?: number
  /** `assertValue`: the field value the user checked. */
  readonly value?: string
  /** `assertText`: true for "contains", false for the whole text. */
  readonly substring?: boolean
  /** A click's raw point. Absent when not sent, null when malformed. */
  readonly position?: RawClickPoint | null
  /** The touched element's locator, relative to its own frame, chosen in the page. Null when nothing identified it alone. */
  readonly target?: BrowserLocator | null
  /** When `target` is null: what the element is, without telling it apart. Only shown on a step that cannot run. */
  readonly hint?: BrowserLocator
  /** When `target` is null: which of the elements `hint` finds it was, and a text beside it. Only for whoever repairs the step. */
  readonly place?: { readonly index: number; readonly count: number; readonly near?: string | undefined }
  /** The text around each stored record text, so a secret shown in pieces is noticed. Never stored. */
  readonly around?: readonly string[]
  /** Which field a fill typed into, however the recorder names it: the same text for every key of one entry. */
  readonly field?: string
  /** A tick that came from the click just before it, on the checkbox's label: one gesture, so one step. */
  readonly completesClick?: true
}

/** The raw position field of a click or hover: accepted as sent, normalized once the shape has passed its schema. */
const rawPosition = z.unknown().optional()

/** The touched element's locator: an invalid value becomes null, never a malformed action. */
const target = BrowserLocatorSchema.nullable().optional().catch(null)
const completesClick = z.literal(true).optional().catch(undefined)
const hint = BrowserLocatorSchema.optional().catch(undefined)
const place = z.object({ index: z.number().int().min(1), count: z.number().int().min(1).max(200), near: z.string().min(1).max(200).optional() }).optional().catch(undefined)
const around = z.array(z.string()).optional().catch(undefined)

/** Playwright's modifier bitmask: Alt 1, Control 2, Meta 4, Shift 8. */
const modifierMask = z.number().int().min(0).max(15)

/** A non-blank key or URL; a single space is the space key, not blank. */
const nonBlankKey = z.string().refine((key) => key === " " || key.trim() !== "", "must not be blank")
const nonBlankUrl = z.string().refine((url) => url.trim() !== "", "must not be blank")

/** Build one recorder action shape with its literal `name`. */
function actionSchema<Name extends string, Shape extends z.ZodRawShape>(name: Name, shape: Shape) {
  return z.object({
    name: z.literal(name),
    scrollTo: z.number().min(0).max(1).optional().catch(undefined),
    ...shape,
  })
}

const navigate = actionSchema("navigate", { url: nonBlankUrl })
const click = actionSchema("click", {
  selector: z.string(),
  target,
  hint,
  place,
  around,
  button: z.enum(["left", "right", "middle"]).optional(),
  modifiers: modifierMask.optional(),
  clickCount: z.number().int().min(0).optional(),
  position: rawPosition,
})
const hover = actionSchema("hover", {
  selector: z.string(),
  target,
  hint,
  place,
  around,
  position: rawPosition,
})
const fill = actionSchema("fill", { selector: z.string(), target, hint, place, around, text: z.string(), field: z.string().max(40).optional().catch(undefined) })
const press = actionSchema("press", {
  selector: z.string().optional(),
  target,
  hint,
  place,
  around,
  key: nonBlankKey,
  modifiers: modifierMask.optional(),
})
const check = actionSchema("check", { selector: z.string(), target, hint, place, around, completesClick })
const uncheck = actionSchema("uncheck", { selector: z.string(), target, hint, place, around, completesClick })
const select = actionSchema("select", { selector: z.string(), target, hint, place, around, options: z.array(z.string()) })
const assertVisible = actionSchema("assertVisible", { selector: z.string(), target, hint, place, around })
const assertText = actionSchema("assertText", {
  selector: z.string(),
  target,
  hint,
  place,
  around,
  text: z.string(),
  substring: z.boolean().optional(),
})
const assertValue = actionSchema("assertValue", { selector: z.string(), target, hint, place, around, value: z.string() })
const openPage = actionSchema("openPage", {})
const closePage = actionSchema("closePage", {})
const setInputFiles = actionSchema("setInputFiles", {
  selector: z.string(),
  target,
  hint,
  place,
  around,
  files: z.array(z.string()).optional(),
})
const assertChecked = actionSchema("assertChecked", { selector: z.string(), target, hint, place, around })
const assertSnapshot = actionSchema("assertSnapshot", { selector: z.string(), target, hint, place, around })

/**
 * Every recorder action Playwright 1.64.1 can emit. Unknown keys such as
 * `ariaSnapshot`, `signals`, `ref` and `preconditionSelector` are stripped by
 * the default `z.object` behaviour: never make these strict.
 */
export const RecorderActionSchema = z.discriminatedUnion("name", [
  navigate,
  click,
  hover,
  fill,
  press,
  check,
  uncheck,
  select,
  assertVisible,
  assertText,
  assertValue,
  openPage,
  closePage,
  setInputFiles,
  assertChecked,
  assertSnapshot,
])

/** Every name in {@link RecorderActionSchema}; a payload with one of these that fails the schema is malformed, not unknown. */
const KNOWN_ACTION_NAMES: ReadonlySet<string> = new Set(
  RecorderActionSchema.options.map((option) => option.shape.name.value),
)

/** Recorder signals that carry no action: only a dialog changes how a step is replayed. */
export const RecorderSignalSchema = z.discriminatedUnion("name", [
  z.object({ name: z.literal("dialog") }),
  z.object({ name: z.literal("popup") }),
  z.object({ name: z.literal("download") }),
  z.object({ name: z.literal("navigation") }),
  z.object({ name: z.literal("expect") }),
])

/** What one raw recorder action comes to, before any page or secret query. */
export type RawActionClass =
  | { readonly kind: "action"; readonly action: RecorderAction; readonly ref?: string }
  | { readonly kind: "noise" }
  | {
      readonly kind: "unsupported"
      readonly reason: "upload" | "unsupported-check" | "unsupported-action"
      readonly action: RecorderAction
      readonly files?: string[]
    }
  | { readonly kind: "malformed" }

/** What one raw recorder signal comes to. */
export type RawSignalClass =
  | { readonly kind: "dialog" }
  | { readonly kind: "noise" }
  | { readonly kind: "malformed" }

/** What a classified event did to the recorded steps. */
export type EventDisposition = "step" | "merged" | "noise" | "gap" | "secret" | "withheld"

/** A raw click point with finite coordinates, or null when the pair is malformed. */
function readRawClickPoint(raw: unknown): RawClickPoint | null {
  if (typeof raw !== "object" || raw === null) return null
  const { x, y } = raw as Record<string, unknown>
  if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) return null
  return { x, y }
}

/** One string field of a raw recorder event, the rest of it left unread; null when the field is not a string. */
export function readRawText(raw: unknown, field: string): string | null {
  if (typeof raw !== "object" || raw === null) return null
  const value = (raw as Record<string, unknown>)[field]
  return typeof value === "string" ? value : null
}

/** Keep only the selected file's basename, never its path. */
export function fileBasename(file: string): string {
  return file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1)
}

/** The files an upload chose, as basenames only, or no files property when none were sent. */
function uploadFiles(files: readonly string[] | undefined): { readonly files?: string[] } {
  if (files === undefined) return {}
  return { files: files.map(fileBasename).filter((file) => file !== "") }
}

/** A click's exceptional count: 0 is noise, over 3 is unsupported, and 1..3 is an ordinary click. */
function clickException(
  parsed: Extract<z.infer<typeof RecorderActionSchema>, { name: "click" }>,
): RawActionClass | null {
  const clickCount = parsed.clickCount ?? 1
  if (clickCount === 0) return { kind: "noise" }
  if (clickCount > 3) {
    return {
      kind: "unsupported",
      reason: "unsupported-action",
      action: { name: "click", selector: parsed.selector, ...(parsed.target === undefined ? {} : { target: parsed.target }), ...(parsed.around === undefined ? {} : { around: parsed.around }) },
    }
  }
  return null
}

/** What a schema-valid action comes to. */
function classifyParsedAction(parsed: z.infer<typeof RecorderActionSchema>, raw: unknown): RawActionClass {
  if (parsed.name === "click") {
    const exception = clickException(parsed)
    if (exception !== null) return exception
  }
  if (parsed.name === "closePage") return { kind: "noise" }
  const action = toRecorderAction(parsed)
  if (parsed.name === "setInputFiles") {
    return { kind: "unsupported", reason: "upload", action, ...uploadFiles(parsed.files) }
  }
  if (parsed.name === "assertChecked" || parsed.name === "assertSnapshot") {
    return { kind: "unsupported", reason: "unsupported-check", action }
  }
  const ref = readRawText(raw, "ref")
  return ref === null ? { kind: "action", action } : { kind: "action", action, ref }
}

/** A known or unknown action name whose payload failed its schema. */
function classifyInvalidAction(raw: unknown, name: string): RawActionClass {
  if (KNOWN_ACTION_NAMES.has(name)) return { kind: "malformed" }
  const selector = readRawText(raw, "selector")
  return {
    kind: "unsupported",
    reason: "unsupported-action",
    action: selector === null ? { name } : { name, selector },
  }
}

/**
 * Validate a raw recorder action and say what it is. Every payload gets one
 * class: accepted action, known noise, unsupported action or malformed. The
 * raw payload itself is never returned, and no field outside the shape is
 * kept.
 */
export function classifyRecorderAction(raw: unknown): RawActionClass {
  if (typeof raw !== "object" || raw === null) return { kind: "malformed" }
  const name = (raw as Record<string, unknown>)["name"]
  if (typeof name !== "string") return { kind: "malformed" }
  const parsed = RecorderActionSchema.safeParse(raw)
  if (!parsed.success) return classifyInvalidAction(raw, name)
  return classifyParsedAction(parsed.data, raw)
}

/**
 * Validate a raw recorder signal and say what it is. Dialog is the only signal
 * that changes a step; popup, download, navigation and expect are known noise.
 */
export function classifyRecorderSignal(raw: unknown): RawSignalClass {
  const parsed = RecorderSignalSchema.safeParse(raw)
  if (!parsed.success) return { kind: "malformed" }
  return parsed.data.name === "dialog" ? { kind: "dialog" } : { kind: "noise" }
}

/** Copy the validated, defined fields into a clean {@link RecorderAction}. */
function toRecorderAction(parsed: z.infer<typeof RecorderActionSchema>): RecorderAction {
  const action: { -readonly [K in keyof RecorderAction]: RecorderAction[K] } = { name: parsed.name }
  const fields = action as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(parsed)) {
    if (key === "name" || key === "files" || value === undefined) continue
    fields[key] = key === "position" ? readRawClickPoint(value) : value
  }
  return action
}
