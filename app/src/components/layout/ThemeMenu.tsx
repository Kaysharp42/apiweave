import { useContext, useId } from "react";
import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { Check, Moon, Sun } from "lucide-react";
import { AppContext } from "../../contexts/AppContext";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { THEME_LABELS, THEME_ORDER } from "../../constants/interfaceThemes";
import type { AppContextType } from "../../types/AppContextType";

/**
 * The sidebar footer's appearance control: one 32px button that names the
 * current theme and opens the full list of eight.
 *
 * It used to flip light ↔ dark in one click, which cannot survive five more
 * themes: clicking it while on Catppuccin Mocha would not toggle anything, it
 * would silently leave the theme. A menu keeps every theme one click away from
 * anywhere in the app, and the trigger still says what is on.
 */
export function ThemeMenu() {
  const { darkMode, themePreference, setThemePreference } = useContext(
    AppContext,
  ) as AppContextType;
  const titleId = useId();
  const current = THEME_LABELS[themePreference];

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
            // A group named by its own heading, like the accounts menu.
            role="group"
            aria-labelledby={titleId}
            className="z-50 w-56 rounded-(--aw-radius-lg) bg-surface-float p-1 shadow-float focus:outline-hidden"
          >
            <p
              id={titleId}
              className="px-2.5 py-1.5 text-2xs font-semibold text-text-secondary dark:text-text-secondary-dark"
            >
              Theme
            </p>
            {THEME_ORDER.map((preference) => {
              const selected = preference === themePreference;
              return (
                <Button
                  key={preference}
                  variant="ghost"
                  size="sm"
                  fullWidth
                  aria-pressed={selected}
                  className="justify-start!"
                  onClick={() => {
                    setThemePreference(preference);
                    close();
                  }}
                >
                  <span className="min-w-0 flex-1 truncate text-left">
                    {THEME_LABELS[preference]}
                  </span>
                  {selected && (
                    <Check
                      className="size-3.5 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                  )}
                </Button>
              );
            })}
          </PopoverPanel>
        </>
      )}
    </Popover>
  );
}
