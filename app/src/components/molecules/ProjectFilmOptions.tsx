import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { ListChecks } from "lucide-react";
import type { ProjectFilmOptionsProps } from "../../types/ProjectFilmOptionsProps";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { SwitchRow } from "./SwitchRow";

const RESULTS = { passed: "Passed", failed: "Failed", "not-run": "Did not run" } as const;

/** The title and the workflows of a project run's video. At least one workflow stays. */
export function ProjectFilmOptions({ project, title, onTitleChange, parts, kept, onKeptChange }: ProjectFilmOptionsProps) {
  const change = (part: number, shown: boolean): void => {
    const next = new Set(kept);
    if (shown) next.add(part);
    else next.delete(part);
    onKeptChange(next);
  };

  return (
    <div className="flex items-center gap-2 px-4 pt-4">
      <div className="min-w-0 flex-1">
        <Input
          aria-label="Video title"
          placeholder={`${project}: type a title, such as Release 2.4`}
          maxLength={80}
          value={title}
          onChange={(event) => onTitleChange(event.target.value)}
        />
      </div>
      <Popover>
        <PopoverButton as={Button} variant="secondary" size="md" icon={<ListChecks className="h-3.5 w-3.5" />}>
          {`Workflows: ${kept.size} of ${parts.length}`}
        </PopoverButton>
        <PopoverPanel
          anchor={{ to: "bottom end", gap: 6, padding: 8 }}
          className="z-50 max-h-80 w-80 divide-y divide-border overflow-y-auto rounded-(--aw-radius-lg) bg-surface-float shadow-float focus:outline-hidden"
        >
          {parts.map(({ workflowId, name, outcome }, part) => (
            <SwitchRow
              key={workflowId}
              title={name}
              description={RESULTS[outcome]}
              checked={kept.has(part)}
              disabled={kept.size === 1 && kept.has(part)}
              onChange={(shown) => change(part, shown)}
            />
          ))}
        </PopoverPanel>
      </Popover>
    </div>
  );
}
