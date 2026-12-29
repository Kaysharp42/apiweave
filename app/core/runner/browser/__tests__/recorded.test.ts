import { describe, expect, it } from "vitest"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { BrowserAriaRole } from "@shared/types/BrowserAriaRole"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema"
import {
  CLICK_POSITION_REASON,
  RecordingConverter,
  locatorFromPick,
  type ConverterOutput,
  type RecorderEvent,
} from "../recorded"
import { classifyRecorderAction, type EventDisposition } from "../recorder_adapter"
import { outcomeCheck, type Landmark, type PageState } from "../outcome_check"
import { templateCheck, templateFill, templateUrl, type RecordingValues } from "../recording_values"
import events from "./fixtures/recorder-events.json"

const BASE = "http://127.0.0.1:54460"
const NO_VALUES: RecordingValues = { env: {}, secrets: {} }
const UPLOAD_WARNING = "File uploads are not supported by browser steps yet, so this one was not recorded."
const REFUSED_CLICK_WARNING = "The canvas click could not be measured. Re-record it before running this workflow."
const PROCESSING_ERROR_WARNING =
  "A recorded action could not be processed, so it was saved as a Needs review step. Re-record it or replace it before running."
const UNSUPPORTED_ACTION_WARNING =
  "A recorded action has no matching step in APIWeave, so it was saved as a Needs review step. Replace it with a step or delete it before running."

/** The locator a test action's selector stands for. */
function targetOf(selector: string): BrowserLocator {
  const frameAt = selector.indexOf(" >> internal:control=enter-frame >> ")
  if (frameAt >= 0) return targetOf(selector.slice(frameAt + " >> internal:control=enter-frame >> ".length))
  const row = /^internal:role=listitem >> internal:has-text=("(?:[^"\\]|\\.)*")i >> internal:role=button$/.exec(selector)
  if (row !== null) {
    return {
      kind: "role",
      role: "button",
      within: { kind: "role", role: "listitem", hasText: JSON.parse(row[1]!) as string },
    }
  }
  const label = /^internal:label=("(?:[^"\\]|\\.)*")i$/.exec(selector)
  if (label !== null) return { kind: "label", value: JSON.parse(label[1]!) as string }
  const role = /^internal:role=([a-z]+)(?:\[name=("(?:[^"\\]|\\.)*")i\])?/.exec(selector)
  if (role !== null) {
    const name = role[2] === undefined ? undefined : (JSON.parse(role[2]) as string)
    return { kind: "role", role: role[1] as BrowserAriaRole, ...(name === undefined ? {} : { name }) }
  }
  const text = /^internal:text=("(?:[^"\\]|\\.)*")i/.exec(selector)
  if (text !== null) return { kind: "text", value: JSON.parse(text[1]!) as string }
  return { kind: "css", value: selector }
}

/** Set the in-page target the recorder now sends on a test action, keeping an explicit null. */
function withTarget(event: RecorderEvent): RecorderEvent {
  const action = event.action
  if (action.selector === undefined || action.target !== undefined) return event
  return { ...event, action: { ...action, target: targetOf(action.selector) } }
}

class TargetedConverter extends RecordingConverter {
  public override apply(event: RecorderEvent): ConverterOutput {
    return super.apply(withTarget(event))
  }
}

function converter(values: RecordingValues = NO_VALUES, taken: ReadonlySet<string> = new Set()): RecordingConverter {
  let next = 0
  return new TargetedConverter(values, () => `step-${++next}`, taken)
}

const heading = (name: string): Landmark => ({ role: "heading", name, text: "", level: 2 })
const outcomePage = (...landmarks: Landmark[]): PageState => ({ path: "/upload", landmarks })

/** Replay the Phase 0 recording; the password field is the one named "Password". */
function replay(values: RecordingValues): { sent: RecordedBrowserStep[]; steps: Map<string, BrowserNodeData>; warnings: string[] } {
  const recording = converter(values)
  const sent: RecordedBrowserStep[] = []
  const warnings: string[] = []
  for (const event of events) {
    if (!("action" in event)) continue
    const classified = classifyRecorderAction(event.action)
    if (classified.kind === "noise") {
      recording.noise()
      continue
    }
    if (classified.kind !== "action") throw new Error("unreadable fixture action")
    const action = classified.action
    const output = recording.apply({
      kind: event.event === "actionUpdated" ? "updated" : "added",
      action,
      onMainPage: true,
      ...(action.name === "fill" ? { isPassword: action.selector?.includes('"Password"') === true } : {}),
    })
    sent.push(...output.steps)
    warnings.push(...output.warnings)
  }
  sent.push(...recording.finish().steps)
  const steps = new Map<string, BrowserNodeData>()
  for (const step of sent) steps.set(step.stepId, step.config)
  return { sent, steps, warnings }
}

describe("RecordingConverter on the Phase 0 recording", () => {
  it("produces one step per user action, with the email and password as templates", () => {
    const { steps, warnings } = replay({
      env: { BASE_URL: BASE, TEST_EMAIL: "me@example.com" },
      secrets: { TEST_PASSWORD: "hunter22" },
    })
    expect([...steps.values()]).toEqual([
      { action: "navigate", url: "{{env.BASE_URL}}/" },
      { action: "fill", locator: { kind: "role", role: "textbox", name: "Email" }, value: "{{env.TEST_EMAIL}}" },
      { action: "fill", locator: { kind: "role", role: "textbox", name: "Password" }, value: "{{secrets.TEST_PASSWORD}}" },
      { action: "fill", locator: { kind: "role", role: "textbox", name: "Search orders" }, value: "A1" },
      { action: "check", locator: { kind: "role", role: "checkbox", name: "Remember me" } },
      { action: "select", locator: { kind: "label", value: "Plan" }, values: ["Pro"] },
      { action: "click", locator: { kind: "role", role: "button", name: "Sign in" } },
      { action: "click", locator: { kind: "role", role: "button", within: { kind: "role", role: "listitem", hasText: "Row B Delete" } } },
      { action: "click", locator: { kind: "role", role: "button", name: "Danger" } },
      { action: "click", locator: { kind: "role", role: "button", name: "Inside frame", frame: 'iframe[title="embedded"]' } },
      { action: "press", locator: { kind: "role", role: "button", name: "Inside frame", frame: 'iframe[title="embedded"]' }, key: "Enter" },
    ])
    expect(warnings).toEqual([])
  })

  it("turns the focusing click into the fill instead of adding a step", () => {
    const { sent } = replay(NO_VALUES)
    const emailSteps = sent.filter((step) => JSON.stringify(step.config).includes('"Email"'))
    expect(new Set(emailSteps.map((step) => step.stepId)).size).toBe(1)
    expect(emailSteps[0]?.config.action).toBe("click")
    expect(emailSteps.at(-1)?.config).toMatchObject({ action: "fill", value: "me@example.com" })
  })

  it("never sends any part of a password that matches no secret", () => {
    const { sent, steps } = replay(NO_VALUES)
    const json = JSON.stringify(sent)
    for (const fragment of ["hunter22", "hunt", '"h"', '"hu"']) expect(json).not.toContain(fragment)
    expect([...steps.values()][2]).toEqual({
      action: "fill",
      locator: { kind: "role", role: "textbox", name: "Password" },
      value: "{{secrets.UNSET_PASSWORD_1}}",
    })
  })

  it("keeps the literal email and URL when no variable holds them", () => {
    const { steps } = replay(NO_VALUES)
    const values = [...steps.values()]
    expect(values[0]).toEqual({ action: "navigate", url: `${BASE}/` })
    expect(values[1]).toMatchObject({ value: "me@example.com" })
  })
})

