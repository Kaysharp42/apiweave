import { Card } from "../molecules/Card";
import { KeyValueList } from "../molecules/KeyValueList";
import { formatTimestamp } from "../../utils/formatTimestamp";
import type { Secret } from "../../types";

interface SecretDetailsCardProps {
  readonly secret: Secret;
  /** Display name of the workspace whose scope holds the secret. */
  readonly workspaceName: string;
}

/**
 * The selected secret's metadata card. There are no values here — a secret
 * cannot be read back, only renamed, copied or moved.
 */
export function SecretDetailsCard({ secret, workspaceName }: SecretDetailsCardProps) {
  return (
    <Card title={secret.name} flush>
      <KeyValueList
        layout="stacked"
        items={[
          { label: "Workspace", value: workspaceName },
          { label: "Key name", value: secret.name, mono: true },
          { label: "Status", value: "Set · encrypted and write-only" },
          { label: "Created", value: formatTimestamp(secret.createdAt) },
          { label: "Updated", value: formatTimestamp(secret.updatedAt) },
          { label: "Key ID", value: secret.keyId, mono: true, breakAll: true },
        ]}
      />
    </Card>
  );
}
