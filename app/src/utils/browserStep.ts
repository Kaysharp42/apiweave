import { describeLocator } from "@shared/browser/describe_locator";
import { BROWSER_ACTIONS } from "@shared/browser/browser_action_labels";
import {
  BrowserClickPositionSchema,
  BrowserNeedsReviewReasonSchema,
} from "@shared/zod-schemas/BrowserNodeDataSchema";
import { BrowserLocatorSchema } from "@shared/zod-schemas/BrowserLocatorSchema";
import type { BrowserAction } from "@shared/types/BrowserAction";
import type { BrowserLocator } from "@shared/types/BrowserLocator";
import type { BrowserNeedsReviewReason } from "@shared/types/BrowserNeedsReviewReason";
import type { BrowserStepResult } from "@shared/types/BrowserStepResult";
import type { BrowserStepDraft } from "../types/BrowserStepDraft";
import { appName } from "@shared/utils/appName";

const MODIFIERS: readonly BrowserStepDraft["modifiers"][number][] = ["Alt", "Control", "ControlOrMeta", "Meta", "Shift"];

/** A step's reason as a sentence a person can act on, for the editor and the canvas. */
const NEEDS_REVIEW_REASON_TEXT: Readonly<Record<BrowserNeedsReviewReason, string>> = {
  upload: "This step selected a file to upload, which cannot be replayed yet.",
  "image-map": "This click landed on an image map, which cannot be replayed yet.",
  popup: "This step opened a popup window, which cannot be replayed yet.",
  "unsupported-check": "This check could not be recorded automatically, so choose what the step should check.",
  "click-unmeasured": "This click's position could not be measured, so it cannot be replayed reliably.",
  "processing-error": "This recorded action could not be processed. Re-record from here or replace it with a step.",
  "unsupported-action": `This recorded action has no matching step in ${appName()}. Replace with step or Delete.`,
  "ambiguous-target": "Nothing on the page tells this element apart from others like it, so a run could act on the wrong one. Re-pick it or replace this step, and describe the element by what is around it. If this was a stray click, delete the step.",
  "delivery-unproven": "The recording may have missed actions before it ended. Compare the steps with what you did, then delete this step or re-record from it.",
  "input-before-recorder": "The page received input before the recorder was listening, so the action was not captured. Compare the steps with what you did, then delete this step or re-record from it.",
};

/** The short reason named in a needs-review step's canvas line. */
const NEEDS_REVIEW_SUMMARY: Readonly<Record<BrowserNeedsReviewReason, string>> = {
  upload: "file upload",
  "image-map": "image map",
  popup: "popup window",
  "unsupported-check": "unsupported check",
  "click-unmeasured": "click position",
  "processing-error": "processing error",
  "unsupported-action": "unsupported action",
  "ambiguous-target": "element not unique",
  "delivery-unproven": "recording may be incomplete",
  "input-before-recorder": "input before recording",
};

export function needsReviewReasonText(reason: BrowserNeedsReviewReason): string {
  return NEEDS_REVIEW_REASON_TEXT[reason];
}

export function isNeedsReviewConfig(config: Readonly<Record<string, unknown>> | undefined): boolean {
  return config?.["action"] === "needs-review";
}

/** Actions that act on an element and so need a locator. */
const NEEDS_LOCATOR: ReadonlySet<BrowserAction> = new Set([
  "click", "fill", "check", "uncheck", "select", "hover", "expect-visible", "expect-text", "expect-value",
]);

export function actionNeedsLocator(action: BrowserAction): boolean {
  return NEEDS_LOCATOR.has(action);
}

/** An extract reads an element unless it reads the page's address or title. */
export function extractNeedsLocator(from: BrowserStepDraft["from"]): boolean {
  return from === "text" || from === "value" || from === "attribute";
}

/** The comparison a step uses when its config names none: a field value is compared whole, text and URLs by substring. */
export function defaultMatch(action: BrowserAction): BrowserStepDraft["match"] {
  return action === "expect-value" ? "equals" : "contains";
}

const DEFAULT_LOCATOR: BrowserLocator = { kind: "role", role: "button", name: "" };

/** Actions a user can choose for a step; needs-review is a state the recorder emits, not an action to author. */
export const SUPPORTED_BROWSER_ACTIONS = BROWSER_ACTIONS.filter((entry) => entry.value !== "needs-review");