describe("RecordingConverter rules", () => {
  const fill = (text: string, kind: RecorderEvent["kind"] = "updated", isPassword = false): RecorderEvent => ({
    kind,
    action: { name: "fill", selector: 'internal:role=textbox[name="Token"i]', text },
    onMainPage: true,
    isPassword,
  })

  it("records two fills with a different field as two steps", () => {
    const recording = converter()
    recording.apply({ kind: "added", action: { name: "fill", selector: "#a", text: "one", field: "f1" }, onMainPage: true })
    const second = recording.apply({ kind: "added", action: { name: "fill", selector: "#b", text: "two", field: "f2" }, onMainPage: true })
    expect(second.steps).toEqual([
      { stepId: "step-2", config: { action: "fill", locator: { kind: "css", value: "#b" }, value: "two" } },
    ])
  })

  it("holds back a typed value while it ends in the start of a secret", () => {
    const recording = converter({ env: {}, secrets: { API_KEY: "sk-live-abcdef" } })
    const sent = ["B", "Bearer ", "Bearer sk-l", "Bearer sk-live-ab", "Bearer sk-live-abcdef"].flatMap(
      (text, index) => recording.apply(fill(text, index === 0 ? "added" : "updated")).steps,
    )
    expect(sent.map((step) => step.config)).toEqual([
      expect.objectContaining({ value: "B" }),
      expect.objectContaining({ value: "Bearer " }),
      expect.objectContaining({ value: "Bearer {{secrets.API_KEY}}" }),
    ])
    expect(JSON.stringify(sent)).not.toContain("sk-l")
  })

  it("gives a value still held back when the recording ends a placeholder secret", () => {
    const recording = converter({ env: {}, secrets: { API_KEY: "sk-live-abcdef" } })
    recording.apply(fill("sk-live", "added"))
    expect(recording.finish().steps).toEqual([
      { stepId: "step-1", config: expect.objectContaining({ action: "fill", value: "{{secrets.UNSET_SECRET_1}}" }) },
    ])
  })

  it("never names a placeholder after a secret in scope or one the workflow already uses", () => {
    const recording = converter({ env: {}, secrets: { UNSET_PASSWORD_1: "other" } }, new Set(["UNSET_PASSWORD_2"]))
    const [step] = recording.apply(fill("typed", "added", true)).steps
    expect(step?.config).toMatchObject({ value: "{{secrets.UNSET_PASSWORD_3}}" })
  })

  it("keeps a password step's placeholder name across keystrokes", () => {
    const recording = converter()
    const first = recording.apply(fill("a", "added", true)).steps
    const later = recording.apply(fill("abcdef", "updated", true)).steps
    expect(first[0]?.config).toMatchObject({ value: "{{secrets.UNSET_PASSWORD_1}}" })
    // Same config again: nothing to send.
    expect(later).toEqual([])
  })

  it("drops a click with clickCount 0 and records modifiers, button and double clicks", () => {
    const recording = converter()
    const click = (extra: Record<string, unknown>): RecordedBrowserStep[] =>
      recording.apply({ kind: "added", action: { name: "click", selector: "#row", ...extra }, onMainPage: true }).steps
    expect(click({ clickCount: 0 })).toEqual([])
    expect(click({ clickCount: 2, button: "left", modifiers: 2 | 8 })[0]?.config).toEqual({
      action: "click",
      locator: { kind: "css", value: "#row" },
      clickCount: 2,
      modifiers: ["ControlOrMeta", "Shift"],
    })
    expect(click({ button: "right", clickCount: 1, modifiers: 0 })[0]?.config).toEqual({
      action: "click",
      locator: { kind: "css", value: "#row" },
      button: "right",
    })
  })

  it("does not clamp a click with clickCount above 3 to a runnable click", () => {
    const output = converter().apply({
      kind: "added",
      action: { name: "click", selector: "#row", clickCount: 4 },
      onMainPage: true,
    })
    expect(output).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "processing-error", locator: { kind: "css", value: "#row" } },
        },
      ],
      warnings: [PROCESSING_ERROR_WARNING],
      disposition: "gap",
    })
  })

  it("turns a key press with modifiers into a chord, with or without an element", () => {
    const recording = converter()
    const [step] = recording.apply({ kind: "added", action: { name: "press", key: "a", modifiers: 2 }, onMainPage: true }).steps
    expect(step?.config).toEqual({ action: "press", key: "ControlOrMeta+a" })
  })

  it("warns once about popups and records one needs-review step per popup page at its first action", () => {
    const recording = converter()
    expect(recording.apply({ kind: "added", action: { name: "openPage", url: "about:blank" }, onMainPage: true }).warnings).toEqual([])
    const popup = recording.apply({
      kind: "added",
      action: { name: "openPage", url: "about:blank" },
      onMainPage: false,
      popupId: "popup-1",
    })
    expect(popup.warnings).toHaveLength(1)
    expect(popup.steps).toEqual([{ stepId: "step-1", config: { action: "needs-review", reason: "popup" } }])
    const inPopup = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#x" },
      onMainPage: false,
      popupId: "popup-1",
    })
    expect(inPopup).toEqual({ steps: [], warnings: [], disposition: "merged" })
    const secondPopup = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#y" },
      onMainPage: false,
      popupId: "popup-2",
    })
    expect(secondPopup).toEqual({
      steps: [{ stepId: "step-2", config: { action: "needs-review", reason: "popup" } }],
      warnings: [],
      disposition: "gap",
    })
  })

  it("warns about unsupported toolbar checks and records needs-review steps with their locators", () => {
    const recording = converter()
    const checked = recording.apply({
      kind: "added",
      action: { name: "assertChecked", selector: "#checked" },
      onMainPage: true,
    })
    expect(checked).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "unsupported-check", locator: { kind: "css", value: "#checked" } },
        },
      ],
      warnings: [
        "Checks of a checkbox's state and of an ARIA snapshot are not supported by browser steps yet, so this one was not recorded. Use a visibility, text or value check instead.",
      ],
      disposition: "gap",
    })
    const snapshot = recording.apply({
      kind: "added",
      action: { name: "assertSnapshot", selector: 'internal:role=heading[name="Orders"i]' },
      onMainPage: true,
    })
    expect(snapshot).toEqual({
      steps: [
        {
          stepId: "step-2",
          config: {
            action: "needs-review",
            reason: "unsupported-check",
            locator: { kind: "role", role: "heading", name: "Orders" },
          },
        },
      ],
      warnings: [],
      disposition: "gap",
    })
  })

  it("records a needs-review upload step for setInputFiles, never its file names", () => {
    const recording = converter()
    const output = recording.apply({
      kind: "added",
      action: { name: "setInputFiles", selector: "#upload" },
      onMainPage: true,
    })
    expect(output).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "upload", locator: { kind: "css", value: "#upload" } },
        },
      ],
      warnings: [UPLOAD_WARNING],
      disposition: "gap",
    })
  })

  it("records a needs-review upload step without the file name from a real file chooser payload", () => {
    const recording = converter()
    // Playwright's recorder sends a chosen file as a fill with the fake path, not setInputFiles.
    const upload = recording.apply({
      kind: "added",
      action: { name: "fill", selector: 'internal:role=button[name="Choose File"i]', text: "C:\\fakepath\\example.pdf" },
      onMainPage: true,
    })
    expect(upload).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: {
            action: "needs-review",
            reason: "upload",
            locator: { kind: "role", role: "button", name: "Choose File" },
          },
        },
      ],
      warnings: [UPLOAD_WARNING],
      disposition: "gap",
    })
    expect(JSON.stringify(upload)).not.toContain("example.pdf")
    expect(JSON.stringify(upload)).not.toContain("fakepath")
  })

  it("records a needs-review upload step for a file input flagged even when its text is a bare file name", () => {
    const recording = converter()
    const output = recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#avatar", text: "photo.png" },
      onMainPage: true,
      isFile: true,
    })
    expect(output).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "upload", locator: { kind: "css", value: "#avatar" } },
        },
      ],
      warnings: [UPLOAD_WARNING],
      disposition: "gap",
    })
    expect(JSON.stringify(output)).not.toContain("photo.png")
    expect(recording.typedValues()).toEqual([])
    expect(recording.avoidedTexts()).toEqual(["photo.png"])
  })

  it("keeps only the basename of a flagged or mixed-separator upload path in avoidedTexts", () => {
    const cases: readonly { readonly text: string; readonly name: string; readonly isFile?: true }[] = [
      { text: "C:\\fakepath\\dir/report.pdf", name: "report.pdf" },
      { text: "C:/fakepath/mixed\\photo.png", name: "photo.png", isFile: true },
      { text: "notes.txt", name: "notes.txt", isFile: true },
    ]
    for (const { text, name, isFile } of cases) {
      const recording = converter()
      const output = recording.apply({
        kind: "added",
        action: { name: "fill", selector: "#upload", text },
        onMainPage: true,
        ...(isFile === true ? { isFile: true } : {}),
      })
      expect(output).toEqual({
        steps: [
          {
            stepId: "step-1",
            config: { action: "needs-review", reason: "upload", locator: { kind: "css", value: "#upload" } },
          },
        ],
        warnings: [UPLOAD_WARNING],
        disposition: "gap",
      })
      expect(JSON.stringify(output)).not.toContain(name)
      expect(recording.typedValues()).toEqual([])
      expect(recording.avoidedTexts()).toEqual([name])
      expect(recording.finish()).toEqual({ steps: [], warnings: [], disposition: "noise" })
    }
  })

  it("keeps skipped upload basenames out of typedValues and suppresses automatic outcome headings that mention them", () => {
    const recording = converter()
    const upload = recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#upload", text: "C:\\fakepath\\report.pdf" },
      onMainPage: true,
    })
    expect(upload.warnings).toEqual([UPLOAD_WARNING])
    expect(upload.steps).toEqual([
      {
        stepId: "step-1",
        config: { action: "needs-review", reason: "upload", locator: { kind: "css", value: "#upload" } },
      },
    ])
    expect(JSON.stringify(upload)).not.toContain("report.pdf")
    expect(recording.typedValues()).toEqual([])
    expect(recording.avoidedTexts()).toEqual(["report.pdf"])
    const before = outcomePage()
    const after = outcomePage(heading("Uploaded report.pdf"))
    expect(outcomeCheck(before, after, recording.typedValues(), NO_VALUES)).not.toBeNull()
    expect(outcomeCheck(before, after, recording.avoidedTexts(), NO_VALUES)).toBeNull()
    expect(recording.typedValues()).toEqual([])
    expect(recording.finish()).toEqual({ steps: [], warnings: [], disposition: "noise" })
  })

  it("suppresses a short upload name only when it matches exactly in an automatic outcome heading", () => {
    const recording = converter()
    recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#upload", text: "C:\\fakepath\\a.b" },
      onMainPage: true,
    })
    expect(recording.typedValues()).toEqual([])
    expect(recording.avoidedTexts()).toEqual(["a.b"])
    expect(outcomeCheck(outcomePage(), outcomePage(heading("a.b")), recording.avoidedTexts(), NO_VALUES)).toBeNull()
    const mention = outcomeCheck(outcomePage(), outcomePage(heading("Uploaded a.b")), recording.avoidedTexts(), NO_VALUES)
    expect(mention?.config).toMatchObject({ action: "expect-visible", locator: { role: "heading", name: "Uploaded a.b", exact: true } })
  })

  it("keeps a click step when an upload is skipped, and still lets an ordinary fill take it over", () => {
    const recording = converter()
    const [click] = recording.apply({ kind: "added", action: { name: "click", selector: "#upload" }, onMainPage: true }).steps
    const upload = recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#upload", text: "C:\\fakepath\\report.pdf" },
      onMainPage: true,
    })
    expect(upload.warnings).toEqual([UPLOAD_WARNING])
    expect(upload.steps).toEqual([
      {
        stepId: "step-2",
        config: { action: "needs-review", reason: "upload", locator: { kind: "css", value: "#upload" } },
      },
    ])
    // An update for the skipped upload must not touch the click either.
    expect(
      recording.apply({ kind: "updated", action: { name: "fill", selector: "#upload", text: "report.pdf" }, onMainPage: true }),
    ).toEqual({ steps: [], warnings: [], disposition: "merged" })
    expect(recording.typedValues()).toEqual([])
    expect(recording.avoidedTexts()).toEqual(["report.pdf"])
    const [typed] = recording.apply({ kind: "added", action: { name: "fill", selector: "#upload", text: "typed" }, onMainPage: true }).steps
    expect(typed?.stepId).toBe(click?.stepId)
    expect(typed?.config).toMatchObject({ action: "fill", value: "typed" })
    expect(recording.typedValues()).toEqual(["typed"])
    expect(recording.avoidedTexts()).toEqual(["typed", "report.pdf"])
  })

  it("records one needs-review upload step per selection, drops upload updates and warns once", () => {
    const recording = converter()
    const selector = 'internal:role=button[name="Choose File"i]'
    const uploadConfig = {
      action: "needs-review",
      reason: "upload",
      locator: { kind: "role", role: "button", name: "Choose File" },
    }
    expect(
      recording.apply({ kind: "added", action: { name: "fill", selector, text: "c:\\FAKEPATH\\first.pdf" }, onMainPage: true }),
    ).toEqual({ steps: [{ stepId: "step-1", config: uploadConfig }], warnings: [UPLOAD_WARNING], disposition: "gap" })
    expect(
      recording.apply({ kind: "updated", action: { name: "fill", selector, text: "C:\\fakepath\\first.pdf" }, onMainPage: true }),
    ).toEqual({ steps: [], warnings: [], disposition: "merged" })
    expect(
      recording.apply({ kind: "added", action: { name: "fill", selector, text: "C:\\fakepath\\second.pdf" }, onMainPage: true }),
    ).toEqual({ steps: [{ stepId: "step-2", config: uploadConfig }], warnings: [], disposition: "gap" })
    expect(
      recording.apply({ kind: "updated", action: { name: "fill", selector, text: "second.pdf" }, onMainPage: true, isFile: true }),
    ).toEqual({ steps: [], warnings: [], disposition: "merged" })
    expect(recording.finish()).toEqual({ steps: [], warnings: [], disposition: "noise" })
    expect(recording.typedValues()).toEqual([])
  })

  it("skips updates for a skipped upload until an added action, without contaminating later fields", () => {
    const recording = converter()
    recording.apply({ kind: "added", action: { name: "fill", selector: "#upload", text: "C:\\fakepath\\secret.txt" }, onMainPage: true })
    expect(
      recording.apply({ kind: "updated", action: { name: "fill", selector: "#upload", text: "secret.txt" }, onMainPage: true }),
    ).toEqual({ steps: [], warnings: [], disposition: "merged" })
    expect(recording.typedValues()).toEqual([])
    const [added] = recording.apply({ kind: "added", action: { name: "fill", selector: "#title", text: "ordinary" }, onMainPage: true }).steps
    expect(added?.config).toMatchObject({ action: "fill", value: "ordinary" })
    const [updated] = recording.apply({
      kind: "updated",
      action: { name: "fill", selector: "#title", text: "ordinary more" },
      onMainPage: true,
    }).steps
    expect(updated?.config).toMatchObject({ action: "fill", value: "ordinary more" })
    expect(recording.typedValues()).toEqual(["ordinary more"])
  })

  it("records ordinary text after an upload, including a fake path that is not at the start", () => {
    const recording = converter()
    recording.apply({ kind: "added", action: { name: "fill", selector: "#upload", text: "C:\\fakepath\\file.pdf" }, onMainPage: true })
    const [plain] = recording.apply({ kind: "added", action: { name: "fill", selector: "#note", text: "hello" }, onMainPage: true }).steps
    const [note] = recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#note", text: "note: C:\\fakepath\\kept.txt" },
      onMainPage: true,
    }).steps
    expect(plain?.config).toMatchObject({ value: "hello" })
    expect(note?.config).toMatchObject({ value: "note: C:\\fakepath\\kept.txt" })
    expect(recording.typedValues()).toEqual(["hello", "note: C:\\fakepath\\kept.txt"])
  })

  it.each(["C:/fakepath/docs", "C:\\fakepath"])("records %j as ordinary text, not an upload", (text) => {
    const recording = converter()
    const output = recording.apply({ kind: "added", action: { name: "fill", selector: "#note", text }, onMainPage: true })
    expect(output.warnings).toEqual([])
    expect(output.steps[0]?.config).toMatchObject({ action: "fill", value: text })
    const check = converter().apply({
      kind: "added",
      action: { name: "assertValue", selector: "#note", value: text },
      onMainPage: true,
    })
    expect(check.warnings).toEqual([])
    expect(check.steps[0]?.config).toMatchObject({ action: "expect-value", value: text })
  })

  it.each([
    ["a fake file path", { name: "assertValue", selector: "#file", value: "C:\\fakepath\\photo.png" }, undefined],
    ["a field flagged as a file", { name: "assertValue", selector: "#file", value: "photo.png" }, true],
  ] as const)("records a needs-review upload step for a value check on %s", (_why, action, isFile) => {
    const recording = converter()
    const output = recording.apply({ kind: "added", action, onMainPage: true, ...(isFile === undefined ? {} : { isFile }) })
    expect(output).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "upload", locator: { kind: "css", value: "#file" } },
        },
      ],
      warnings: [UPLOAD_WARNING],
      disposition: "gap",
    })
    expect(JSON.stringify(output)).not.toContain("photo.png")
    expect(recording.typedValues()).toEqual([])
    expect(recording.avoidedTexts()).toEqual(["photo.png"])
  })

  it("treats a file fill as an upload even when the field is flagged as a password", () => {
    const recording = converter()
    const output = recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#pw", text: "C:\\fakepath\\passwords.txt" },
      onMainPage: true,
      isPassword: true,
      isFile: true,
    })
    expect(output).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "upload", locator: { kind: "css", value: "#pw" } },
        },
      ],
      warnings: [UPLOAD_WARNING],
      disposition: "gap",
    })
    expect(recording.finish()).toEqual({ steps: [], warnings: [], disposition: "noise" })
    expect(JSON.stringify(output)).not.toContain("UNSET_PASSWORD")
  })

  it("does not record a step whose locator shows a secret, or an address that contains one", () => {
    const recording = converter({ env: {}, secrets: { TOKEN: "tok-123456" } })
    const click = recording.apply({ kind: "added", action: { name: "click", selector: 'internal:text="Key tok-123456"i' }, onMainPage: true })
    const navigate = recording.apply({ kind: "added", action: { name: "navigate", url: "https://app.test/?t=tok-123456" }, onMainPage: true })
    expect([...click.steps, ...navigate.steps]).toEqual([])
    expect(click.warnings).toHaveLength(1)
    expect(navigate.warnings).toHaveLength(1)
  })

  it("refuses a typed password and its start in names Playwright shortens, with the 30 and punctuation limits", () => {
    const cases: readonly [string, string, boolean][] = [
      ["Pass!word", "The current secret v Pass!", false],
      ["Pass!word", "The current secret Pass!", true],
      ["Password1!", "The current secret Password1", false],
      ["Password1!", "The current sec Password1", true],
      ["hunter22", "Password hunter22", false],
      ["Password1!", "Password", true],
    ]
    for (const [password, name, kept] of cases) {
      const recording = converter()
      recording.apply({
        kind: "added",
        action: { name: "fill", selector: 'internal:role=textbox[name="Password"i]', text: password },
        onMainPage: true,
        isPassword: true,
      })
      const click = recording.apply({
        kind: "added",
        action: { name: "click", selector: `internal:role=cell[name="${name}"i]` },
        onMainPage: true,
      })
      expect(click.steps).toHaveLength(kept ? 1 : 0)
    }
  })

  it("compares page text and typed or saved secrets with trimmed, collapsed whitespace including NBSP", () => {
    const cases: readonly [RecordingValues, string | undefined, string, boolean][] = [
      [{ env: {}, secrets: {} }, "hunter22 ", "Password hunter22", false],
      [{ env: {}, secrets: {} }, "correct  horse", "Password correct horse", false],
      [{ env: {}, secrets: {} }, "hunter\u00a022", "Password hunter 22", false],
      [{ env: {}, secrets: { PWD: " hunter\u00a022 " } }, undefined, "Password hunter 22", false],
      [{ env: {}, secrets: {} }, "  a  ", "Password a", true],
    ]
    for (const [values, password, name, kept] of cases) {
      const recording = converter(values)
      if (password !== undefined) {
        recording.apply({
          kind: "added",
          action: { name: "fill", selector: "#pw", text: password },
          onMainPage: true,
          isPassword: true,
        })
      }
      const click = recording.apply({
        kind: "added",
        action: { name: "click", selector: `internal:role=cell[name="${name}"i]` },
        onMainPage: true,
      })
      expect(click.steps).toHaveLength(kept ? 1 : 0)
    }
  })

  it("refuses a password in encoded addresses and selectors for both plus forms and latin-1", () => {
    const cases: readonly [string, string][] = [
      ["p@ss word", "https://a.test/?p=p%40ss+word"],
      ["p+ss word", "https://a.test/#p+ss%20word"],
      ["motdepass\u00e9", "https://a.test/?p=motdepass%E9"],
      ["motdepasse\u20ac1", "https://a.test/?p=motdepasse%801"],
      ["p@ss word", "https://a.test/?bad=%E0%A4%A&p=p%40ss+word"],
    ]
    for (const saved of [false, true]) {
      for (const [password, url] of cases) {
        const recording = converter(saved ? { env: {}, secrets: { PWD: password } } : { env: {}, secrets: {} })
        if (!saved) {
          recording.apply({
            kind: "added",
            action: { name: "fill", selector: "#pw", text: password },
            onMainPage: true,
            isPassword: true,
          })
        }
        const navigate = recording.apply({ kind: "added", action: { name: "navigate", url }, onMainPage: true })
        expect(navigate.steps).toEqual([])
        expect(navigate.warnings).toEqual(["A page address contained a secret value, so it was not recorded."])
        expect(
          recording.apply({ kind: "added", action: { name: "click", selector: `a[href="${url}"]` }, onMainPage: true }).steps,
        ).toEqual([])
      }
    }
  })

  it("keeps Enter in a password field whose selector stayed the same while typing", () => {
    const cases: readonly [string, string][] = [
      ["Password", 'internal:role=textbox[name="Password"i]'],
      ["password", "#password"],
    ]
    for (const [password, selector] of cases) {
      const recording = converter()
      const warnings: string[] = []
      for (let length = 1; length <= password.length; length++) {
        warnings.push(
          ...recording.apply({
            kind: length === 1 ? "added" : "updated",
            action: { name: "fill", selector, text: password.slice(0, length) },
            onMainPage: true,
            isPassword: true,
          }).warnings,
        )
      }
      const press = recording.apply({
        kind: "added",
        action: { name: "press", selector, key: "Enter" },
        onMainPage: true,
      })
      expect(press.steps).toHaveLength(1)
      expect(press.steps[0]?.config).toMatchObject({ action: "press", key: "Enter" })
      expect(warnings).toEqual([])
    }
    const saved = converter({ env: {}, secrets: { SAVED: "password" } })
    saved.apply({
      kind: "added",
      action: { name: "fill", selector: "#password", text: "password" },
      onMainPage: true,
      isPassword: true,
    })
    expect(
      saved.apply({ kind: "added", action: { name: "press", selector: "#password", key: "Enter" }, onMainPage: true }).steps,
    ).toEqual([])
  })

  it("stores no typed password in a locator's record texts, heading, parent or name, even where the selector stayed the same", () => {
    const selector = 'internal:label="Password"i'
    const label: BrowserLocator = { kind: "label", value: "Password" }
    const echoes: readonly BrowserLocator[] = [
      { ...label, within: { kind: "role", role: "listitem", has: [{ text: "hunter22" }] } },
      { ...label, under: "Hello hunter22" },
      { ...label, within: { kind: "role", role: "group", name: "hunter22" } },
      { kind: "role", role: "textbox", name: "hunter22" },
    ]
    for (const echo of echoes) {
      const recording = converter()
      const sent: RecordedBrowserStep[] = []
      for (let length = 1; length <= 8; length++) {
        sent.push(
          ...recording.apply({
            kind: length === 1 ? "added" : "updated",
            action: { name: "fill", selector, text: "hunter22".slice(0, length), target: length === 8 ? echo : label },
            onMainPage: true,
            isPassword: true,
          }).steps,
        )
      }
      // A gap keeps only what the element is, which can be the same echo.
      sent.push(...recording.apply({ kind: "added", action: { name: "click", selector: "#x", target: null, hint: echo }, onMainPage: true }).steps)
      expect(sent.length).toBeGreaterThan(0)
      expect(JSON.stringify(sent), JSON.stringify(echo)).not.toContain("hunter22")
    }
  })

  it("refuses a typed password written with + for its spaces, or half masked, and keeps a masked card number", () => {
    const click = (password: string, target: BrowserLocator): RecordedBrowserStep[] => {
      const recording = converter()
      recording.apply({ kind: "added", action: { name: "fill", selector: "#pw", text: password }, onMainPage: true, isPassword: true })
      return [...recording.apply({ kind: "added", action: { name: "click", selector: "#x", target }, onMainPage: true }).steps]
    }
    const button = (name: string): BrowserLocator => ({ kind: "role", role: "button", name })
    expect(click("my long word", { kind: "css", value: 'a[href="/q/my+long+word"]' })).toEqual([])
    expect(click("hunter22", button("hunt\u2022\u2022\u2022\u2022"))).toEqual([])
    expect(click("hunter22", button("****er22"))).toEqual([])
    expect(click("hunter22", button("\u2022\u2022\u2022\u2022 4242"))).toHaveLength(1)
    // One asterisk marks a required field and masks nothing.
    expect(click("hunter22", button("hunt *"))).toHaveLength(1)
  })

  it("keeps a long note ending in a typed password's start, while saved secrets still withhold", () => {
    const recording = converter()
    recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#pw", text: "Password1!" },
      onMainPage: true,
      isPassword: true,
    })
    const note = recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#note", text: "Please send a new link for Password" },
      onMainPage: true,
    })
    expect(note.steps[0]?.config).toMatchObject({ action: "fill", value: "Please send a new link for Password" })
    expect(note.warnings).toEqual([])
    const saved = converter({ env: {}, secrets: { SAVED: "Password1!" } })
    expect(
      saved.apply({
        kind: "added",
        action: { name: "fill", selector: "#note", text: "Please send a new link for Password" },
        onMainPage: true,
      }).steps,
    ).toEqual([])
  })

  it("refuses a remembered password in a password fill's own row and checks other steps", () => {
    const recording = converter()
    recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#pw", text: "hunter22" },
      onMainPage: true,
      isPassword: true,
    })
    recording.apply({ kind: "added", action: { name: "click", selector: "#other" }, onMainPage: true })
    const old = recording.apply({
      kind: "added",
      action: {
        name: "fill",
        selector: 'internal:role=row[name="Password hunter22"i] >> internal:role=textbox',
        text: "hunter99",
      },
      onMainPage: true,
      isPassword: true,
    })
    expect(old.steps).toEqual([])
    expect(old.warnings).toEqual(["A step was not recorded because it contained a secret value."])
    const check = recording.apply({
      kind: "added",
      action: { name: "assertText", selector: "#x", text: "it is hunter22", substring: true },
      onMainPage: true,
    })
    expect(check.steps).toEqual([])
    const select = recording.apply({
      kind: "added",
      action: { name: "select", selector: "#plan", options: ["hunter22"] },
      onMainPage: true,
    })
    expect(select.steps).toEqual([])
  })

  it("does not record a step whose locator shows the start of a secret, as Playwright shortens names to a unique prefix", () => {
    const recording = converter({ env: {}, secrets: { TOKEN: "tok-123456" } })
    const click = (selector: string): RecordedBrowserStep[] =>
      [...recording.apply({ kind: "added", action: { name: "click", selector }, onMainPage: true }).steps]
    expect(click('internal:role=button[name="Key tok-"i]')).toEqual([])
    // Inside a raw selector the shortened name ends at its quote, not at the end of the selector.
    expect(click('#keys >> internal:has-text="Key tok-1"i >> nth=1')).toEqual([])
    // Three characters of it are not enough to count, as for typed text.
    expect(click('internal:role=button[name="Key tok"i]')).toHaveLength(1)
  })

  it("judges only a locator's page text by the prefix rule, so a secret that starts like a role does not refuse the locator", () => {
    // Secrets that begin with the words a locator is built from: the locator's
    // own `kind` and `role` are structure, not page text, so a click on a
    // button or a link must still be recorded.
    const values: RecordingValues = {
      env: {},
      secrets: { ROLE: "role-admin-9876", LINK: "link1234-5678", KIND: "text-5555", INDEX: "nth=1-6000" },
    }
    const recording = converter(values)
    const click = (selector: string): RecordedBrowserStep[] =>
      [...recording.apply({ kind: "added", action: { name: "click", selector }, onMainPage: true }).steps]
    expect(click('internal:role=button[name="Save"i]')).toHaveLength(1)
    expect(click('internal:role=link[name="Docs"i]')).toHaveLength(1)
    expect(click('internal:text="Dashboard"i')).toHaveLength(1)
    // A nested `within` locator is judged the same way.
    expect(click('#rows >> internal:role=link[name="Docs"i]')).toHaveLength(1)
    // Playwright shortens a name, never a selector's own tail: `internal:role=link`
    // ends with "link" and `… >> nth=1` with "nth=1", which must not count as
    // the start of the LINK or INDEX secret.
    expect(click("internal:role=link")).toHaveLength(1)
    expect(click("internal:role=button >> nth=1")).toHaveLength(1)
    // The element's own text still counts, shortened to the prefix Playwright wrote.
    expect(click('internal:role=button[name="Reset role-"i]')).toEqual([])
    // Picking the same element goes through the same rule.
    expect(
      locatorFromPick(
        'internal:role=button[name="Save"i]',
        targetOf('internal:role=button[name="Save"i]'),
        values,
      ),
    ).toEqual({
      kind: "locator",
      locator: { kind: "role", role: "button", name: "Save" },
    })
    expect(
      locatorFromPick(
        'internal:role=link[name="Docs role-a"i]',
        targetOf('internal:role=link[name="Docs role-a"i]'),
        values,
      ),
    ).toEqual({ kind: "secret" })
  })

  it("does not record a step whose locator shows a secret that holds a quote or a backslash", () => {
    const values: RecordingValues = { env: {}, secrets: { ODD: 'pa"ss\\word1' } }
    // A role's name and a plain CSS value: JSON escaping and the selector's own
    // escaping both hide the secret from a check on the serialized config.
    const selectors = ['internal:role=button[name="pa\\"ss\\\\word1"i]', 'css=div[title="pa\\"ss\\\\word1"]']
    for (const selector of selectors) {
      const output = converter(values).apply({ kind: "added", action: { name: "click", selector }, onMainPage: true })
      expect(output.steps).toEqual([])
      expect(output.warnings).toEqual(["A step was not recorded because it contained a secret value."])
    }
  })

  it("does not give a placeholder to a held-back fill whose locator shows a secret", () => {
    const recording = converter({ env: {}, secrets: { API_KEY: "sk-live-abcdef", ODD: 'pa"ss\\word1' } })
    const selector = 'internal:role=textbox[name="pa\\"ss\\\\word1"i]'
    expect(recording.apply({ kind: "added", action: { name: "fill", selector, text: "sk-live" }, onMainPage: true }).steps).toEqual([])
    expect(recording.finish().steps).toEqual([])
  })
})

