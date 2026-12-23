import { Spinner } from "../atoms/Spinner";
import { Card } from "../molecules/Card";
import { Notice } from "../molecules/Notice";
import type { SettingsLoadingCardProps } from "../../types";

/** A settings panel before its settings arrive, or when they could not be read. */
export function SettingsLoadingCard({
  title,
  label,
  error,
}: SettingsLoadingCardProps) {
  if (error !== null) return <Notice tone="error">{error}</Notice>;
  return (
    <div aria-busy="true">
      <Card title={title}>
        <div className="flex items-center gap-2 text-body text-text-secondary">
          <Spinner size="sm" />
          {label}
        </div>
      </Card>
    </div>
  );
}