export function emptyDraft(action: BrowserAction = "click"): BrowserStepDraft {
  return {
    action,
    locator: DEFAULT_LOCATOR,
    url: "",
    value: "",
    text: "",
    key: "Enter",
    values: [""],
    match: defaultMatch(action),
    visible: true,
    from: "text",
    attribute: "",
    variable: "",
    dialog: "",
    button: "left",
    clickCount: 1,
    position: undefined,
    modifiers: [],
    pressOnElement: false,
    scrollTo: null,
    needsReviewReason: null,
    needsReviewHasLocator: false,
    timeoutMs: null,
    description: "",
    continueOnFail: false,
  };
}

function text(config: Readonly<Record<string, unknown>>, key: string, fallback: string): string {
  const value = config[key];
  return typeof value === "string" ? value : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.find((candidate) => candidate === value) ?? fallback;
}

/** The fields that narrow a half-typed locator, each kept when it is valid: losing one would make the step match more. */
function readNarrowing(
  loose: Readonly<Record<string, unknown>>,
): Pick<BrowserLocator, "hasText" | "has" | "under" | "nth" | "within" | "frame"> & { readonly exact?: boolean } {
  const kept: Record<string, unknown> = {};
  for (const key of ["exact", "hasText", "has", "under", "nth", "frame"]) {
    const valid = BrowserLocatorSchema.safeParse({ kind: "text", value: "x", [key]: loose[key] }).success;
    if (loose[key] !== undefined && valid) kept[key] = loose[key];
  }
  const within = readLocator(loose["within"]);
  return { ...kept, ...(within === undefined ? {} : { within }) };
}

/** `raw` without the record texts the user added and left blank. */
function withoutBlankFacts(raw: object): Readonly<Record<string, unknown>> {
  const { has, ...rest } = raw as Readonly<Record<string, unknown>>;
  if (!Array.isArray(has)) return { ...raw };
  const filled = has.filter((fact: { readonly text?: unknown } | null) => fact?.text !== "");
  return filled.length === 0 ? rest : { ...rest, has: filled };
}

/**
 * A locator as stored, read leniently: a half-typed one (an empty name the
 * schema would refuse) is kept as the user left it, rather than reset.
 */
function readLocator(raw: unknown): BrowserLocator | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const loose = withoutBlankFacts(raw);
  const strict = BrowserLocatorSchema.safeParse(loose);
  if (strict.success) return strict.data;
  if (loose["kind"] === "role" && typeof loose["role"] === "string") {
    const role = BrowserLocatorSchema.safeParse({ kind: "role", role: loose["role"] });
    if (role.success && role.data.kind === "role") return { ...role.data, ...readNarrowing(loose), name: typeof loose["name"] === "string" ? loose["name"] : "" };
  }
  if (typeof loose["kind"] === "string") {
    const filled = BrowserLocatorSchema.safeParse({ kind: loose["kind"], value: "x" });
    if (filled.success && filled.data.kind !== "role") return { ...filled.data, ...readNarrowing(loose), value: typeof loose["value"] === "string" ? loose["value"] : "" };
  }
  return undefined;
}

/** A click's stored position, keeping an invalid one verbatim so saving never drops it. */
function readPositionFields(
  action: BrowserAction,
  rawPosition: unknown,
): { readonly position: BrowserStepDraft["position"]; readonly positionInvalid?: unknown } {
  if (action !== "click" || rawPosition === undefined) return { position: undefined };
  const parsed = BrowserClickPositionSchema.safeParse(rawPosition);
  if (parsed.success) return { position: parsed.data };
  return { position: undefined, positionInvalid: rawPosition };
}

function readNeedsReviewReason(raw: unknown): BrowserNeedsReviewReason {
  const parsed = BrowserNeedsReviewReasonSchema.safeParse(raw);
  return parsed.success ? parsed.data : "unsupported-check";
}

function resolveDraftAction(rawAction: unknown): BrowserAction {
  if (rawAction === "needs-review") return "needs-review";
  return BROWSER_ACTIONS.find((entry) => entry.value === rawAction)?.value ?? "click";
}

function readModifiers(raw: unknown): BrowserStepDraft["modifiers"] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => MODIFIERS.filter((modifier) => modifier === item));
}

function readStringValues(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  return raw.every((item) => typeof item === "string") ? [...raw] : fallback;
}

