import type { SelectProps } from "../../types";
import { resolveInvalid, useFieldControlBinding } from "./fieldControlContext";
import { FIELD_CLASS, FIELD_ERROR_CLASS } from "./fieldClasses";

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
  const binding = useFieldControlBinding(externalId);
  const showsInvalid = resolveInvalid(rest["aria-invalid"], binding.invalid);

  return (
    <select
      className={[
        FIELD_CLASS,
        "h-8 px-2 text-body",
        showsInvalid ? FIELD_ERROR_CLASS : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      id={binding.id}
      aria-invalid={showsInvalid ? true : undefined}
      aria-describedby={externalDescribedBy ?? binding.describedBy}
      {...rest}
    >
      {children}
    </select>
  );
}
