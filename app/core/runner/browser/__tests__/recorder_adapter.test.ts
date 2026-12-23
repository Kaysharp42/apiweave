import { describe, expect, it } from "vitest"
import {
  classifyRecorderAction,
  classifyRecorderSignal,
  readRawText,
  RecorderSignalSchema,
  type RawActionClass,
} from "../recorder_adapter"

describe("classifyRecorderAction", () => {
  it("accepts navigate and keeps only its url", () => {
    expect(
      classifyRecorderAction({
        name: "navigate",
        url: "https://app.test/",
        ariaSnapshot: "- document",
        signals: [{ name: "navigation", url: "https://app.test/" }],
        preconditionSelector: "#main",
      }),
    ).toStrictEqual({ kind: "action", action: { name: "navigate", url: "https://app.test/" } })
  })

  it("accepts a plain click", () => {
    expect(classifyRecorderAction({ name: "click", selector: "#btn" })).toStrictEqual({
      kind: "action",
      action: { name: "click", selector: "#btn" },
    })
  })

  it("keeps a valid scrollTo and drops a bad one without losing the action", () => {
    expect(classifyRecorderAction({ name: "click", selector: "#btn", scrollTo: 0.37 })).toStrictEqual({
      kind: "action",
      action: { name: "click", selector: "#btn", scrollTo: 0.37 },
    })
    for (const scrollTo of [2, -0.1, "0.5", Number.NaN]) {
      expect(classifyRecorderAction({ name: "click", selector: "#btn", scrollTo })).toStrictEqual({
        kind: "action",
        action: { name: "click", selector: "#btn" },
      })
    }
  })

  it("accepts a click with its button, modifier bitmask, count and raw point, stripping the rest", () => {
    const raw = {
      name: "click",
      selector: "#row",
      button: "right",
      modifiers: 6,
      clickCount: 2,
      position: { x: 12.5, y: 34, pageX: 1, pageY: 2 },
      ref: "e5",
      ariaSnapshot: '- gridcell "Secret hunter2"',
      signals: [],
      preconditionSelector: "#pre",
      extra: true,
    }
    const result = classifyRecorderAction(raw)
    expect(result).toStrictEqual({
      kind: "action",
      action: {
        name: "click",
        selector: "#row",
        button: "right",
        modifiers: 6,
        clickCount: 2,
        position: { x: 12.5, y: 34 },
      },
      ref: "e5",
    })
    if (result.kind !== "action") throw new Error("expected an action")
    expect(Object.keys(result.action).sort()).toEqual(["button", "clickCount", "modifiers", "name", "position", "selector"])
    expect(result.action).not.toHaveProperty("ariaSnapshot")
    expect(result.action).not.toHaveProperty("signals")
    expect(result.action).not.toHaveProperty("preconditionSelector")
    expect(result.action).not.toHaveProperty("ref")
  })

  it("accepts hover with its raw point and strips extra keys", () => {
    expect(
      classifyRecorderAction({ name: "hover", selector: "#menu", position: { x: 5, y: 6 }, ariaSnapshot: "snap" }),
    ).toStrictEqual({
      kind: "action",
      action: { name: "hover", selector: "#menu", position: { x: 5, y: 6 } },
    })
  })

  it("accepts fill, keeps ref out of the action, and drops ariaSnapshot", () => {
    const result = classifyRecorderAction({
      name: "fill",
      selector: "#pw",
      text: "hunter2",
      ref: "e5",
      ariaSnapshot: '- textbox "Password": hunter2',
      signals: [],
      preconditionSelector: "#form",
    })
    expect(result).toStrictEqual({
      kind: "action",
      action: { name: "fill", selector: "#pw", text: "hunter2" },
      ref: "e5",
    })
    if (result.kind !== "action") throw new Error("expected an action")
    expect(Object.keys(result.action).sort()).toEqual(["name", "selector", "text"])
    expect(JSON.stringify(result)).not.toContain("ariaSnapshot")
    expect(JSON.stringify(result)).not.toContain("preconditionSelector")
  })

  it("accepts a press without a selector, and one with selector and modifiers", () => {
    expect(classifyRecorderAction({ name: "press", key: "Enter", modifiers: 0 })).toStrictEqual({
      kind: "action",
      action: { name: "press", key: "Enter", modifiers: 0 },
    })
    expect(classifyRecorderAction({ name: "press", selector: "#input", key: "a", modifiers: 8 })).toStrictEqual({
      kind: "action",
      action: { name: "press", selector: "#input", key: "a", modifiers: 8 },
    })
  })

  it("accepts check and uncheck", () => {
    expect(classifyRecorderAction({ name: "check", selector: "#terms" })).toStrictEqual({
      kind: "action",
      action: { name: "check", selector: "#terms" },
    })
    expect(classifyRecorderAction({ name: "uncheck", selector: "#news" })).toStrictEqual({
      kind: "action",
      action: { name: "uncheck", selector: "#news" },
    })
  })

  it("accepts select with its option values", () => {
    expect(
      classifyRecorderAction({ name: "select", selector: "#size", options: ["s", "m"], ariaSnapshot: "x" }),
    ).toStrictEqual({
      kind: "action",
      action: { name: "select", selector: "#size", options: ["s", "m"] },
    })
  })

  it("accepts assertVisible, assertText with substring, and assertValue", () => {
    expect(classifyRecorderAction({ name: "assertVisible", selector: "#heading" })).toStrictEqual({
      kind: "action",
      action: { name: "assertVisible", selector: "#heading" },
    })
    expect(
      classifyRecorderAction({ name: "assertText", selector: "#m", text: "Hi", substring: true, ariaSnapshot: "x" }),
    ).toStrictEqual({
      kind: "action",
      action: { name: "assertText", selector: "#m", text: "Hi", substring: true },
    })
    expect(
      classifyRecorderAction({ name: "assertText", selector: "#m", text: "Hi", substring: false }),
    ).toStrictEqual({
      kind: "action",
      action: { name: "assertText", selector: "#m", text: "Hi", substring: false },
    })
    expect(classifyRecorderAction({ name: "assertValue", selector: "#q", value: "abc" })).toStrictEqual({
      kind: "action",
      action: { name: "assertValue", selector: "#q", value: "abc" },
    })
  })

  it("accepts openPage and strips its url", () => {
    const result = classifyRecorderAction({ name: "openPage", url: "https://app.test/" })
    expect(result).toStrictEqual({ kind: "action", action: { name: "openPage" } })
    if (result.kind !== "action") throw new Error("expected an action")
    expect(result.action).not.toHaveProperty("url")
  })

  it("classifies closePage and a click with clickCount 0 as noise", () => {
    expect(classifyRecorderAction({ name: "closePage" })).toStrictEqual({ kind: "noise" })
    expect(classifyRecorderAction({ name: "closePage", ariaSnapshot: "x" })).toStrictEqual({ kind: "noise" })
    expect(classifyRecorderAction({ name: "click", selector: "#btn", clickCount: 0 })).toStrictEqual({ kind: "noise" })
  })

  it("classifies setInputFiles as an upload gap with basenames only", () => {
    const result = classifyRecorderAction({
      name: "setInputFiles",
      selector: "#upload",
      files: ["/tmp/report.pdf", "C:\\Users\\ada\\photo.png", "plain.csv"],
      ariaSnapshot: '- button "Upload"',
    })
    expect(result).toStrictEqual({
      kind: "unsupported",
      reason: "upload",
      action: { name: "setInputFiles", selector: "#upload" },
      files: ["report.pdf", "photo.png", "plain.csv"],
    })
    expect(JSON.stringify(result)).not.toContain("tmp/")
    expect(JSON.stringify(result)).not.toContain("Users")
    expect(JSON.stringify(result)).not.toContain("ariaSnapshot")
  })

  it("classifies setInputFiles without files as upload with no files property", () => {
    const result = classifyRecorderAction({ name: "setInputFiles", selector: "#upload" })
    expect(result).toStrictEqual({
      kind: "unsupported",
      reason: "upload",
      action: { name: "setInputFiles", selector: "#upload" },
    })
    expect(result).not.toHaveProperty("files")
  })

  it("classifies assertChecked as an unsupported check and strips checked", () => {
    const result = classifyRecorderAction({ name: "assertChecked", selector: "#terms", checked: true, ariaSnapshot: "x" })
    expect(result).toStrictEqual({
      kind: "unsupported",
      reason: "unsupported-check",
      action: { name: "assertChecked", selector: "#terms" },
    })
    if (result.kind !== "unsupported") throw new Error("expected unsupported")
    expect(Object.keys(result.action).sort()).toEqual(["name", "selector"])
  })

  it("classifies assertSnapshot as an unsupported check and never keeps its password-like snapshot", () => {
    const result = classifyRecorderAction({
      name: "assertSnapshot",
      selector: "#pw",
      ariaSnapshot: '- textbox "Password": hunter2',
      ref: "e9",
    })
    expect(result).toStrictEqual({
      kind: "unsupported",
      reason: "unsupported-check",
      action: { name: "assertSnapshot", selector: "#pw" },
    })
    if (result.kind !== "unsupported") throw new Error("expected unsupported")
    expect(Object.keys(result.action).sort()).toEqual(["name", "selector"])
    expect(JSON.stringify(result)).not.toContain("hunter2")
    expect(JSON.stringify(result)).not.toContain("ariaSnapshot")
    expect(JSON.stringify(result)).not.toContain("textbox")
    expect(result).not.toHaveProperty("ref")
  })

  it.each([
    ["with a selector", { name: "drag", selector: "#item", sourcePosition: { x: 1, y: 2 }, targetPosition: { x: 3, y: 4 } }, "#item"],
    ["without a selector", { name: "drag", start: "#a", end: "#b" }, undefined],
    ["with a non-string selector", { name: "drag", selector: 42 }, undefined],
  ])("classifies an unknown string action name %s as unsupported-action keeping only selector", (_why, raw, selector) => {
    expect(classifyRecorderAction(raw)).toStrictEqual({
      kind: "unsupported",
      reason: "unsupported-action",
      action: selector === undefined ? { name: "drag" } : { name: "drag", selector },
    })
  })

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a number", 42],
    ["a string", "click"],
    ["an array", []],
    ["an empty object", {}],
    ["a non-string name", { name: 5 }],
    ["a click without a selector", { name: "click" }],
    ["a click with a non-string selector", { name: "click", selector: 7 }],
    ["a click with a string clickCount", { name: "click", selector: "#x", clickCount: "2" }],
    ["a click with a non-finite modifier", { name: "click", selector: "#x", modifiers: Number.NaN }],
    ["a navigate without a url", { name: "navigate" }],
    ["a navigate with a non-string url", { name: "navigate", url: 5 }],
    ["a fill without text", { name: "fill", selector: "#x" }],
    ["a fill with non-string text", { name: "fill", selector: "#x", text: 5 }],
    ["a press without a key", { name: "press" }],
    ["a press with a non-string key", { name: "press", key: 5 }],
    ["a check without a selector", { name: "check" }],
    ["an uncheck without a selector", { name: "uncheck" }],
    ["a select with a string options field", { name: "select", selector: "#s", options: "a" }],
    ["a select with a non-string option", { name: "select", selector: "#s", options: ["a", 2] }],
    ["an assertVisible without a selector", { name: "assertVisible" }],
    ["an assertText without text", { name: "assertText", selector: "#m" }],
    ["an assertText with a non-boolean substring", { name: "assertText", selector: "#m", text: "Hi", substring: "yes" }],
    ["an assertValue without value", { name: "assertValue", selector: "#q" }],
    ["a setInputFiles without a selector", { name: "setInputFiles" }],
    ["a setInputFiles with non-array files", { name: "setInputFiles", selector: "#u", files: "a.png" }],
    ["a setInputFiles with a non-string file", { name: "setInputFiles", selector: "#u", files: [1] }],
    ["an assertChecked without a selector", { name: "assertChecked" }],
    ["an assertSnapshot without a selector", { name: "assertSnapshot", ariaSnapshot: "x" }],
  ])("marks %s as malformed", (_why, raw) => {
    expect(classifyRecorderAction(raw)).toStrictEqual({ kind: "malformed" })
  })

  it.each([
    ["null", null],
    ["a number", 42],
    ["a string", "1,2"],
    ["an array", []],
    ["a missing x", { y: 2 }],
    ["a missing y", { x: 1 }],
    ["a non-finite x", { x: Number.NaN, y: 2 }],
    ["an infinite y", { x: 1, y: Number.POSITIVE_INFINITY }],
    ["a string coordinate", { x: "1", y: 2 }],
  ])("marks a click position that is %s as null without rejecting the action", (_why, position) => {
    expect(classifyRecorderAction({ name: "click", selector: "#x", position })).toStrictEqual({
      kind: "action",
      action: { name: "click", selector: "#x", position: null },
    })
  })

  it("marks a malformed hover position as null too", () => {
    expect(classifyRecorderAction({ name: "hover", selector: "#x", position: { x: "1", y: 2 } })).toStrictEqual({
      kind: "action",
      action: { name: "hover", selector: "#x", position: null },
    })
  })

  it("omits an absent or explicitly undefined position, and does not keep a position on other actions", () => {
    const absent = classifyRecorderAction({ name: "click", selector: "#x" })
    const undefinedPosition = classifyRecorderAction({ name: "click", selector: "#x", position: undefined })
    expect(absent).toStrictEqual({ kind: "action", action: { name: "click", selector: "#x" } })
    expect(undefinedPosition).toStrictEqual({ kind: "action", action: { name: "click", selector: "#x" } })
    if (absent.kind !== "action" || undefinedPosition.kind !== "action") throw new Error("expected an action")
    expect(Object.keys(absent.action)).not.toContain("position")
    expect(Object.keys(undefinedPosition.action)).not.toContain("position")
    expect(
      classifyRecorderAction({ name: "fill", selector: "#x", text: "a", position: { x: 1, y: 2 } }),
    ).toStrictEqual({
      kind: "action",
      action: { name: "fill", selector: "#x", text: "a" },
    })
  })

  it("does not copy undefined optional fields into the action", () => {
    const cases: unknown[] = [
      { name: "click", selector: "#x", button: undefined, modifiers: undefined, clickCount: undefined },
      { name: "press", selector: undefined, key: "Enter", modifiers: undefined },
      { name: "assertText", selector: "#m", text: "Hi", substring: undefined },
      { name: "setInputFiles", selector: "#u", files: undefined },
    ]
    for (const raw of cases) {
      const result: RawActionClass = classifyRecorderAction(raw)
      if (result.kind === "action" || result.kind === "unsupported") {
        for (const [key, value] of Object.entries(result.action)) {
          expect(value, `${result.action.name}.${key}`).not.toBeUndefined()
        }
      }
    }
  })
})