function readElementDraftFields(
  action: BrowserAction,
  stored: Readonly<Record<string, unknown>>,
  base: BrowserStepDraft,
): Pick<BrowserStepDraft, "locator" | "pressOnElement" | "needsReviewReason" | "needsReviewHasLocator"> {
  const storedLocator = readLocator(stored["locator"]);
  if (action === "needs-review") {
    return {
      locator: storedLocator ?? base.locator,
      pressOnElement: false,
      needsReviewReason: readNeedsReviewReason(stored["reason"]),
      needsReviewHasLocator: stored["locator"] !== undefined,
    };
  }
  return {
    locator: storedLocator ?? base.locator,
    pressOnElement: action === "press" && storedLocator !== undefined,
    needsReviewReason: null,
    needsReviewHasLocator: false,
  };
}

function readComparisonFields(
  stored: Readonly<Record<string, unknown>>,
  base: BrowserStepDraft,
): Pick<BrowserStepDraft, "match" | "visible" | "from"> {
  return {
    match: oneOf(stored["match"], ["equals", "contains", "matches"] as const, base.match),
    visible: typeof stored["visible"] === "boolean" ? stored["visible"] : base.visible,
    from: oneOf(stored["from"], ["text", "value", "attribute", "url", "title"] as const, base.from),
  };
}

