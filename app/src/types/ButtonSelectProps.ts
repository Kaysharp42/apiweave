import type { ReactNode } from "react";
import type { SelectOption } from "./SelectOption";

export interface ButtonSelectProps {
  options?: SelectOption[];
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  /**
   * What the select chooses, e.g. "Environment". When set, the trigger is
   * named "{label}: {selected}" and the option list is labelled with it.
   */
  label?: string;
  /**
   * A command under the options, such as opening the page that manages them.
   * It stays in view while a long list scrolls, and picking it changes nothing.
   */
  action?: { readonly label: string; readonly icon: ReactNode; readonly onSelect: () => void };
  /** Extra trigger classes: a monospace face or a minimum width — never a look. */
  buttonClass?: string;
  containerClass?: string;
  /** Leading icon on the trigger, e.g. the canvas toolbar's globe. */
  icon?: ReactNode;
  /**
   * Collapse the trigger to `icon` only. The selected label stays available as
   * the accessible name and tooltip, and the list still opens in full width.
   */
  iconOnly?: boolean;
  /**
   * A control that cannot be used right now: the trigger is dimmed, does not
   * open, and is disabled to assistive technology. Headless UI's `Listbox`
   * owns the behaviour.
   */
  disabled?: boolean;
  /**
   * A choice is being applied: a spinner replaces the chevron, the trigger is
   * blocked for the same reason `disabled` blocks it, and `aria-busy` says so.
   * For the moment between picking a value and the write landing.
   */
  loading?: boolean;
}
