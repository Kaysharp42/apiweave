import type { ReactNode } from "react";
import type { KeyValuePair } from "@shared/types/KeyValuePair";
import { Card } from "../molecules/Card";
import { FormField } from "../molecules/FormField";
import { KeyValueEditor } from "../molecules/KeyValueEditor";

/** The key/value table of a card: query parameters, headers, cookies or metadata. */
export function KeyValueCard({
  title,
  icon,
  field,
  pairs,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
  children,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Wraps the table in a labelled field. */
  field?: { label: string; hint?: string };
  pairs: KeyValuePair[];
  onChange: (pairs: KeyValuePair[]) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
  /** Anything the card shows below the table. */
  children?: ReactNode;
}) {
  const editor = (
    <KeyValueEditor
      pairs={pairs}
      onChange={onChange}
      keyPlaceholder={keyPlaceholder}
      valuePlaceholder={valuePlaceholder}
    />
  );
  return (
    <Card title={title} icon={icon} headingLevel={3}>
      {field === undefined ? (
        editor
      ) : (
        <FormField
          label={field.label}
          {...(field.hint === undefined ? {} : { hint: field.hint })}
        >
          {editor}
        </FormField>
      )}
      {children}
    </Card>
  );
}
