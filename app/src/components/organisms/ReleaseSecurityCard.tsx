import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";
import { ReleaseMarkdown } from "../molecules/ReleaseMarkdown";

interface ReleaseSecurityCardProps {
  /** The releases that have security notices, newest first. */
  readonly releases: readonly {
    readonly version: string;
    readonly items: readonly string[];
  }[];
  readonly expanded: boolean;
  readonly onToggle: () => void;
}

const LIST_ID = "release-security-notices";

function toggleLabel(expanded: boolean, count: number): string {
  if (expanded) return "Hide notices";
  return count === 1 ? "Read the notice" : `Read all ${count} notices`;
}

export function ReleaseSecurityCard({
  releases,
  expanded,
  onToggle,
}: ReleaseSecurityCardProps) {
  const count = releases.reduce((sum, { items }) => sum + items.length, 0);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-heading font-semibold text-status-warning">
            Security actions
          </h2>
          <p className="mt-1 text-body text-text-primary">
            Review these fixes and what each one asks you to do.
          </p>
        </div>
        <Button
          variant="secondary"
          aria-expanded={expanded}
          aria-controls={expanded ? LIST_ID : undefined}
          onClick={onToggle}
        >
          {toggleLabel(expanded, count)}
        </Button>
      </div>
      {expanded && (
        <div id={LIST_ID} className="mt-3 border-t border-border">
          {releases.map(({ version, items }) => (
            <div key={version} className="pt-3">
              {releases.length > 1 && (
                <h3 className="mb-2 font-mono text-body font-semibold text-text-primary">
                  {version}
                </h3>
              )}
              <ul className="divide-y divide-border">
                {items.map((item) => (
                  <li key={item} className="not-first:pt-3 not-last:pb-3">
                    <ReleaseMarkdown>{item}</ReleaseMarkdown>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