describe("classifyRecorderAction value bounds", () => {
  it.each(["left", "right", "middle"])("accepts click button %s", (button) => {
    expect(classifyRecorderAction({ name: "click", selector: "#x", button })).toStrictEqual({
      kind: "action",
      action: { name: "click", selector: "#x", button },
    })
  })

  it.each([0, 1, 2, 3])("accepts integer clickCount %i, keeping 0 as noise", (clickCount) => {
    const result = classifyRecorderAction({ name: "click", selector: "#x", clickCount })
    if (clickCount === 0) expect(result).toStrictEqual({ kind: "noise" })
    else {
      expect(result).toStrictEqual({
        kind: "action",
        action: { name: "click", selector: "#x", clickCount },
      })
    }
  })

  it.each([0, 1, 2, 6, 15])("accepts modifier bitmask %i on click and press", (modifiers) => {
    expect(classifyRecorderAction({ name: "click", selector: "#x", modifiers })).toStrictEqual({
      kind: "action",
      action: { name: "click", selector: "#x", modifiers },
    })
    expect(classifyRecorderAction({ name: "press", key: "Enter", modifiers })).toStrictEqual({
      kind: "action",
      action: { name: "press", key: "Enter", modifiers },
    })
  })

  it.each([
    ["button back", { name: "click", selector: "#x", button: "back" }],
    ["button forward", { name: "click", selector: "#x", button: "forward" }],
    ["button blank", { name: "click", selector: "#x", button: "" }],
    ["clickCount -1", { name: "click", selector: "#x", clickCount: -1 }],
    ["clickCount 1.5", { name: "click", selector: "#x", clickCount: 1.5 }],
    ["click modifiers -1", { name: "click", selector: "#x", modifiers: -1 }],
    ["click modifiers 16", { name: "click", selector: "#x", modifiers: 16 }],
    ["click modifiers 1.5", { name: "click", selector: "#x", modifiers: 1.5 }],
    ["press modifiers -1", { name: "press", key: "Enter", modifiers: -1 }],
    ["press modifiers 16", { name: "press", key: "Enter", modifiers: 16 }],
    ["press modifiers 1.5", { name: "press", key: "Enter", modifiers: 1.5 }],
    ["an empty press key", { name: "press", key: "" }],
    ["a whitespace-only press key", { name: "press", key: "   " }],
    ["an empty navigate url", { name: "navigate", url: "" }],
    ["a whitespace-only navigate url", { name: "navigate", url: "   " }],
  ])("marks %s as malformed", (_why, raw) => {
    expect(classifyRecorderAction(raw)).toStrictEqual({ kind: "malformed" })
  })

  it.each([4, 5])(
    "classifies clickCount %i as an unsupported-action click keeping only the selector",
    (clickCount) => {
      const result = classifyRecorderAction({
        name: "click",
        selector: "#x",
        clickCount,
        button: "right",
        modifiers: 1,
        position: { x: 1, y: 2 },
        ref: "e7",
        ariaSnapshot: "secret",
      })
      expect(result).toStrictEqual({
        kind: "unsupported",
        reason: "unsupported-action",
        action: { name: "click", selector: "#x" },
      })
      if (result.kind !== "unsupported") throw new Error("expected unsupported")
      expect(Object.keys(result.action).sort()).toEqual(["name", "selector"])
      expect(result).not.toHaveProperty("ref")
      expect(JSON.stringify(result)).not.toContain("secret")
    },
  )

  it.each([" ", "F13", "Unidentified", "MediaPlayPause", "Dead", "é"])(
    "preserves valid unusual press key %j",
    (key) => {
      expect(classifyRecorderAction({ name: "press", key })).toStrictEqual({
        kind: "action",
        action: { name: "press", key },
      })
    },
  )

  it.each(["about:blank", "data:text/html,<p>hi</p>", "file:///tmp/page.html"])(
    "preserves valid unusual navigate url %s",
    (url) => {
      expect(classifyRecorderAction({ name: "navigate", url })).toStrictEqual({
        kind: "action",
        action: { name: "navigate", url },
      })
    },
  )

  it("preserves empty text fields, empty option lists and malformed positions as null", () => {
    expect(classifyRecorderAction({ name: "fill", selector: "#x", text: "" })).toStrictEqual({
      kind: "action",
      action: { name: "fill", selector: "#x", text: "" },
    })
    expect(classifyRecorderAction({ name: "assertText", selector: "#x", text: "" })).toStrictEqual({
      kind: "action",
      action: { name: "assertText", selector: "#x", text: "" },
    })
    expect(classifyRecorderAction({ name: "assertValue", selector: "#x", value: "" })).toStrictEqual({
      kind: "action",
      action: { name: "assertValue", selector: "#x", value: "" },
    })
    expect(classifyRecorderAction({ name: "select", selector: "#x", options: [] })).toStrictEqual({
      kind: "action",
      action: { name: "select", selector: "#x", options: [] },
    })
    expect(classifyRecorderAction({ name: "click", selector: "#x", position: null })).toStrictEqual({
      kind: "action",
      action: { name: "click", selector: "#x", position: null },
    })
  })
})