describe("RecordingConverter checks from the recorder toolbar", () => {
  const values: RecordingValues = {
    env: { TEST_EMAIL: "ada@acme.test", PAGE_SIZE: "10" },
    secrets: { TEST_PASSWORD: "fixture-pass-2468", PIN: "12" },
  }
  const heading = 'internal:role=heading[name="Dashboard"i]'
  const check = (action: RecorderEvent["action"], isPassword = false): ReturnType<RecordingConverter["apply"]> =>
    converter(values).apply({ kind: "added", action, onMainPage: true, isPassword })

  it("turns visibility, text and value checks into expect steps", () => {
    const locator = { kind: "role", role: "heading", name: "Dashboard" }
    expect(check({ name: "assertVisible", selector: heading }).steps[0]?.config).toEqual({ action: "expect-visible", locator })
    expect(check({ name: "assertText", selector: heading, text: "Dashboard", substring: true }).steps[0]?.config).toEqual({
      action: "expect-text",
      locator,
      text: "Dashboard",
      match: "contains",
    })
    expect(check({ name: "assertText", selector: heading, text: "Dashboard", substring: false }).steps[0]?.config).toMatchObject({
      match: "equals",
    })
    expect(check({ name: "assertValue", selector: "#q", value: "" }).steps[0]?.config).toEqual({
      action: "expect-value",
      locator: { kind: "css", value: "#q" },
      value: "",
    })
  })

  it("writes an expected text equal to an environment variable as its template, and leaves short ones literal", () => {
    expect(check({ name: "assertText", selector: heading, text: "ada@acme.test", substring: true }).steps[0]?.config).toMatchObject({
      text: "{{env.TEST_EMAIL}}",
    })
    expect(check({ name: "assertValue", selector: "#n", value: "10" }).steps[0]?.config).toMatchObject({ value: "10" })
  })

  it.each([
    ["is a secret", { name: "assertText", selector: heading, text: "fixture-pass-2468" }],
    ["is a short secret", { name: "assertValue", selector: "#pin", value: "12" }],
    ["contains a secret", { name: "assertText", selector: heading, text: "Your key: fixture-pass-2468", substring: true }],
  ])("does not record a check whose expected text %s", (_why, action) => {
    const output = check(action)
    expect(output.steps).toEqual([])
    expect(output.warnings).toEqual(["A step was not recorded because it contained a secret value."])
  })

  it("does not record a value check on a password field", () => {
    const output = check({ name: "assertValue", selector: "#pw", value: "hunter22" }, true)
    expect(output.steps).toEqual([])
    expect(JSON.stringify(output)).not.toContain("hunter22")
    expect(output.warnings).toEqual(["A check on a password field was not recorded: it would have stored the password."])
  })
})

