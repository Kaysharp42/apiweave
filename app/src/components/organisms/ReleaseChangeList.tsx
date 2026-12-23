import { Minus, Plus } from "lucide-react";
import type { ReleaseNotes } from "../../types/ReleaseNotes";
import { releaseItemLead } from "../../utils/releaseNotes";
import { Card } from "../molecules/Card";
import { ReleaseMarkdown } from "../molecules/ReleaseMarkdown";

interface ReleaseChangeListProps {
  readonly releases: readonly ReleaseNotes[];
  /** Keys of the categories showing every item. */
  readonly open: ReadonlySet<string>;
  readonly onToggle: (key: string) => void;
}

/** A release's history, each category behind one disclosure row. */
export function ReleaseChangeList({
  releases,
  open,
  onToggle,
}: ReleaseChangeListProps) {
  return (
    <div className="space-y-6">
      {releases.map(({ version, date, preamble, categories }) => (
        <div key={version} className="space-y-2">
          <h3 className="flex items-baseline gap-2">
            <span className="font-mono text-body font-semibold text-text-primary">
              {version}
            </span>
            <span className="text-xs text-text-secondary tabular-nums">
              {date}
            </span>
          </h3>
          {preamble !== "" && <ReleaseMarkdown>{preamble}</ReleaseMarkdown>}
          {categories.length === 0 && (
            <p className="text-xs text-text-secondary">
              Only security fixes, listed under Security actions above.
            </p>
          )}
          {categories.length > 0 && (
            <Card flush className="@container pt-1">
              <ul className="divide-y divide-border">
                {categories.map(({ name, items }) => {
                  const key = `${version}/${name}`;
                  const isOpen = open.has(key);
                  const Icon = isOpen ? Minus : Plus;
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-label={`${name}, ${items.length} ${items.length === 1 ? "change" : "changes"}, version ${version}`}
                        onClick={() => onToggle(key)}
                        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--aw-primary)"
                      >
                        <span className="shrink-0 text-body font-medium text-text-primary">
                          {name}
                        </span>
                        <span className="shrink-0 text-xs text-text-secondary tabular-nums">
                          {items.length}
                        </span>
                        {isOpen ? (
                          <span className="flex-1" />
                        ) : (
                          <span className="line-clamp-2 min-w-0 flex-1 text-body wrap-anywhere text-text-secondary @xl:line-clamp-1">
                            {releaseItemLead(items[0] ?? "")}
                          </span>
                        )}
                        <Icon
                          className="h-4 w-4 shrink-0 text-text-secondary"
                          aria-hidden="true"
                        />
                      </button>
                      {isOpen && (
                        <ul className="list-disc space-y-3 pr-4 pt-1 pb-4 pl-9">
                          {items.map((item) => (
                            <li key={item}>
                              <ReleaseMarkdown>{item}</ReleaseMarkdown>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
      ))}
    </div>
  );
}