describe("classifyRecorderSignal", () => {
  it("classifies dialog as a dialog and strips everything else", () => {
    expect(classifyRecorderSignal({ name: "dialog", dialogAlias: "1" })).toStrictEqual({ kind: "dialog" })
    expect(classifyRecorderSignal({ name: "dialog" })).toStrictEqual({ kind: "dialog" })
  })

  it.each([
    ["popup", { name: "popup", popupPageGuid: "p1" }],
    ["download", { name: "download", downloadAlias: "1" }],
    ["navigation", { name: "navigation", url: "https://app.test/" }],
  ])("classifies %s as noise", (_why, raw) => {
    expect(classifyRecorderSignal(raw)).toStrictEqual({ kind: "noise" })
  })

  it("classifies expect with its selector as known noise and strips the selector", () => {
    expect(classifyRecorderSignal({ name: "expect", selector: "#x" })).toStrictEqual({ kind: "noise" })
    expect(classifyRecorderSignal({ name: "expect" })).toStrictEqual({ kind: "noise" })
    const parsed = RecorderSignalSchema.safeParse({ name: "expect", selector: "#x" })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data).toStrictEqual({ name: "expect" })
  })

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "dialog"],
    ["an array", []],
    ["an empty object", {}],
    ["a numeric name", { name: 5 }],
    ["an unknown signal", { name: "unknown" }],
    ["a missing name with fields", { dialogAlias: "" }],
  ])("marks %s as malformed", (_why, raw) => {
    expect(classifyRecorderSignal(raw)).toStrictEqual({ kind: "malformed" })
  })
})

describe("readRawText", () => {
  it("reads one string field and leaves the rest unread", () => {
    expect(
      readRawText({ name: "click", ariaSnapshot: '- textbox "Password": hunter2', ref: "e5" }, "ariaSnapshot"),
    ).toBe('- textbox "Password": hunter2')
    expect(readRawText({ name: "click", ref: 5 }, "ref")).toBeNull()
    expect(readRawText({ name: "click" }, "ref")).toBeNull()
  })

  it.each([
    ["null", null],
    ["a number", 42],
    ["a string", "x"],
  ])("returns null for %s", (_why, raw) => {
    expect(readRawText(raw, "name")).toBeNull()
  })
})
