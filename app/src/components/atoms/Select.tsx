import type { SelectProps } from "../../types";
import { FIELD_CLASS } from "./fieldClasses";

/**
 * A native `<select>` in the field look: the browser keeps its keyboard and
 * screen-reader behaviour. Where a select chooses among a handful of labelled
 * values inside a form, ButtonSelect is the option-menu version.
 */
export function Select({ className = "", children, ...rest }: SelectProps) {
  return (
    <select className={`${FIELD_CLASS} h-8 px-2 text-body ${className}`} {...rest}>
      {children}
    </select>
  );
}
