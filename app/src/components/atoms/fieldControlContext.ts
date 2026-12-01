import { createContext, useContext, useId, useLayoutEffect } from "react";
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
 * The id and description a control renders with. Several controls can sit
 * under one `FormField` (a key/value editor, a row of inputs), and an id must
 * be unique, so only the first registered control takes the field's id; the
 * others keep their own. A control with an explicit `id` does not register.
 */
export function useFieldControlBinding(explicitId: string | undefined): {
  readonly id: string;
  readonly describedBy: string | undefined;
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
  };
}
