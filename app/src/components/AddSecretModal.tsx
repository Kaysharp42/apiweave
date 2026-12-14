import { toast } from "sonner";
import { Modal } from "./molecules/Modal";
import { SecretForm } from "./SecretForm";
import type { AddSecretModalProps } from "../types/AddSecretModalProps";

/** The Add secret form for one environment, in a modal: saved through the same encrypted write as every secret. */
export function AddSecretModal({
  isOpen,
  onClose,
  environmentId,
  environmentName,
  workspaceId,
  existingNames,
  onCreated,
}: AddSecretModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Add secret to ${environmentName}`}
      size="sm"
    >
      <div className="p-5">
        <SecretForm
          scopeType="environment"
          scopeId={environmentId}
          {...(workspaceId ? { workspaceId } : {})}
          existingNames={existingNames}
          onCreated={() => {
            onClose();
            toast.success("Secret added");
            onCreated();
          }}
        />
      </div>
    </Modal>
  );
}
