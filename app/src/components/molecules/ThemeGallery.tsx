import { Radio, RadioGroup } from "@headlessui/react";
import { Check } from "lucide-react";
import { ThemePreview } from "../atoms/ThemePreview";
import { THEME_LABELS, THEME_ORDER } from "../../constants/interfaceThemes";
import type { ThemeGalleryProps } from "../../types";

/**
 * Settings › Appearance's theme gallery: eight tiles, each painting the theme
 * it offers.
 *
 * One single-choice group, not eight switches. Headless UI's `RadioGroup`
 * supplies the semantics — `radiogroup` named "Theme", one `radio` per tile,
 * a single tab stop on the chosen one, and arrows that move and select (with
 * wrap), Space to select, Tab to leave.
 *
 * The ring and the caption live in the page's scope on the tile's own
 * element; only the preview inside a tile carries the tile's theme. So the
 * selected ring is always the app's accent, never the tile's.
 */
export function ThemeGallery({ value, onChange, darkMode }: ThemeGalleryProps) {
  return (
    <RadioGroup
      value={value}
      onChange={onChange}
      aria-label="Theme"
      className="@container"
    >
      <div className="grid grid-cols-2 gap-3 @[520px]:grid-cols-4">
        {THEME_ORDER.map((theme) => (
          <Radio
            key={theme}
            as="div"
            value={theme}
            aria-label={THEME_LABELS[theme]}
            className={({ checked }) =>
              [
                "cursor-pointer rounded-(--aw-radius-lg) p-1.5",
                "hover:bg-surface-hover",
                "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
                checked ? "ring-2 ring-(--aw-primary)" : "",
              ].join(" ")
            }
          >
            {({ checked }) => (
              <>
                <ThemePreview theme={theme} />
                <span className="mt-1.5 flex items-center gap-1.5 text-body">
                  <span
                    className={checked ? "truncate font-semibold" : "truncate"}
                  >
                    {THEME_LABELS[theme]}
                  </span>
                  {checked && (
                    <Check
                      className="size-3.5 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                  )}
                </span>
                {theme === "system" && (
                  <span className="block text-xs text-text-secondary">
                    Now {darkMode ? "Dark" : "Light"}
                  </span>
                )}
              </>
            )}
          </Radio>
        ))}
      </div>
    </RadioGroup>
  );
}
