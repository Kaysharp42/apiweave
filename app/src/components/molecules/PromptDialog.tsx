import React, { Fragment, useEffect, useRef, useState } from "react";
import { Dialog, Transition } from "@headlessui/react";
import { FileText } from "lucide-react";
import { Backdrop } from "../atoms/Backdrop";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { TemplateInput } from "./TemplateAutocomplete";
import { useUnappliedChanges } from "../../hooks/useUnappliedChanges";
import { recordChanged } from "../../utils/recordFields";
import { useFocusOnOpen } from "../../hooks/useFocusOnOpen";
import type { PromptDialogProps } from "../../types";
import type { TemplateInputProps } from "../../types/TemplateInputProps";

export function PromptDialog({
  open = false,
  onClose,
  onSubmit,
  title = "Enter a name",
  message,
  placeholder = "",
  defaultValue = "",
  submitLabel = "Create",
  cancelLabel = "Cancel",
  icon: Icon = FileText,
  completeReferences = false,
  workspaceId,
  readCurrent,
}: PromptDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(defaultValue);

  // `useState` keeps its first argument for the life of the mount, and callers
  // leave this dialog mounted between openings. Without the reset, a rename
  // opens on whichever name was in the box last time — the previous row's.
  useEffect(() => {
    if (open) setValue(defaultValue);
  }, [open, defaultValue]);

  useFocusOnOpen(open, inputRef);
  useUnappliedChanges(workspaceId, () => open && value !== defaultValue, {
    name: () => defaultValue,
    changed: async () =>
      open && readCurrent ? recordChanged(defaultValue, readCurrent) : false,
    discard: () => {
      if (open) onClose();
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = value.trim();
    if (trimmed) {
      onSubmit(trimmed);
      onClose();
    }
  };

  return (
    <Transition appear show={open} as={Fragment}>
      <Dialog
        as="div"
        className="relative z-50"
        onClose={onClose}
        initialFocus={inputRef}
      >
        <Backdrop />

        <div className="fixed inset-0 flex items-center justify-center p-4">
          <Dialog.Panel
            transition
            className="w-full max-w-md rounded-(--aw-radius-xl) bg-surface-float shadow-float transition duration-200 ease-out data-closed:scale-95 data-closed:opacity-0 data-leave:duration-150 data-leave:ease-in motion-reduce:transition-none"
          >
            <div className="flex items-start gap-3 border-b border-border p-5">
              <div className="shrink-0 rounded-full bg-primary/10 p-1">
                <Icon className="h-5 w-5 text-primary" />
              </div>
              <div className="flex-1 min-w-0">
                <Dialog.Title className="truncate text-body font-semibold text-text-primary">
                  {title}
                </Dialog.Title>
                {message && (
                  <Dialog.Description className="mt-1 text-body text-text-secondary">
                    {message}
                  </Dialog.Description>
                )}
              </div>
            </div>

            <form onSubmit={handleSubmit} className="p-5">
              <PromptField
                completeReferences={completeReferences}
                inputRef={inputRef}
                value={value}
                onValueChange={setValue}
                placeholder={placeholder}
                aria-label={title}
              />

              <div className="flex justify-end gap-2 mt-4">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onClose}
                >
                  {cancelLabel}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!value.trim()}
                >
                  {submitLabel}
                </Button>
              </div>
            </form>
          </Dialog.Panel>
        </div>
      </Dialog>
    </Transition>
  );
}

/** The dialog's one field, which completes `{{…}}` references when the answer may hold them. */
function PromptField({
  completeReferences,
  inputRef,
  onValueChange,
  ...rest
}: TemplateInputProps & { readonly completeReferences: boolean }) {
  if (completeReferences) {
    return <TemplateInput inputRef={inputRef} onValueChange={onValueChange} {...rest} />;
  }
  return (
    <Input
      ref={inputRef}
      type="text"
      onChange={(event) => onValueChange(event.target.value)}
      {...rest}
    />
  );
}