describe("RecordingConverter dialogs", () => {
  const button = 'internal:role=button[name="Delete"i]'

  it("sets the click that opened a dialog to click OK, and says so once", () => {
    const recording = converter()
    const [click] = recording.apply({ kind: "added", action: { name: "click", selector: button, button: "left", clickCount: 1 }, onMainPage: true }).steps
    const first = recording.signal("dialog", true, true)
    expect(first.steps).toEqual([
      { stepId: click?.stepId, config: { action: "click", locator: { kind: "role", role: "button", name: "Delete" }, dialog: "accept" } },
    ])
    expect(first.warnings).toHaveLength(1)
    // A second dialog after the same step changes nothing and says nothing new.
    expect(recording.signal("dialog", true, true)).toEqual({ steps: [], warnings: [], disposition: "merged" })
  })

  it("sets a key press that opened a dialog to click OK", () => {
    const recording = converter()
    recording.apply({ kind: "added", action: { name: "press", selector: button, key: "Enter", modifiers: 0 }, onMainPage: true })
    expect(recording.signal("dialog", true, true).steps[0]?.config).toMatchObject({ action: "press", key: "Enter", dialog: "accept" })
  })

  it("leaves a step alone when the dialog arrived long after it", () => {
    const recording = converter()
    const [click] = recording.apply({ kind: "added", action: { name: "click", selector: button }, onMainPage: true }).steps
    const late = recording.signal("dialog", true, false)
    expect(late.steps).toEqual([])
    expect(late.warnings).toEqual([
      "The page showed a dialog a while after the last step, or after a step that cannot answer one. When the workflow runs, that dialog is cancelled.",
    ])
    // The step still has no dialog field, so a run cancels that dialog.
    expect(click?.config).toEqual({ action: "click", locator: { kind: "role", role: "button", name: "Delete" } })
  })

  it("warns when a dialog follows a step that cannot answer one, or no step at all", () => {
    const recording = converter()
    expect(recording.signal("dialog", true, true).warnings).toHaveLength(1)
    recording.apply({ kind: "added", action: { name: "navigate", url: "https://app.test/" }, onMainPage: true })
    // Once per recording.
    expect(recording.signal("dialog", true, true)).toEqual({ steps: [], warnings: [], disposition: "noise" })
  })

  it("ignores other signals, and dialogs in a popup", () => {
    const recording = converter()
    recording.apply({ kind: "added", action: { name: "click", selector: button }, onMainPage: true })
    expect(recording.signal("download", true, true)).toEqual({ steps: [], warnings: [], disposition: "noise" })
    expect(recording.signal("dialog", false, true)).toEqual({ steps: [], warnings: [], disposition: "noise" })
  })

  it("does not attach a dialog to an unsupported click-count gap or re-emit it as a click", () => {
    const classified = classifyRecorderAction({ name: "click", selector: "#b", clickCount: 4 })
    if (classified.kind !== "unsupported") throw new Error("expected an unsupported click")
    const recording = converter()
    const gap = recording.unsupported(classified)
    expect(gap.steps).toEqual([
      {
        stepId: "step-1",
        config: { action: "needs-review", reason: "unsupported-action" },
      },
    ])
    const dialog = recording.signal("dialog", true, true)
    expect(dialog.steps).toEqual([])
    expect(dialog.warnings).toEqual([
      "The page showed a dialog a while after the last step, or after a step that cannot answer one. When the workflow runs, that dialog is cancelled.",
    ])
    expect(dialog.warnings.join(" ")).not.toContain("clicked OK")
    expect(dialog.disposition).toBe("noise")
  })
})

