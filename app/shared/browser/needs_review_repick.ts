/**
 * Whether a needs-review gap has an element a re-pick can replace. A popup is
 * about a window, delivery-unproven about the whole recording, and
 * input-before-recorder about input the recorder never saw.
 */
export function canRepickNeedsReviewReason(reason: unknown): boolean {
  return reason !== "popup" && reason !== "delivery-unproven" && reason !== "input-before-recorder"
}
