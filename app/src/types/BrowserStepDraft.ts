import type { BrowserAction } from "@shared/types/BrowserAction";
import type { BrowserLocator } from "@shared/types/BrowserLocator";
import type { BrowserNeedsReviewReason } from "@shared/types/BrowserNeedsReviewReason";
import type { BrowserNodeData } from "@shared/types/BrowserNodeData";

/**
 * Every field any browser action can have, flat, as the config panel edits
 * them. Switching the action keeps what the user typed (a click turned into a
 * fill keeps its locator); the stored config holds only the fields the chosen
 * action uses (see `configFromDraft`).
 */
export interface BrowserStepDraft {
  action: BrowserAction;
  locator: BrowserLocator;
  url: string;
  value: string;
  text: string;
  key: string;
  values: string[];
  match: "equals" | "contains" | "matches";
  visible: boolean;
  from: "text" | "value" | "attribute" | "url" | "title";
  attribute: string;
  variable: string;
  dialog: "" | "accept" | "dismiss";
  button: "left" | "right" | "middle";
  clickCount: number;
  /** A recorded click's element-relative point, when the step carries a valid one. */
  position: NonNullable<Extract<BrowserNodeData, { action: "click" }>["position"]> | undefined;
  /** A stored position that did not validate. Kept verbatim so saving never silently drops it to a centre click. */
  positionInvalid?: unknown;
  /** Keys held during a click. No editor yet; kept so an agent-written step survives an edit. */
  modifiers: ("Alt" | "Control" | "ControlOrMeta" | "Meta" | "Shift")[];
  /** A key press aimed at an element (focused first) rather than the page. */
  pressOnElement: boolean;
  /** Scroll the element to this place in the window before acting, 0 top to 1 bottom; null when off. */
  scrollTo: number | null;
  /** Why a recorded step needs review; null on every other action. */
  needsReviewReason: BrowserNeedsReviewReason | null;
  /** Whether a needs-review config carried a locator, so a round-trip can leave it out. */
  needsReviewHasLocator: boolean;
  /** Null: the action's default (10 s, 30 s for navigate). */
  timeoutMs: number | null;
  description: string;
  continueOnFail: boolean;
}
