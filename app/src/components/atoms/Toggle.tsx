import { Check } from "lucide-react";
import type { ToggleProps } from "../../types";
import { useFieldControlBinding } from "./fieldControlContext";

/**
 * An on/off switch (DESIGN.md §5): a 36×20 track recessed in a well with a
 * 16px key for a thumb; on, the track takes the accent and the thumb the
 * on-accent ink with a check. It is a real checkbox under the drawing — the
 * browser keeps its keyboard and form behaviour — announced as a switch.
 * With a label, the whole row is the hit target.
 */
export function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
  className = "",
  id: externalId,
  ...rest
}: ToggleProps) {
  const { id, describedBy, invalid } = useFieldControlBinding(externalId);

  return (
    <label
      htmlFor={id}
      className={[
        "inline-flex items-center gap-2.5",
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {label && (
        <span className="text-body font-medium text-text-primary">{label}</span>
      )}
      <span
        className={[
          "group relative inline-flex h-5 w-9 shrink-0 rounded-full bg-well shadow-inset",
          "has-checked:bg-(--aw-primary) has-checked:shadow-none",
          "has-focus-visible:outline-2 has-focus-visible:outline-(--aw-primary) has-focus-visible:outline-offset-(--aw-focus-ring-offset)",
          // A switch in a field that failed validation gets the same error edge
          // as a text field: without it the message below was the only sign.
          invalid ? "inset-ring-1 inset-ring-status-error" : "",
          "transition-[background-color,box-shadow] duration-chrome-normal ease-chrome",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="absolute inset-0 m-0 h-full w-full cursor-[inherit] appearance-none rounded-full opacity-0"
          checked={checked}
          onChange={onChange}
          disabled={disabled}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
        <span
          aria-hidden="true"
          className={[
            "pointer-events-none absolute top-0.5 left-0.5 flex size-4 items-center justify-center rounded-full bg-key shadow-key",
            "group-has-checked:translate-x-4 group-has-checked:[background:var(--aw-on-primary)] group-has-checked:text-(--aw-primary)",
            "transition-transform duration-chrome-normal ease-chrome motion-reduce:transition-none",
          ].join(" ")}
        >
          <Check
            className="size-2.5 opacity-0 group-has-checked:opacity-100"
            strokeWidth={3.4}
          />
        </span>
      </span>
    </label>
  );
}
