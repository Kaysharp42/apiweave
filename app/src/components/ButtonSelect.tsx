import {
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from "@headlessui/react";
import { ChevronDown, Loader2 } from "lucide-react";
import { Tooltip } from "./atoms/Tooltip";
import type { SelectOption, ButtonSelectProps } from "../types";

const EMPTY_OPTIONS: SelectOption[] = [];

/** The `action` row's value in the listbox; no option can hold it. */
const ACTION_VALUE = "\u0000action";

const FOCUS_RING_CLASS =
  "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)";

/** The trigger is a secondary button: a raised plate, the current label, a chevron. */
const TRIGGER_CLASS = [
  "group flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-(--aw-radius-md) bg-btn text-body font-medium text-text-primary shadow-btn",
  "transition-[background,box-shadow,opacity] duration-chrome-fast ease-chrome hover:bg-btn-hover",
  "data-disabled:cursor-not-allowed",
].join(" ");

/**
 * The option list floats: opaque, 10px radius, the float shadow, 4px inset.
 * Rows are 32px; the one under the arrow keys or the pointer steps up a
 * surface, and the chosen one is semibold with an accent dot at its end.
 */
const OPTIONS_CLASS =
  "absolute top-full z-50 mt-1 max-h-75 overflow-auto rounded-(--aw-radius-lg) bg-surface-float p-1 shadow-float focus:outline-hidden";

const OPTION_CLASS = [
  "flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--aw-radius-md) px-2.5 text-left text-body text-text-primary",
  "data-focus:bg-surface-hover data-selected:font-semibold",
  "data-disabled:cursor-not-allowed data-disabled:opacity-40",
].join(" ");

/**
 * A compact single-select on Headless UI's Listbox: arrow keys, Home/End and
 * type-ahead move through the options, Enter or Space picks one, and Escape
 * closes the list and returns focus to the trigger.
 *
 * The list is rendered in place (not portalled) so it stays inside the dialog
 * that owns it.
 */
// fallow-ignore-next-line complexity -- the CRAP estimate is a coverage artifact; ButtonSelect.test.tsx covers selection, the icon-only trigger and the labelled trigger.
export default function ButtonSelect({
  options = EMPTY_OPTIONS,
  value = "",
  onChange = () => {},
  placeholder = "Select",
  label,
  action,
  buttonClass = "",
  containerClass = "",
  icon,
  iconOnly = false,
  disabled = false,
  loading = false,
}: ButtonSelectProps) {
  const isDisabled = disabled || loading;
  const selectedLabel =
    options.find((o) => o.value === value)?.label ?? placeholder;
  const accessibleName =
    label !== undefined ? `${label}: ${selectedLabel}` : selectedLabel;

  const trigger = (
    <ListboxButton
      className={[
        TRIGGER_CLASS,
        iconOnly ? "w-8 justify-center" : "w-full px-2.5",
        // While a choice is being applied the control stays at full contrast so
        // its own spinner is readable; only an explicitly disabled trigger dims.
        disabled ? "opacity-50" : "",
        FOCUS_RING_CLASS,
        buttonClass,
      ]
        .filter(Boolean)
        .join(" ")}
      aria-label={iconOnly || label !== undefined ? accessibleName : undefined}
      aria-busy={loading || undefined}
    >
      {icon !== undefined && (
        <span className="shrink-0" aria-hidden="true">
          {icon}
        </span>
      )}
      {!iconOnly && (
        <span className="min-w-0 flex-1 truncate text-left">
          {selectedLabel}
        </span>
      )}
      {!iconOnly &&
        (loading ? (
          <Loader2
            className="size-3.5 shrink-0 animate-spin text-text-secondary motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : (
          <ChevronDown
            className="size-3.5 shrink-0 text-text-secondary transition-transform duration-chrome-normal ease-chrome group-data-open:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        ))}
    </ListboxButton>
  );

  return (
    <Listbox
      as="div"
      value={value}
      onChange={(next: string) => {
        if (next === ACTION_VALUE) action?.onSelect();
        else onChange(next);
      }}
      disabled={isDisabled}
      className={["relative min-w-0", containerClass].filter(Boolean).join(" ")}
    >
      {iconOnly ? (
        <Tooltip content={accessibleName}>{trigger}</Tooltip>
      ) : (
        trigger
      )}

      <ListboxOptions
        aria-label={label}
        className={[
          OPTIONS_CLASS,
          iconOnly ? "right-0 w-56" : "left-0 w-max max-w-80 min-w-full",
          // The arrow keys scroll an option clear of the pinned row.
          action !== undefined ? "scroll-pb-11" : "",
        ].join(" ")}
      >
        {options.map((opt) => (
          <ListboxOption key={opt.value} value={opt.value} className={OPTION_CLASS}>
            {({ selected }) => (
              <>
                {/* A long project name truncates in the trigger; the browser's
                    own tooltip keeps the full value reachable here. */}
                <span className="min-w-0 flex-1 truncate" title={opt.label}>
                  {opt.label}
                </span>
                {selected && (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-(--aw-primary)"
                    aria-hidden="true"
                  />
                )}
              </>
            )}
          </ListboxOption>
        ))}
        {action !== undefined && (
          <div className="sticky bottom-0 -mx-1 mt-1 -mb-1 border-t border-border bg-surface-float p-1">
            <ListboxOption value={ACTION_VALUE} className={OPTION_CLASS}>
              <span className="shrink-0 text-text-secondary" aria-hidden="true">
                {action.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">{action.label}</span>
            </ListboxOption>
          </div>
        )}
      </ListboxOptions>
    </Listbox>
  );
}
