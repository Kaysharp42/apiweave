import { useContext, useRef } from "react";
import {
  Popover,
  PopoverButton,
  PopoverPanel,
  Radio,
  RadioGroup,
  RadioGroupLabel,
} from "@headlessui/react";
import { Check, Moon, Sun } from "lucide-react";
import { AppContext } from "../../contexts/AppContext";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { THEME_LABELS, THEME_ORDER } from "../../constants/interfaceThemes";
import type { AppContextType } from "../../types/AppContextType";
import type { ThemePreference } from "../../types";

/**
 * The sidebar footer's appearance control: one 32px button that names the
 * current theme and opens the full list of eight.
 *
 * It used to flip light ↔ dark in one click, which cannot survive five more
 * themes: clicking it while on Catppuccin Mocha would not toggle anything, it
 * would silently leave the theme. The list is a radiogroup, not a row of
 * independent toggles: exactly one theme is chosen, and a screen reader should
 * hear "Theme, Catppuccin Mocha, radio button, 6 of 8".
 *
 * Keyboard: a Headless UI `RadioGroup` already gives arrows (with wrap) and
 * Space; this adds Home/End and Enter, closes on Space and Enter, opens with
 * the current theme focused, and lets Escape return focus to the trigger — the
 * popover's own behaviour. Arrows apply the theme as they move, so Escape
 * keeps whatever is on screen rather than reverting it.
 */
export function ThemeMenu() {
  const { darkMode, themePreference, setThemePreference } = useContext(
    AppContext,
  ) as AppContextType;
  const current = THEME_LABELS[themePreference];
  const options = useRef<Array<HTMLElement | null>>([]);

  return (
    <Popover className="relative flex items-center">
      {({ close }) => (
        <>
          <PopoverButton
            as={IconButton}
            size="md"
            variant="secondary"
            tooltip={`Theme: ${current}`}
          >
            {darkMode ? (
              <Moon className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Sun className="h-4 w-4" aria-hidden="true" />
            )}
          </PopoverButton>

          <PopoverPanel
            anchor={{ to: "top end", gap: 6, padding: 8 }}
            className="z-50 w-56 rounded-(--aw-radius-lg) bg-surface-float p-1 shadow-float focus:outline-hidden"
          >
            <RadioGroup
              value={themePreference}
              onChange={(next: ThemePreference) => setThemePreference(next)}
              className="flex flex-col"
              onKeyDown={(event) => {
                // Arrow keys and Space are the radiogroup's own (arrows select
                // as they move). Home/End jump to the ends; Enter commits the
                // focused theme and closes, as a menu item would, and so does
                // Space once the radio has handled it.
                if (event.key === "Home" || event.key === "End") {
                  // Set the value directly rather than clicking the option:
                  // a click closes the popover, and Home/End only move within
                  // the open list.
                  event.preventDefault();
                  const index =
                    event.key === "Home" ? 0 : THEME_ORDER.length - 1;
                  const target = THEME_ORDER[index];
                  if (target === undefined) return;
                  options.current[index]?.focus();
                  setThemePreference(target);
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  options.current
                    .find((option) => option === document.activeElement)
                    ?.click();
                  close();
                  return;
                }
                if (event.key === " ") close();
              }}
            >
              <RadioGroupLabel className="px-2.5 py-1.5 text-2xs font-semibold text-text-secondary dark:text-text-secondary-dark">
                Theme
              </RadioGroupLabel>
              {THEME_ORDER.map((preference, index) => (
                <Radio
                  key={preference}
                  as={Button}
                  ref={(element: HTMLElement | null) => {
                    options.current[index] = element;
                  }}
                  value={preference}
                  // The current theme is where the keyboard starts.
                  autoFocus={preference === themePreference}
                  variant="ghost"
                  size="sm"
                  fullWidth
                  className="justify-start!"
                  onClick={() => close()}
                >
                  {({ checked }) => (
                    <>
                      <span
                        className={[
                          "min-w-0 flex-1 truncate text-left",
                          checked ? "font-semibold" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        {THEME_LABELS[preference]}
                      </span>
                      {checked && (
                        <Check
                          className="size-3.5 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      )}
                    </>
                  )}
                </Radio>
              ))}
            </RadioGroup>
          </PopoverPanel>
        </>
      )}
    </Popover>
  );
}
