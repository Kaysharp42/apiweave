import { useId } from "react";
import { Search, X } from "lucide-react";
import type { SearchInputProps } from "../../types";

export function SearchInput({
  value = "",
  onChange,
  placeholder = "Search…",
  size = "sm",
  className = "",
  autoFocus = false,
  inputRef,
  ...rest
}: SearchInputProps) {
  const id = useId();

  const sizeClass: Record<string, string> = {
    xs: "h-7 text-xs",
    sm: "h-8 text-body",
    md: "h-10 text-body",
  };

  const iconSize: Record<string, string> = {
    xs: "w-3 h-3",
    sm: "w-3.5 h-3.5",
    md: "w-4 h-4",
  };

  return (
    <div className={["relative w-full", className].filter(Boolean).join(" ")}>
      <Search
        className={[
          iconSize[size] ?? "w-3.5 h-3.5",
          "absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none",
        ].join(" ")}
      />

      <input
        ref={inputRef}
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={[
          "w-full rounded-(--aw-radius-md) border border-border pl-8 pr-7 transition-[border-color,outline] duration-chrome-fast ease-chrome",
          sizeClass[size] ?? "h-8 text-body",
          "bg-surface-raised",
          "text-text-primary",
          "placeholder:text-text-muted",
          // No `focus:outline-hidden` here: it sets `--tw-outline-style: none`,
          // which `outline-2` reads, so the keyboard ring computed to nothing.
          "focus:border-primary",
          "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
        ].join(" ")}
        {...rest}
      />

      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-(--aw-radius-sm) p-0.5 text-text-muted transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
          aria-label="Clear search"
        >
          <X className={iconSize[size] ?? "w-3.5 h-3.5"} />
        </button>
      )}
    </div>
  );
}
