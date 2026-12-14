import { useState, useCallback, useEffect } from "react";
import { Lock, Trash2, KeyRound, Plus } from "lucide-react";
import { toast } from "sonner";
import { Modal } from "./molecules/Modal";
import { Button } from "./atoms/Button";
import { IconButton } from "./atoms/IconButton";
import { Card } from "./molecules/Card";
import { EmptyState } from "./molecules/EmptyState";
import { ListRow } from "./molecules/ListRow";
import { Notice } from "./molecules/Notice";
import { RowList } from "./molecules/RowList";
import { SecretForm } from "./SecretForm";
import SecretValueEditor from "./SecretValueEditor";
import { deleteScopedSecret, listScopedSecrets } from "../hooks/useSecretValues";
import type { SecretsPanelProps, SecretScopeType } from "../types";

export default function SecretsPanel({
  isOpen,
  environment,
  onClose,
}: SecretsPanelProps) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [unsetting, setUnsetting] = useState<string | null>(null);
  const [secretKeys, setSecretKeys] = useState<string[]>([]);

  const environmentId = environment?.environmentId ?? "";
  const scopeType: SecretScopeType = "environment";
  const scopeId = environmentId;
  const workspaceId = environment?.scopeType === "workspace" ? environment.scopeId : undefined;

  // The names come from the secret store: the environment record carries none.
  const refreshKeys = useCallback(() => {
    if (!environmentId) return;
    listScopedSecrets(scopeType, environmentId, workspaceId)
      .then((secrets) => setSecretKeys(secrets.map((secret) => secret.name)))
      .catch(() => setSecretKeys([]));
  }, [environmentId, scopeType, workspaceId]);

  useEffect(() => {
    if (isOpen) refreshKeys();
  }, [isOpen, refreshKeys]);

  const handleSetValue = useCallback((key: string) => {
    setEditingKey(key);
  }, []);

  const handleUnset = useCallback(
    async (secretName: string) => {
      setUnsetting(secretName);
      try {
        await deleteScopedSecret(scopeType, scopeId, secretName, workspaceId);
        setSecretKeys((prev) => prev.filter((k) => k !== secretName));
        toast.success(`Secret "${secretName}" removed`);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        toast.error(`Failed to remove secret: ${message}`);
      } finally {
        setUnsetting(null);
      }
    },
    [scopeType, scopeId, workspaceId],
  );

  const handleCreated = useCallback(() => {
    setAdding(false);
    toast.success("Secret added");
    refreshKeys();
  }, [refreshKeys]);

  const hasKeys = secretKeys.length > 0;

  const addSecretButton = (
    <Button
      variant="primary"
      size="sm"
      icon={<Plus className="h-4 w-4" aria-hidden="true" />}
      onClick={() => setAdding(true)}
    >
      Add secret
    </Button>
  );

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={`Secrets: ${environment?.name ?? ""}`}
        size="md"
        footer={() => (
          <Button onClick={onClose} variant="ghost" fullWidth>
            Close
          </Button>
        )}
      >
        <div className="p-5 space-y-4">
          <Notice tone="info">
            Secrets are encrypted in your browser before being sent to the
            server. Values are never displayed after saving — only their
            set/unset state is shown.
          </Notice>

          {!hasKeys ? (
            <EmptyState
              icon={
                <KeyRound
                  className="w-12 h-12 text-text-muted"
                  strokeWidth={1.5}
                />
              }
              title="No secrets in this environment"
              description="Add a secret here, or import variables from a .env, JSON or Postman file."
              action={addSecretButton}
            />
          ) : (
            <Card
              flush
              headingLevel={3}
              title="Secrets"
              headerActions={addSecretButton}
            >
              <RowList ariaLabel="Secrets in this environment">
                {secretKeys.map((key) => (
                  <ListRow
                    key={key}
                    mono
                    leading={
                      <Lock
                        className="h-4 w-4 text-text-muted"
                        aria-hidden="true"
                      />
                    }
                    title={key}
                    meta="Value is encrypted"
                    actions={
                      <>
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => handleSetValue(key)}
                        >
                          Set value
                        </Button>
                        <IconButton
                          onClick={() => handleUnset(key)}
                          tooltip={`Remove secret ${key}`}
                          variant="error"
                          size="sm"
                          disabled={unsetting === key}
                        >
                          <Trash2 className="w-4 h-4" />
                        </IconButton>
                      </>
                    }
                  />
                ))}
              </RowList>
            </Card>
          )}

          <Notice tone="info" title="Usage in HTTP requests">
            <p className="mt-1 break-all rounded-(--aw-radius-md) bg-well p-2 font-mono text-xs text-text-secondary shadow-inset">
              {"{{"}
              {hasKeys ? secretKeys[0] : "secretName"}
              {"}}"}
            </p>
          </Notice>
        </div>
      </Modal>

      <Modal
        isOpen={adding}
        onClose={() => setAdding(false)}
        title={`Add secret to ${environment?.name ?? ""}`}
        size="sm"
      >
        <div className="p-5">
          <SecretForm
            scopeType={scopeType}
            scopeId={scopeId}
            {...(workspaceId ? { workspaceId } : {})}
            existingNames={secretKeys}
            onCreated={handleCreated}
          />
        </div>
      </Modal>

      {editingKey && (
        <SecretValueEditor
          isOpen={!!editingKey}
          scopeType={scopeType}
          scopeId={scopeId}
          {...(workspaceId ? { workspaceId } : {})}
          secretName={editingKey}
          onClose={() => setEditingKey(null)}
          onSuccess={refreshKeys}
        />
      )}
    </>
  );
}