function readScrollTo(stored: Readonly<Record<string, unknown>>): number | null {
  const value = stored["scrollTo"];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readInteractionFields(
  stored: Readonly<Record<string, unknown>>,
  base: BrowserStepDraft,
): Pick<BrowserStepDraft, "dialog" | "button" | "clickCount"> {
  const { dialog } = stored;
  return {
    dialog: dialog === "accept" || dialog === "dismiss" ? dialog : "",
    button: oneOf(stored["button"], ["left", "right", "middle"] as const, base.button),
    clickCount: typeof stored["clickCount"] === "number" ? stored["clickCount"] : base.clickCount,
  };
}

function readSettingsFields(
  stored: Readonly<Record<string, unknown>>,
  base: BrowserStepDraft,
): Pick<BrowserStepDraft, "timeoutMs" | "description" | "continueOnFail"> {
  return {
    timeoutMs: typeof stored["timeoutMs"] === "number" ? stored["timeoutMs"] : null,
    description: text(stored, "description", base.description),
    continueOnFail: stored["continueOnFail"] === true,
  };
}

/** The panel's draft for a stored config, whatever state the config is in. */
export function draftFromConfig(config: Readonly<Record<string, unknown>> | undefined): BrowserStepDraft {
  const stored = config ?? {};
  const action = resolveDraftAction(stored["action"]);
  const base = emptyDraft(action);
  return {
    ...base,
    ...readElementDraftFields(action, stored, base),
    modifiers: readModifiers(stored["modifiers"]),
    url: text(stored, "url", base.url),
    value: text(stored, "value", base.value),
    text: text(stored, "text", base.text),
    key: text(stored, "key", base.key),
    values: readStringValues(stored["values"], base.values),
    ...readComparisonFields(stored, base),
    attribute: text(stored, "attribute", base.attribute),
    variable: text(stored, "variable", base.variable),
    ...readInteractionFields(stored, base),
    scrollTo: readScrollTo(stored),
    ...readPositionFields(action, stored["position"]),
    ...readSettingsFields(stored, base),
  };
}

/**
 * The stored config for a draft: the action's own fields only, optional
 * fields left out at their defaults, so the workflow JSON reads like what an
 * agent would write.
 */
// fallow-ignore-next-line complexity -- one case per browser action: the switch is the action table
export function configFromDraft(draft: BrowserStepDraft): Record<string, unknown> {
  const common: Record<string, unknown> = {
    ...(draft.timeoutMs !== null ? { timeoutMs: draft.timeoutMs } : {}),
    ...(draft.description.trim() !== "" ? { description: draft.description } : {}),
    ...(draft.continueOnFail ? { continueOnFail: true } : {}),
  };
  const dialog = draft.dialog === "" ? {} : { dialog: draft.dialog };
  const scrollTo = draft.scrollTo === null ? {} : { scrollTo: draft.scrollTo };
  switch (draft.action) {
    case "navigate":
      return { action: "navigate", url: draft.url, ...common };
    case "click": {
      const storedPosition = draft.position !== undefined ? draft.position : draft.positionInvalid;
      return {
        action: "click",
        locator: draft.locator,
        ...(draft.button !== "left" ? { button: draft.button } : {}),
        ...(draft.clickCount !== 1 ? { clickCount: draft.clickCount } : {}),
        ...(draft.modifiers.length > 0 ? { modifiers: draft.modifiers } : {}),
        ...(storedPosition !== undefined ? { position: storedPosition } : {}),
        ...dialog,
        ...scrollTo,
        ...common,
      };
    }
    case "fill":
      return { action: "fill", locator: draft.locator, value: draft.value, ...scrollTo, ...common };
    case "press":
      return {
        action: "press",
        ...(draft.pressOnElement ? { locator: draft.locator, ...scrollTo } : {}),
        key: draft.key,
        ...dialog,
        ...common,
      };
    case "check":
    case "uncheck":
    case "hover":
      return { action: draft.action, locator: draft.locator, ...scrollTo, ...common };
    case "select":
      return { action: "select", locator: draft.locator, values: draft.values, ...scrollTo, ...common };
    case "expect-visible":
      return { action: "expect-visible", locator: draft.locator, ...(draft.visible ? {} : { visible: false }), ...common };
    case "expect-text":
      return { action: "expect-text", locator: draft.locator, text: draft.text, match: draft.match, ...common };
    case "expect-value":
      return {
        action: "expect-value",
        locator: draft.locator,
        value: draft.value,
        ...(draft.match !== "equals" ? { match: draft.match } : {}),
        ...common,
      };
    case "expect-url":
      return { action: "expect-url", url: draft.url, match: draft.match, ...common };
    case "extract":
      return {
        action: "extract",
        ...(extractNeedsLocator(draft.from) ? { locator: draft.locator } : {}),
        from: draft.from,
        ...(draft.from === "attribute" ? { attribute: draft.attribute } : {}),
        variable: draft.variable,
        ...common,
      };
    case "needs-review":
      return {
        action: "needs-review",
        reason: draft.needsReviewReason ?? "unsupported-check",
        ...(draft.needsReviewHasLocator ? { locator: draft.locator } : {}),
        ...common,
      };
  }
}

function quoted(value: string): string {
  return value.length > 40 ? `"${value.slice(0, 39)}…"` : `"${value}"`;
}

/**
 * One line saying what a step does, for the canvas: `Click getByRole('button',
 * { name: 'Save' })`, `Open /login`, `Check text "Welcome"`. A fill never shows
 * its value: it may be a password typed as a literal.
 */
// fallow-ignore-next-line complexity -- one case per browser action: the switch is the action table
export function browserStepSummary(config: Readonly<Record<string, unknown>> | undefined): { operation: string; argument?: string } {
  const draft = draftFromConfig(config);
  const target = describeLocator(draft.locator);
  switch (draft.action) {
    case "navigate":
      return { operation: "open", ...(draft.url ? { argument: draft.url } : {}) };
    case "click":
      return {
        operation: draft.clickCount === 2 ? "double-click" : "click",
        argument: draft.position !== undefined ? `at ${draft.position.x}, ${draft.position.y}` : target,
      };
    case "fill":
      return { operation: "type into", argument: target };
    case "press":
      return { operation: "press", argument: draft.key };
    case "select":
      return { operation: "choose", argument: draft.values.join(", ") };
    case "check":
    case "uncheck":
    case "hover":
      return { operation: draft.action, argument: target };
    case "expect-visible":
      return { operation: draft.visible ? "expect visible" : "expect hidden", argument: target };
    case "expect-text":
      return { operation: `expect text ${draft.match}`, argument: quoted(draft.text) };
    case "expect-value":
      return { operation: draft.match === "equals" ? "expect value" : `expect value ${draft.match}`, argument: quoted(draft.value) };
    case "expect-url":
      return { operation: `expect URL ${draft.match}`, argument: draft.url };
    case "extract":
      return { operation: "save", argument: draft.variable ? `{{variables.${draft.variable}}}` : "a value" };
    case "needs-review": {
      const reason = draft.needsReviewReason ?? "unsupported-check";
      return { operation: "needs review", argument: NEEDS_REVIEW_SUMMARY[reason] };
    }
  }
}

/**
 * What a run found on the page, as label/value rows: where it was, and for a
 * check what it expected and found (for `extract`, the value read).
 */
export function browserStepFacts(step: BrowserStepResult | undefined): ReadonlyArray<readonly [string, string]> {
  if (step === undefined) return [];
  const facts: Array<readonly [string, string]> = [];
  if (step.url !== undefined) facts.push(["address", step.url]);
  if (step.expected !== undefined) {
    facts.push(["expected", step.expected], ["found", step.actual ?? "nothing: the element was not found"]);
  } else if (step.actual !== undefined) {
    facts.push(["value", step.actual]);
  }
  return facts;
}
