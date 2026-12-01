import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  type AriaAttributes,
} from "react";
import type { FieldControl } from "../../types";

/**
 * What a `FormField` passes to the controls it wraps. The first control that
 * registers takes the field's id (unless it was given one) so the field's
 * `<label htmlFor>` reaches it; every control takes the hint or error id as
 * its `aria-describedby`.
 */
export const FieldControlContext = createContext<FieldControl | null>(null);

export function useFieldControl(): FieldControl | null {
  return useContext(FieldControlContext);
}

/**
 * The id and description a control renders with, plus whether the field it
 * sits in is in error. Several controls can sit under one `FormField` (a
 * key/value editor, a row of inputs), and an id must be unique, so only the
 * first registered control takes the field's id; the others keep their own.
 * Only the control that took the id is marked invalid: the field's error is
 * about the field, and the other controls have their own names. A control
 * with an explicit `id` does not register and keeps its own validity.
 */
export function useFieldControlBinding(explicitId: string | undefined): {
  readonly id: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
} {
  const ownId = useId();
  const field = useFieldControl();
  const register = explicitId === undefined ? field?.register : undefined;

  // A layout effect, so the owner is settled before the first paint and a
  // render that never commits cannot hold the id.
  useLayoutEffect(() => register?.(ownId), [register, ownId]);

  const takesFieldId =
    explicitId === undefined && field !== null && field.owner === ownId;

  return {
    id: explicitId ?? (takesFieldId ? field.id : ownId),
    describedBy: field?.describedBy,
    invalid: takesFieldId && field.invalid,
  };
}

/**
 * Whether a field control is invalid. An explicit `aria-invalid` from the
 * caller decides both what the control announces and whether it draws the
 * error edge, so the two never disagree; without one, the field's error or
 * the control's own `error` decides.
 */
export function resolveInvalid(
  explicit: AriaAttributes["aria-invalid"],
  fallback: boolean,
): boolean {
  if (explicit === undefined) return fallback;
  return explicit !== false && explicit !== "false";
}
