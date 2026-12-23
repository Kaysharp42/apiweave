import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";
import { ReleaseMarkdown } from "../molecules/ReleaseMarkdown";

interface ReleaseSecurityCardProps {
  readonly notices: readonly {
    readonly version: string;
    readonly item: string;
  }[];
  /** Name each notice's release: the range holds more than one. */
  readonly showVersions: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}

const LIST_ID = "release-security-notices";

function toggleLabel(expanded: boolean, count: number): string {
  if (expanded) return "Hide notices";
  return count === 1 ? "Read the notice" : `Read all ${count} notices`;
}

export function ReleaseSecurityCard({
  notices,
  showVersions,
  expanded,
  onToggle,
}: ReleaseSecurityCardProps) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-heading font-semibold text-status-warning">
            Security actions
          </h2>
          <p className="mt-1 text-body text-text-primary">
            Check whether any of these fixes needs action from you.
          </p>
        </div>
        <Button
          variant="secondary"
          aria-expanded={expanded}
          aria-controls={expanded ? LIST_ID : undefined}
          onClick={onToggle}
        >
          {toggleLabel(expanded, notices.length)}
        </Button>
      </div>
      {expanded && (
        <ul
          id={LIST_ID}
          className="mt-3 divide-y divide-border border-t border-border"
        >
          {notices.map(({ version, item }) => (
            <li key={`${version}/${item}`} className="pt-3 not-last:pb-3">
              {showVersions && (
                <p className="mb-1 font-mono text-xs text-text-secondary">
                  {version}
                </p>
              )}
              <ReleaseMarkdown>{item}</ReleaseMarkdown>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