describe("RecordingConverter automatic checks", () => {
  const invalidCheck: BrowserNodeData = {
    action: "expect-visible",
    locator: { kind: "role", role: "heading", name: "Orders" },
    timeoutMs: 1,
  }

  it("drops a schema-invalid automatic check as noise without adding a step or changing the current fill", () => {
    const recording = converter()
    const fill: RecorderEvent["action"] = { name: "fill", selector: "#q", text: "a" }
    const [first] = recording.apply({ kind: "added", action: fill, onMainPage: true }).steps
    expect(recording.addCheck(invalidCheck)).toEqual({ steps: [], warnings: [], disposition: "noise" })
    const updated = recording.apply({ kind: "updated", action: { ...fill, text: "ab" }, onMainPage: true })
    expect(updated).toEqual({
      steps: [{ stepId: first?.stepId, config: { action: "fill", locator: { kind: "css", value: "#q" }, value: "ab" } }],
      warnings: [],
      disposition: "step",
    })
  })

  it("keeps a secret automatic check a secret skip", () => {
    const recording = converter({ env: {}, secrets: { TOKEN: "tok-123456" } })
    expect(
      recording.addCheck({
        action: "expect-visible",
        locator: { kind: "role", role: "heading", name: "Key tok-123456" },
      }),
    ).toEqual({ steps: [], warnings: [], disposition: "secret" })
  })
})

describe("RecordingConverter click positions", () => {
  const measured = { status: "measured", x: 12, y: 34, width: 120, height: 40 } as const
  const locator = { kind: "css", value: "#row" } as const

  it("keeps ordinary clicks without a position and warns nothing", () => {
    const recording = converter()
    expect(recording.apply({ kind: "added", action: { name: "click", selector: "#row" }, onMainPage: true })).toEqual({
      steps: [{ stepId: "step-1", config: { action: "click", locator } }],
      warnings: [],
      disposition: "step",
    })
  })

  it("carries a measured position with buttons, modifiers and a dialog", () => {
    const recording = converter()
    const added = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#row", position: { x: 12, y: 34 }, button: "right", clickCount: 2, modifiers: 2 | 8 },
      onMainPage: true,
      position: measured,
    })
    expect(added.warnings).toEqual([])
    const expected = {
      action: "click",
      locator,
      position: measured,
      button: "right",
      clickCount: 2,
      modifiers: ["ControlOrMeta", "Shift"],
    }
    expect(added.steps).toEqual([{ stepId: "step-1", config: expected }])
    expect(recording.signal("dialog", true, true).steps).toEqual([
      { stepId: "step-1", config: { ...expected, dialog: "accept" } },
    ])
  })

  it("preserves a measured position when an update lacks a point", () => {
    const recording = converter()
    const [first] = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#row", position: { x: 12, y: 34 }, button: "left" },
      onMainPage: true,
      position: measured,
    }).steps
    const updated = recording.apply({ kind: "updated", action: { name: "click", selector: "#row", button: "right" }, onMainPage: true })
    expect(updated.warnings).toEqual([])
    expect(updated.steps).toEqual([
      { stepId: first?.stepId, config: { action: "click", locator, position: measured, button: "right" } },
    ])
  })

  it("turns a click with a new raw point and no measurement into a needs-review step", () => {
    const recording = converter()
    recording.apply({
      kind: "added",
      action: { name: "click", selector: "#row", position: { x: 12, y: 34 } },
      onMainPage: true,
      position: measured,
    })
    const updated = recording.apply({
      kind: "updated",
      action: { name: "click", selector: "#row", position: { x: 50, y: 60 } },
      onMainPage: true,
    })
    expect(updated.steps[0]?.config).toEqual({
      action: "needs-review",
      reason: CLICK_POSITION_REASON,
      locator,
    })
    expect(updated.warnings).toEqual([REFUSED_CLICK_WARNING])
  })

  const invalidSize = { status: "measured", x: 7, y: 8 } as unknown as NonNullable<RecorderEvent["position"]>
  const stalePoint: NonNullable<RecorderEvent["position"]> = { status: "measured", x: 99, y: 99, width: 120, height: 40 }
  it.each([
    ["missing measurement", { name: "click", selector: "#row", position: { x: 7, y: 8 } }, undefined],
    ["a malformed raw point", { name: "click", selector: "#row", position: null }, measured],
    ["invalid measured size", { name: "click", selector: "#row", position: { x: 7, y: 8 } }, invalidSize],
    ["a mismatched stale measurement", { name: "click", selector: "#row", position: { x: 7, y: 8 } }, stalePoint],
  ] as const)("records a needs-review step when the click position is refused for %s", (_why, action, position) => {
    const output = converter().apply({
      kind: "added",
      action,
      onMainPage: true,
      ...(position === undefined ? {} : { position }),
    })
    expect(output.steps[0]?.config).toEqual({
      action: "needs-review",
      reason: CLICK_POSITION_REASON,
      locator,
    })
    expect(output.warnings).toEqual([REFUSED_CLICK_WARNING])
  })

  it("warns once per recording for refused click positions, and turns a refused measurement into needs-review", () => {
    const recording = converter()
    const first = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#row", position: { x: 7, y: 8 } },
      onMainPage: true,
      position: null,
    })
    expect(first.steps[0]?.config).toEqual({ action: "needs-review", reason: CLICK_POSITION_REASON, locator })
    expect(first.warnings).toEqual([REFUSED_CLICK_WARNING])
    const second = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#row", position: { x: 9, y: 10 } },
      onMainPage: true,
      position: null,
    })
    expect(second.steps[0]?.config).toMatchObject({ action: "needs-review", reason: CLICK_POSITION_REASON })
    expect(second.warnings).toEqual([])
    const measuredOnly = converter().apply({
      kind: "added",
      action: { name: "click", selector: "#row" },
      onMainPage: true,
      position: measured,
    })
    expect(measuredOnly.steps[0]?.config).toMatchObject({ position: measured })
    expect(measuredOnly.warnings).toEqual([])
  })

  it("records an image-map click as needs-review with its safe locator and warns once", () => {
    const recording = converter()
    const first = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#map-area" },
      onMainPage: true,
      isImageMap: true,
    })
    expect(first).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "image-map", locator: { kind: "css", value: "#map-area" } },
        },
      ],
      warnings: ["Clicks on an image map area are not supported by browser steps yet, so this click needs review."],
      disposition: "gap",
    })
    const second = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#other-area" },
      onMainPage: true,
      isImageMap: true,
    })
    expect(second.steps[0]?.config).toMatchObject({ action: "needs-review", reason: "image-map" })
    expect(second.warnings).toEqual([])
  })

  it("records a fill after a refused-click needs-review gap as its own step", () => {
    const recording = converter()
    const gap = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#row", position: { x: 7, y: 8 } },
      onMainPage: true,
      position: null,
    })
    expect(gap.steps).toEqual([
      { stepId: "step-1", config: { action: "needs-review", reason: CLICK_POSITION_REASON, locator } },
    ])
    const fill = recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#row", text: "typed" },
      onMainPage: true,
    })
    expect(fill).toEqual({
      steps: [{ stepId: "step-2", config: { action: "fill", locator, value: "typed" } }],
      warnings: [],
      disposition: "step",
    })
  })

  it("records a fill after an image-map needs-review gap as its own step", () => {
    const recording = converter()
    const gap = recording.apply({
      kind: "added",
      action: { name: "click", selector: "#area" },
      onMainPage: true,
      isImageMap: true,
    })
    expect(gap.steps).toEqual([
      {
        stepId: "step-1",
        config: { action: "needs-review", reason: "image-map", locator: { kind: "css", value: "#area" } },
      },
    ])
    const fill = recording.apply({
      kind: "added",
      action: { name: "fill", selector: "#area", text: "typed" },
      onMainPage: true,
    })
    expect(fill).toEqual({
      steps: [
        {
          stepId: "step-2",
          config: { action: "fill", locator: { kind: "css", value: "#area" }, value: "typed" },
        },
      ],
      warnings: [],
      disposition: "step",
    })
  })

  it("omits the locator on needs-review steps whose selector shows a secret or is too long", () => {
    const values: RecordingValues = { env: {}, secrets: { TOKEN: "tok-123456" } }
    const secret = converter(values).apply({
      kind: "added",
      action: { name: "click", selector: 'internal:text="Key tok-123456"i', position: { x: 7, y: 8 } },
      onMainPage: true,
      position: null,
    })
    expect(secret.steps).toEqual([
      { stepId: "step-1", config: { action: "needs-review", reason: CLICK_POSITION_REASON } },
    ])
    expect(JSON.stringify(secret)).not.toContain("tok-123456")
    const longSelector = `#x${"a".repeat(2_050)}`
    const long = converter().apply({
      kind: "added",
      action: { name: "click", selector: longSelector, position: { x: 7, y: 8 }, target: null },
      onMainPage: true,
      position: null,
    })
    expect(long.steps).toEqual([
      { stepId: "step-1", config: { action: "needs-review", reason: CLICK_POSITION_REASON } },
    ])
    expect(JSON.stringify(long)).not.toContain("aaaa")
    const upload = converter(values).apply({
      kind: "added",
      action: { name: "fill", selector: 'internal:text="Key tok-123456"i', text: "C:\\fakepath\\secret.txt" },
      onMainPage: true,
    })
    expect(upload.steps).toEqual([
      { stepId: "step-1", config: { action: "needs-review", reason: "upload" } },
    ])
    expect(JSON.stringify(upload)).not.toContain("tok-123456")
    const unsupported = converter(values).apply({
      kind: "added",
      action: { name: "assertChecked", selector: 'internal:text="Key tok-123456"i' },
      onMainPage: true,
    })
    expect(unsupported.steps).toEqual([
      { stepId: "step-1", config: { action: "needs-review", reason: "unsupported-check" } },
    ])
    expect(JSON.stringify(unsupported)).not.toContain("tok-123456")
    const map = converter(values).apply({
      kind: "added",
      action: { name: "click", selector: 'internal:text="Key tok-123456"i' },
      onMainPage: true,
      isImageMap: true,
    })
    expect(map.steps).toEqual([
      { stepId: "step-1", config: { action: "needs-review", reason: "image-map" } },
    ])
    expect(JSON.stringify(map)).not.toContain("tok-123456")
  })
})

