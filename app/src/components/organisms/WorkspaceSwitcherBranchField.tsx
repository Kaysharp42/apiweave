import type { KeyboardEvent, Ref } from "react";
import { Search } from "lucide-react";
import { Input } from "../atoms/Input";

interface WorkspaceSwitcherBranchFieldProps {
  readonly inputRef: Ref<HTMLInputElement>;
  /** The ids of the lists it filters. */
  readonly controls: string;
  /** The id of the highlighted row, if any. */
  readonly activeId: string | undefined;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/** The field that filters or names a branch, and keeps focus over the list. */
export function WorkspaceSwitcherBranchField({
  inputRef,
  controls,
  activeId,
  query,
  onQuery,
  onKeyDown,
}: WorkspaceSwitcherBranchFieldProps) {
  return (
    <div className="relative px-2 pb-1.5">
      <Search
        className="pointer-events-none absolute left-4.5 top-2 h-3.5 w-3.5 text-text-muted"
        aria-hidden="true"
      />
      <Input
        ref={inputRef}
        data-autofocus
        role="combobox"
        aria-label="Find or create a branch"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-controls={controls}
        aria-activedescendant={activeId}
        placeholder="Find or create a branch…"
        autoComplete="off"
        spellCheck={false}
        className="w-full pl-8!"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
