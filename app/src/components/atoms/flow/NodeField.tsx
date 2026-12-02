import { Children, cloneElement, isValidElement, useId } from "react";
import {
  NODE_ERROR_CLASS,
  NODE_HINT_CLASS,
  NODE_LABEL_CLASS,
} from "./nodeControlClasses";
import type { NodeFieldProps } from "../../../types/NodeFieldProps";

/**
 * Label, control, and validation message — the shape every config field inside
 * a node takes.
 *
 * The control is a child rather than a prop so each caller keeps its own
 * element and its own props; this owns only the parts that were identical
 * everywhere. Pair with the class strings in `nodeControlClasses`.
 *
 * When there is an error the control is linked to it the way the assertion
 * editor's fields are: `aria-invalid` marks the field and `aria-describedby`
 * names the message, so a screen reader reads the reason with the field rather
 * than leaving the error as an unassociated line underneath.
 */
export function NodeField({
  htmlFor,
  label,
  hint,
  error,
  children,
}: NodeFieldProps) {
  const errorId = useId();

  // The control is the child the label names (`id === htmlFor`), so a field
  // may carry siblings — the assertion's expected value is followed by its
  // autocomplete list. Always mapped, so a child's key does not change (and the
  // input does not remount and lose focus) when an error appears or clears.
  const control = Children.map(children, (child) => {
    if (
      !error ||
      !isValidElement<{
        id?: string;
        "aria-invalid"?: boolean;
        "aria-describedby"?: string;
      }>(child)
    ) {
      return child;
    }
    if (child.props.id !== htmlFor) return child;
    const describedBy = child.props["aria-describedby"];
    return cloneElement(child, {
      "aria-invalid": true,
      "aria-describedby": describedBy ? `${describedBy} ${errorId}` : errorId,
    });
  });

  return (
    <div>
      <label htmlFor={htmlFor} className={NODE_LABEL_CLASS}>
        {label}
        {hint && (
          <>
            {" "}
            <span className={NODE_HINT_CLASS}>{hint}</span>
          </>
        )}
      </label>
      {control}
      {error && (
        <div id={errorId} className={NODE_ERROR_CLASS}>
          {error}
        </div>
      )}
    </div>
  );
}