describe("RecordingConverter stable locator gaps", () => {
  it("saves a click with no in-page target as an ambiguous-target gap, not a runnable click", () => {
    const output = converter().apply({
      kind: "added",
      action: {
        name: "click",
        selector: 'internal:role=button[name="Save"i]',
        target: null,
        hint: { kind: "role", role: "button", name: "Save", exact: true },
      },
      onMainPage: true,
    })
    expect(output).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: {
            action: "needs-review",
            reason: "ambiguous-target",
            locator: { kind: "role", role: "button", name: "Save", exact: true },
          },
        },
      ],
      warnings: [
        "APIWeave could not tell an element apart from others on the page, so that action was saved as a Needs review step. Re-pick the element before running.",
      ],
      disposition: "gap",
    })
  })

  it("ends a held-back fill with no in-page target as an ambiguous-target gap under its own step", () => {
    const recording = converter({ env: {}, secrets: { API_KEY: "sk-live-abcdef" } })
    expect(
      recording.apply({
        kind: "added",
        action: {
          name: "fill",
          selector: 'internal:role=textbox[name="Token"i]',
          text: "sk-live",
          target: null,
          hint: { kind: "role", role: "textbox", name: "Token", exact: true },
        },
        onMainPage: true,
      }).steps,
    ).toEqual([])
    expect(recording.finish()).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: {
            action: "needs-review",
            reason: "ambiguous-target",
            locator: { kind: "role", role: "textbox", name: "Token", exact: true },
          },
        },
      ],
      warnings: [
        "APIWeave could not tell an element apart from others on the page, so that action was saved as a Needs review step. Re-pick the element before running.",
      ],
      disposition: "gap",
    })
  })

  it("keeps the frame when the in-page target is relative to its own frame", () => {
    const selector = 'iframe[title="embedded"] >> internal:control=enter-frame >> internal:role=button[name="Inside frame"i]'
    const output = converter().apply({
      kind: "added",
      action: {
        name: "click",
        selector,
        target: { kind: "role", role: "button", name: "Inside frame", exact: true },
      },
      onMainPage: true,
    })
    expect(output.steps[0]?.config).toEqual({
      action: "click",
      locator: {
        kind: "role",
        role: "button",
        name: "Inside frame",
        exact: true,
        frame: 'iframe[title="embedded"]',
      },
    })
  })

  it("saves a gap for a nested frame instead of a runnable locator", () => {
    const selector = "iframe >> internal:control=enter-frame >> iframe >> internal:control=enter-frame >> button"
    const output = converter().apply({
      kind: "added",
      action: {
        name: "click",
        selector,
        target: { kind: "role", role: "button", exact: true },
        hint: { kind: "role", role: "button", exact: true },
      },
      onMainPage: true,
    })
    expect(output.steps[0]?.config).toEqual({
      action: "needs-review",
      reason: "ambiguous-target",
      locator: { kind: "role", role: "button", exact: true },
    })
  })

  it("reports a missing target on a pick as ambiguous", () => {
    expect(locatorFromPick('internal:role=button[name="Save"i]', null, NO_VALUES)).toEqual({ kind: "ambiguous" })
  })
})

describe("RecordingConverter page-level presses", () => {
  const textSelector = 'internal:text="Order review record"i'
  const textLocator = { kind: "text", value: "Order review record" } as const

  it("drops the locator of a page-level press for a text selector and literal body", () => {
    for (const selector of [textSelector, "body", "html"]) {
      const recording = converter()
      const output = recording.apply({
        kind: "added",
        action: { name: "press", key: "Escape", selector },
        onMainPage: true,
        pageLevel: true,
      })
      expect(output).toEqual({
        steps: [{ stepId: "step-1", config: { action: "press", key: "Escape" } }],
        warnings: [],
        disposition: "step",
      })
      expect(JSON.stringify(output)).not.toContain("Order review")
    }
  })

  it("keeps the locator when pageLevel is false or absent", () => {
    const action = { name: "press", key: "Escape", selector: textSelector } as const
    expect(
      converter().apply({ kind: "added", action, onMainPage: true, pageLevel: false }).steps[0]?.config,
    ).toEqual({ action: "press", key: "Escape", locator: textLocator })
    expect(converter().apply({ kind: "added", action, onMainPage: true }).steps[0]?.config).toEqual({
      action: "press",
      key: "Escape",
      locator: textLocator,
    })
    expect(
      converter().apply({
        kind: "added",
        action: { name: "press", key: "Escape", selector: "body" },
        onMainPage: true,
      }).steps[0]?.config,
    ).toEqual({ action: "press", key: "Escape", locator: { kind: "css", value: "body" } })
  })

  it("keeps modifiers on a press without a pageLevel answer", () => {
    const [step] = converter().apply({
      kind: "added",
      action: { name: "press", key: "a", selector: "body", modifiers: 2 },
      onMainPage: true,
    }).steps
    expect(step?.config).toEqual({
      action: "press",
      key: "ControlOrMeta+a",
      locator: { kind: "css", value: "body" },
    })
  })

  it("drops a role selector's locator when pageLevel is true", () => {
    const recording = converter()
    const output = recording.apply({
      kind: "added",
      action: { name: "press", key: "Enter", selector: 'internal:role=textbox[name="Query"i]' },
      onMainPage: true,
      pageLevel: true,
    })
    expect(output).toEqual({
      steps: [{ stepId: "step-1", config: { action: "press", key: "Enter" } }],
      warnings: [],
      disposition: "step",
    })
  })

  it("still applies a dialog field to a page-level press", () => {
    const recording = converter()
    const [press] = recording.apply({
      kind: "added",
      action: { name: "press", key: "Enter", selector: "body" },
      onMainPage: true,
      pageLevel: true,
    }).steps
    const output = recording.signal("dialog", true, true)
    expect(output.warnings).toHaveLength(1)
    expect(output.steps).toEqual([
      { stepId: press?.stepId, config: { action: "press", key: "Enter", dialog: "accept" } },
    ])
  })

  it("keeps pageLevel across updates of the same press and treats a later false as authoritative", () => {
    const recording = converter()
    const action = { name: "press", key: "Escape", selector: textSelector }
    const [added] = recording.apply({ kind: "added", action, onMainPage: true, pageLevel: true }).steps
    expect(added?.config).toEqual({ action: "press", key: "Escape" })

    const [updated] = recording.apply({
      kind: "updated",
      action: { ...action, key: "Tab" },
      onMainPage: true,
    }).steps
    expect(updated?.stepId).toBe(added?.stepId)
    expect(updated?.config).toEqual({ action: "press", key: "Tab" })

    const [cleared] = recording.apply({ kind: "updated", action, onMainPage: true, pageLevel: false }).steps
    expect(cleared?.stepId).toBe(added?.stepId)
    expect(cleared?.config).toEqual({ action: "press", key: "Escape", locator: textLocator })
  })

  it("does not drop a page-level press because its dropped selector would show a secret", () => {
    const recording = converter({ env: {}, secrets: { TOKEN: "tok-123456" } })
    const output = recording.apply({
      kind: "added",
      action: { name: "press", key: "Escape", selector: 'internal:text="Key tok-123456"i' },
      onMainPage: true,
      pageLevel: true,
    })
    expect(output).toEqual({
      steps: [{ stepId: "step-1", config: { action: "press", key: "Escape" } }],
      warnings: [],
      disposition: "step",
    })
  })
})

