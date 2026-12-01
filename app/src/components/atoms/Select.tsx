import type { SelectProps } from "../../types";
import { useFieldControlBinding } from "./fieldControlContext";
import { FIELD_CLASS } from "./fieldClasses";

/**
 * A native `<select>` in the field look: the browser keeps its keyboard and
 * screen-reader behaviour. Where a select chooses among a handful of labelled
 * values inside a form, ButtonSelect is the option-menu version.
 */
export function Select({
  className = "",
  children,
  id: externalId,
  "aria-describedby": externalDescribedBy,
  ...rest
}: SelectProps) {
  const field = useFieldControlBinding(externalId);

  return (
    <select
      className={`${FIELD_CLASS} h-8 px-2 text-body ${className}`}
      id={field.id}
      aria-describedby={externalDescribedBy ?? field.describedBy}
      {...rest}
    >
      {children}
    </select>
  );
}
