import type { CheckboxOptionProps } from "../../types";

const INPUT_CLASS =
  "w-4 h-4 text-primary border-border rounded-(--aw-radius-sm) focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-2 cursor-pointer";
const PLAIN_INPUT_CLASS = "w-4 h-4 rounded-(--aw-radius-sm)";

/**
 * A checkbox with its label — the option rows shared by the import and export
 * dialogs. `plain` keeps the compact rows used inside tab panels.
 */
export function CheckboxOption({
  label,
  checked,
  onChange,
  variant = "default",
  inputRef,
}: CheckboxOptionProps) {
  const plain = variant === "plain";

  return (
    <label className="flex items-center gap-3 cursor-pointer">
      <input
        ref={inputRef}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className={plain ? PLAIN_INPUT_CLASS : INPUT_CLASS}
      />
      <span
        className={
          plain
            ? "text-text-primary"
            : "text-body text-text-primary"
        }
      >
        {label}
      </span>
    </label>
  );
}