describe("RecordingConverter dispositions", () => {
  const EMPTY_DISPOSITIONS: ReadonlySet<EventDisposition> = new Set(["noise", "merged", "secret", "withheld"])
  const SECRET_VALUES: RecordingValues = { env: {}, secrets: { TOKEN: "tok-123456" } }
  const action = (event: RecorderEvent): ConverterOutput => converter().apply(event)

  const events: readonly { readonly name: string; readonly run: () => ConverterOutput }[] = [
    {
      name: "the first main-page openPage is noise",
      run: () => action({ kind: "added", action: { name: "openPage" }, onMainPage: true }),
    },
    {
      name: "a closePage is noise",
      run: () => action({ kind: "added", action: { name: "closePage" }, onMainPage: true }),
    },
    {
      name: "a click with clickCount 0 is noise",
      run: () => action({ kind: "added", action: { name: "click", selector: "#row", clickCount: 0 }, onMainPage: true }),
    },
    {
      name: "a noise disposition from the recorder is noise",
      run: () => converter().noise(),
    },
    {
      name: "an unchanged re-send is merged",
      run: () => {
        const recording = converter()
        recording.apply({ kind: "added", action: { name: "click", selector: "#row" }, onMainPage: true })
        return recording.apply({ kind: "updated", action: { name: "click", selector: "#row" }, onMainPage: true })
      },
    },
    {
      name: "an upload update is merged",
      run: () =>
        action({
          kind: "updated",
          action: { name: "fill", selector: "#upload", text: "C:\\fakepath\\report.pdf" },
          onMainPage: true,
        }),
    },
    {
      name: "a popup follow-up is merged",
      run: () => {
        const recording = converter()
        recording.apply({ kind: "added", action: { name: "openPage" }, onMainPage: false, popupId: "popup-1" })
        return recording.apply({ kind: "added", action: { name: "click", selector: "#x" }, onMainPage: false, popupId: "popup-1" })
      },
    },
    {
      name: "a selector showing a secret is a secret skip",
      run: () => converter(SECRET_VALUES).apply({
        kind: "added",
        action: { name: "click", selector: 'internal:text="Key tok-123456"i' },
        onMainPage: true,
      }),
    },
    {
      name: "an address showing a secret is a secret skip",
      run: () => converter(SECRET_VALUES).apply({
        kind: "added",
        action: { name: "navigate", url: "https://app.test/?t=tok-123456" },
        onMainPage: true,
      }),
    },
    {
      name: "a check of a password is a secret skip",
      run: () => converter().apply({
        kind: "added",
        action: { name: "assertValue", selector: "#pw", value: "hunter22" },
        onMainPage: true,
        isPassword: true,
      }),
    },
    {
      name: "a fill ending in the start of a secret is withheld",
      run: () => converter(SECRET_VALUES).apply({
        kind: "added",
        action: { name: "fill", selector: "#token", text: "tok-1" },
        onMainPage: true,
      }),
    },
    {
      name: "a click is a step",
      run: () => action({ kind: "added", action: { name: "click", selector: "#save" }, onMainPage: true }),
    },
    {
      name: "an unsupported action is a gap",
      run: () => action({ kind: "added", action: { name: "drag", selector: "#item" }, onMainPage: true }),
    },
    {
      name: "a malformed action failure is a gap",
      run: () => converter().processingError("added"),
    },
  ]

  it.each(events)("$name reports a disposition consistent with its steps", ({ run }) => {
    const output = run()
    if (output.steps.length === 0) {
      expect(EMPTY_DISPOSITIONS.has(output.disposition)).toBe(true)
    } else {
      expect(["step", "gap"]).toContain(output.disposition)
    }
  })

  it("records a processing-error gap for an added event, then reuses its step for an update and merges later updates", () => {
    const recording = converter()
    const added = recording.processingError("added")
    expect(added).toEqual({
      steps: [{ stepId: "step-1", config: { action: "needs-review", reason: "processing-error" } }],
      warnings: [PROCESSING_ERROR_WARNING],
      disposition: "gap",
    })
    const fill: RecorderEvent["action"] = {
      name: "fill",
      selector: "#field",
      text: "seen",
      target: { kind: "css", value: "#field" },
    }
    const updated = recording.processingError("updated", fill)
    expect(updated).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: {
            action: "needs-review",
            reason: "processing-error",
            locator: { kind: "css", value: "#field" },
          },
        },
      ],
      warnings: [],
      disposition: "gap",
    })
    // The failed state kept the action: the typed value is never dropped from avoidedTexts.
    expect(recording.typedValues()).toEqual(["seen"])
    const later = recording.apply({ kind: "updated", action: { ...fill, text: "more" }, onMainPage: true })
    expect(later).toEqual({ steps: [], warnings: [], disposition: "merged" })
    expect(recording.typedValues()).toEqual(["more"])
  })

  it("records a missing-field action as a processing-error gap without a locator", () => {
    const output = action({ kind: "added", action: { name: "click" }, onMainPage: true })
    expect(output).toEqual({
      steps: [{ stepId: "step-1", config: { action: "needs-review", reason: "processing-error" } }],
      warnings: [PROCESSING_ERROR_WARNING],
      disposition: "gap",
    })
  })

  it("records an unsupported upload gap without keeping any file name in the step", () => {
    const recording = converter()
    const classified = classifyRecorderAction({
      name: "setInputFiles",
      selector: "#upload",
      files: ["/tmp/report.pdf", "C:\\Users\\ada\\photo.png"],
    })
    if (classified.kind !== "unsupported") throw new Error("expected an unsupported upload")
    const output = recording.unsupported(classified)
    expect(output).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "upload" },
        },
      ],
      warnings: [UPLOAD_WARNING],
      disposition: "gap",
    })
    expect(JSON.stringify(output.steps)).not.toContain("report.pdf")
    expect(JSON.stringify(output.steps)).not.toContain("photo.png")
    expect(recording.avoidedTexts()).toEqual(["report.pdf", "photo.png"])
  })

  it("records unsupported actions with a safe locator and their warning, and unsupported checks with their warning", () => {
    const drag = classifyRecorderAction({ name: "drag", selector: "#item", sourceX: 1 })
    if (drag.kind !== "unsupported") throw new Error("expected an unsupported action")
    const unsupported = converter().unsupported(drag)
    expect(unsupported).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "unsupported-action" },
        },
      ],
      warnings: [UNSUPPORTED_ACTION_WARNING],
      disposition: "gap",
    })
    expect(JSON.stringify(unsupported.warnings)).not.toContain("drag")
    expect(JSON.stringify(unsupported.warnings)).not.toContain("#item")
    const check = classifyRecorderAction({ name: "assertChecked", selector: "#terms" })
    if (check.kind !== "unsupported") throw new Error("expected an unsupported check")
    expect(converter().unsupported(check)).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "unsupported-check" },
        },
      ],
      warnings: [
        "Checks of a checkbox's state and of an ARIA snapshot are not supported by browser steps yet, so this one was not recorded. Use a visibility, text or value check instead.",
      ],
      disposition: "gap",
    })
  })

  it("records a classified click count above 3 as an unsupported-action gap with its warning", () => {
    const classified = classifyRecorderAction({ name: "click", selector: "#b", clickCount: 4 })
    expect(classified).toEqual({
      kind: "unsupported",
      reason: "unsupported-action",
      action: { name: "click", selector: "#b" },
    })
    if (classified.kind !== "unsupported") throw new Error("expected an unsupported click")
    expect(converter().unsupported(classified)).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: { action: "needs-review", reason: "unsupported-action" },
        },
      ],
      warnings: [UNSUPPORTED_ACTION_WARNING],
      disposition: "gap",
    })
  })

  it("keeps the current step when a signal fails, so a later update still belongs to the fill", () => {
    const recording = converter()
    const fill: RecorderEvent["action"] = { name: "fill", selector: "#q", text: "a" }
    const [first] = recording.apply({ kind: "added", action: fill, onMainPage: true }).steps
    const gap = recording.signalProcessingError()
    expect(gap).toEqual({
      steps: [{ stepId: "step-2", config: { action: "needs-review", reason: "processing-error" } }],
      warnings: [PROCESSING_ERROR_WARNING],
      disposition: "gap",
    })
    const updated = recording.apply({ kind: "updated", action: { ...fill, text: "ab" }, onMainPage: true })
    expect(updated).toEqual({
      steps: [{ stepId: first?.stepId, config: { action: "fill", locator: { kind: "css", value: "#q" }, value: "ab" } }],
      warnings: [],
      disposition: "step",
    })
    expect(updated.steps[0]?.stepId).not.toBe(gap.steps[0]?.stepId)
  })

  it("subsumes an unsupported popup action into the popup gap, once per popup page", () => {
    const drag = classifyRecorderAction({ name: "drag", selector: "#item" })
    if (drag.kind !== "unsupported") throw new Error("expected an unsupported action")
    const recording = converter()
    expect(recording.unsupported(drag, "popup-1")).toEqual({
      steps: [{ stepId: "step-1", config: { action: "needs-review", reason: "popup" } }],
      warnings: ["The page opened a popup or a new tab. Browser steps drive one page, so nothing done there was recorded."],
      disposition: "gap",
    })
    expect(recording.unsupported(drag, "popup-1")).toEqual({ steps: [], warnings: [], disposition: "merged" })
    expect(recording.unsupported(drag)).toEqual({
      steps: [
        {
          stepId: "step-2",
          config: { action: "needs-review", reason: "unsupported-action" },
        },
      ],
      warnings: [UNSUPPORTED_ACTION_WARNING],
      disposition: "gap",
    })
  })

  it("warns once per recording for unsupported actions from either converter.unsupported or an empty select", () => {
    const drag = classifyRecorderAction({ name: "drag", selector: "#item" })
    if (drag.kind !== "unsupported") throw new Error("expected an unsupported action")
    const recording = converter()
    expect(recording.unsupported(drag).warnings).toEqual([UNSUPPORTED_ACTION_WARNING])
    const emptySelect = recording.apply({
      kind: "added",
      action: { name: "select", selector: "#plan", options: [] },
      onMainPage: true,
    })
    expect(emptySelect).toEqual({
      steps: [
        {
          stepId: "step-2",
          config: { action: "needs-review", reason: "unsupported-action", locator: { kind: "css", value: "#plan" } },
        },
      ],
      warnings: [],
      disposition: "gap",
    })

    const other = converter()
    const firstSelect = other.apply({
      kind: "added",
      action: { name: "select", selector: "#plan", options: [] },
      onMainPage: true,
    })
    expect(firstSelect.warnings).toEqual([UNSUPPORTED_ACTION_WARNING])
    expect(
      other.apply({ kind: "added", action: { name: "select", selector: "#other", options: [] }, onMainPage: true }).warnings,
    ).toEqual([])
    expect(other.unsupported(drag).warnings).toEqual([])
  })

  it("keeps an unsupported popup upload's basename in avoidedTexts without leaking it", () => {
    const upload = classifyRecorderAction({
      name: "setInputFiles",
      selector: "#file",
      files: ["C:\\Users\\ada\\private-note.pdf"],
    })
    if (upload.kind !== "unsupported") throw new Error("expected an unsupported upload")
    const recording = converter()
    const output = recording.unsupported(upload, "popup-1")
    expect(output).toEqual({
      steps: [{ stepId: "step-1", config: { action: "needs-review", reason: "popup" } }],
      warnings: ["The page opened a popup or a new tab. Browser steps drive one page, so nothing done there was recorded."],
      disposition: "gap",
    })
    expect(recording.typedValues()).toEqual([])
    expect(recording.avoidedTexts()).toEqual(["private-note.pdf"])
    const transcript = JSON.stringify(output)
    expect(transcript).not.toContain("private-note.pdf")
    expect(transcript).not.toContain("fakepath")
  })

  it("keeps a popup fake-path fill's basename in avoidedTexts without leaking it", () => {
    const recording = converter()
    const output = recording.apply({
      kind: "added",
      action: { name: "fill", selector: 'internal:role=button[name="Choose File"i]', text: "C:\\fakepath\\private-note.pdf" },
      onMainPage: false,
      popupId: "popup-1",
    })
    expect(output).toEqual({
      steps: [{ stepId: "step-1", config: { action: "needs-review", reason: "popup" } }],
      warnings: ["The page opened a popup or a new tab. Browser steps drive one page, so nothing done there was recorded."],
      disposition: "gap",
    })
    expect(recording.typedValues()).toEqual([])
    expect(recording.avoidedTexts()).toEqual(["private-note.pdf"])
    const transcript = JSON.stringify(output)
    expect(transcript).not.toContain("private-note.pdf")
    expect(transcript).not.toContain("fakepath")
  })

  it("keeps a failed main-page fake-path fill's basename in avoidedTexts without saving the full path", () => {
    const recording = converter()
    const output = recording.processingError("added", {
      name: "fill",
      selector: 'internal:role=button[name="Choose File"i]',
      text: "C:\\fakepath\\private-note.pdf",
    })
    expect(output).toEqual({
      steps: [
        {
          stepId: "step-1",
          config: {
            action: "needs-review",
            reason: "processing-error",
          },
        },
      ],
      warnings: [PROCESSING_ERROR_WARNING],
      disposition: "gap",
    })
    expect(recording.typedValues()).toEqual([])
    expect(recording.avoidedTexts()).toEqual(["private-note.pdf"])
    const transcript = JSON.stringify(output)
    expect(transcript).not.toContain("private-note.pdf")
    expect(transcript).not.toContain("fakepath")
  })
})

