import { Card } from "./molecules/Card";
import { importedSummary } from "../utils/postmanImport";
import type { PostmanImportedCardProps } from "../types";

/** What an import created, and the secrets still to create before running it. */
export function PostmanImportedCard(props: PostmanImportedCardProps) {
  const { result, toExisting } = props;
  return (
    <Card title="Imported">
      <p className="text-body text-text-primary">
        {importedSummary(toExisting, result.workflowCount, result.environmentCount)}
      </p>
      {result.missingSecrets.length > 0 && (
        <p className="mt-2 text-body text-text-secondary">
          Create these secrets before running it: {result.missingSecrets.join(", ")}
        </p>
      )}
    </Card>
  );
}