describe("RecordingConverter end gaps", () => {
  const deliveryWarning =
    "The recording ended before APIWeave could confirm every action was captured, so a Needs review step marks the end. Compare the steps with what you did, then delete it or re-record from it."
  const inputWarning = "You acted before the recorder was ready, so that action may be missing. A Needs review step marks where."

  it("emits one locator-less delivery-unproven gap and warning once, then nothing", () => {
    const recording = converter()
    expect(recording.apply({ kind: "added", action: { name: "click", selector: "#go" }, onMainPage: true }).steps).toHaveLength(1)
    const first = recording.deliveryUnproven()
    expect(first).toEqual({
      steps: [{ stepId: "step-2", config: { action: "needs-review", reason: "delivery-unproven" } }],
      warnings: [deliveryWarning],
      disposition: "gap",
    })
    expect(BrowserNodeDataSchema.safeParse(first.steps[0]?.config).success).toBe(true)
    expect(recording.deliveryUnproven()).toEqual({ steps: [], warnings: [], disposition: "noise" })
  })

  it("emits a fresh locator-less input-before-recorder gap per event and its warning once", () => {
    const recording = converter()
    const first = recording.inputBeforeRecorder()
    expect(first).toEqual({
      steps: [{ stepId: "step-1", config: { action: "needs-review", reason: "input-before-recorder" } }],
      warnings: [inputWarning],
      disposition: "gap",
    })
    recording.apply({ kind: "added", action: { name: "click", selector: "#go" }, onMainPage: true })
    const second = recording.inputBeforeRecorder()
    expect(second).toEqual({
      steps: [{ stepId: "step-3", config: { action: "needs-review", reason: "input-before-recorder" } }],
      warnings: [],
      disposition: "gap",
    })
    expect(BrowserNodeDataSchema.safeParse(second.steps[0]?.config).success).toBe(true)
  })
})

describe("templateCheck", () => {
  const values: RecordingValues = { env: { TEST_EMAIL: "ada@acme.test", SHORT: "ab" }, secrets: { TOKEN: "tok-123456", PIN: "12" } }

  it.each([
    ["ada@acme.test", "{{env.TEST_EMAIL}}"],
    ["ab", "ab"],
    ["Welcome ada@acme.test", "Welcome ada@acme.test"],
    ["order 12", "order 12"],
    ["", ""],
  ])("%j → %j", (text, expected) => {
    expect(templateCheck(text, values)).toBe(expected)
  })

  it.each(["tok-123456", "12", "key tok-123456"])("refuses %j", (text) => {
    expect(templateCheck(text, values)).toBeNull()
  })
})

describe("templateFill", () => {
  const values: RecordingValues = {
    env: { TEST_EMAIL: "ada@acme.test", SHORT: "ab" },
    secrets: { TEST_PASSWORD: "fixture-pass-2468", PIN: "12" },
  }

  it.each([
    ["ada@acme.test", false, "{{env.TEST_EMAIL}}"],
    ["fixture-pass-2468", false, "{{secrets.TEST_PASSWORD}}"],
    ["fixture-pass-2468", true, "{{secrets.TEST_PASSWORD}}"],
    // A short secret is still matched when it is the whole value…
    ["12", false, "{{secrets.PIN}}"],
    // …but never replaced inside other text, the way a run never masks it.
    ["order 12", false, "order 12"],
    ["pass: fixture-pass-2468!", false, "pass: {{secrets.TEST_PASSWORD}}!"],
    ["", true, ""],
    ["hello", false, "hello"],
  ])("%j (password %s) → %j", (text, password, expected) => {
    expect(templateFill(text, values, password)).toEqual({ kind: "value", value: expected })
  })

  it("marks a password that is no secret as unset, and a secret's start as withheld", () => {
    expect(templateFill("hunter22", values, true)).toEqual({ kind: "unset" })
    expect(templateFill("fixture-p", values, false)).toEqual({ kind: "withheld" })
    // Three characters is below what a run masks: sent as typed.
    expect(templateFill("fix", values, false)).toEqual({ kind: "value", value: "fix" })
  })
})

describe("templateUrl", () => {
  const values: RecordingValues = {
    env: { BASE_URL: "http://127.0.0.1:4777", API_URL: "http://127.0.0.1:4777/api", NAME: "http" },
    secrets: { TOKEN: "tok-123456" },
  }

  it.each([
    ["http://127.0.0.1:4777/login", "{{env.BASE_URL}}/login"],
    ["http://127.0.0.1:4777", "{{env.BASE_URL}}"],
    ["http://127.0.0.1:4777/api/users", "{{env.API_URL}}/users"],
    ["http://127.0.0.1:47770/", "http://127.0.0.1:47770/"],
    ["https://elsewhere.test/", "https://elsewhere.test/"],
  ])("%s → %s", (url, expected) => {
    expect(templateUrl(url, values)).toBe(expected)
  })

  it("keeps the workflow variable the start address used", () => {
    expect(templateUrl("https://shop.test/cart", { ...values, addressVariables: { site: "https://shop.test" } })).toBe("{{variables.site}}/cart")
  })

  it("refuses an address that contains a secret", () => {
    expect(templateUrl("http://127.0.0.1:4777/?t=tok-123456", values)).toBeNull()
  })
})

describe("recorded text with braces needs review", () => {
  const values: RecordingValues = { env: { TOKEN: "abcd1234" }, secrets: { API_KEY: "sk-live-123456789" } }
  const TEXT = "{{secrets.API_KEY}}"
  const FIELD = 'internal:label="Note"i'
  type Action = RecorderEvent["action"]
  const record = (action: Action, recording = converter(values), kind: RecorderEvent["kind"] = "added") =>
    recording.apply({ kind, action, onMainPage: true }).steps
  const expectReview = (steps: readonly RecordedBrowserStep[]): void => {
    expect(steps.map((step) => step.config)).toMatchObject([{ action: "needs-review" }])
    expect(JSON.stringify(steps)).not.toContain("{{")
  }

  it.each<[string, Action]>([
    ["fill", { name: "fill", selector: FIELD, text: `see ${TEXT}` }],
    ["address", { name: "navigate", url: `${BASE}/?next={{env.TOKEN}}` }],
    ["check of a text", { name: "assertText", selector: FIELD, text: TEXT, substring: true }],
    ["check of a value", { name: "assertValue", selector: FIELD, value: TEXT }],
    ["select", { name: "select", selector: FIELD, options: ["one", TEXT] }],
  ])("in a %s", (_, action) => {
    expectReview(record(action))
  })

  const row: BrowserLocator = { kind: "role", role: "listitem" }
  it.each<[string, BrowserLocator, string?]>([
    ["name", { kind: "role", role: "button", name: TEXT }],
    ["value", { kind: "text", value: TEXT }],
    ["hasText", { ...row, hasText: TEXT }],
    ["within", { kind: "role", role: "button", within: { ...row, hasText: TEXT } }],
    ["has", { ...row, has: [{ text: TEXT }] }],
    ["under", { kind: "role", role: "button", under: TEXT }],
    ["frame", { kind: "role", role: "button" }, 'iframe[title="{{env.TOKEN}}"] >> internal:control=enter-frame >> button'],
  ])("in a locator's %s, which is then not kept", (_, target, selector = "button") => {
    expectReview(record({ name: "click", selector, target, hint: target }))
    expect(locatorFromPick(selector, target, values)).toEqual({ kind: "ambiguous" })
  })

  it("replaces the step when a later update brings the braces", () => {
    const recording = converter(values)
    const [first] = record({ name: "fill", selector: FIELD, text: "hello" }, recording)
    const after = record({ name: "fill", selector: FIELD, text: `hello ${TEXT}` }, recording, "updated")
    expectReview(after)
    expect(after[0]?.stepId).toBe(first?.stepId)
  })

  it("leaves a check of its own out", () => {
    expect(outcomeCheck(outcomePage(heading("Step 1")), outcomePage(heading(TEXT)), [], values)).toBeNull()
    expect(outcomeCheck(outcomePage(), { path: `/${TEXT}`, landmarks: [] }, [], values)).toBeNull()
  })

  it("still gives a password with braces a placeholder of its own", () => {
    const recording = converter(values)
    const steps = recording.apply({ kind: "added", action: { name: "fill", selector: FIELD, text: "pa{{ss}}word" }, onMainPage: true, isPassword: true }).steps
    expect(steps.map((step) => step.config)).toMatchObject([{ action: "fill", value: "{{secrets.UNSET_PASSWORD_1}}" }])
  })
})
