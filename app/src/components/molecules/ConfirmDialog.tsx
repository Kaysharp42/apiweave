import { Fragment, useRef } from "react";
import { Dialog, Transition } from "@headlessui/react";
import { AlertTriangle, Info, XCircle } from "lucide-react";
import { Backdrop } from "../atoms/Backdrop";
import { Button } from "../atoms/Button";
import {
  resolveConfirmDialogIntent,
  runConfirmDialogAction,
} from "../../utils/confirmDialogActions";
import { useFocusOnOpen } from "../../hooks/useFocusOnOpen";
import type { ConfirmDialogProps } from "../../types";

export function ConfirmDialog({
  open = false,
  onClose,
  onConfirm,
  title = "Are you sure?",
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  intent = "error",
  secondaryLabel,
  onSecondary,
  children,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useFocusOnOpen(open, cancelRef);
  const confirmIntent = resolveConfirmDialogIntent(intent);

  const intentConfig = {
    error: {
      icon: XCircle,
      iconBg: "bg-status-error/10",
      iconText: "text-status-error",
    },
    warning: {
      icon: AlertTriangle,
      iconBg: "bg-status-warning/10",
      iconText: "text-status-warning",
    },
    info: {
      icon: Info,
      iconBg: "bg-status-info/10",
      iconText: "text-status-info",
    },
  };

  const config = intentConfig[intent];
  const IntentIcon = config.icon;

  return (
    <Transition appear show={open} as={Fragment}>
      <Dialog
        as="div"
        className="relative z-50"
        onClose={onClose}
        initialFocus={cancelRef}
      >
        <Backdrop />

        <div className="fixed inset-0 flex items-center justify-center p-4">
          <Dialog.Panel
            transition
            className="w-full max-w-md rounded-(--aw-radius-xl) bg-surface-float shadow-float transition duration-200 ease-out data-closed:scale-95 data-closed:opacity-0 data-leave:duration-150 data-leave:ease-in motion-reduce:transition-none"
          >
            <div className="flex items-start gap-3 border-b border-border p-5">
              <div className={`shrink-0 rounded-full p-1 ${config.iconBg}`}>
                <IntentIcon className={`w-5 h-5 ${config.iconText}`} />
              </div>
              <div className="flex-1 min-w-0">
                <Dialog.Title className="truncate text-body font-semibold text-text-primary">
                  {title}
                </Dialog.Title>
                {message && (
                  <Dialog.Description className="mt-2 text-body break-words text-text-secondary">
                    {message}
                  </Dialog.Description>
                )}
                {children && <div className="mt-3">{children}</div>}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
              <Button
                ref={cancelRef}
                variant="ghost"
                size="sm"
                onClick={onClose}
              >
                {cancelLabel}
              </Button>

              {secondaryLabel && onSecondary && (
                <Button variant="secondary" size="sm" onClick={onSecondary}>
                  {secondaryLabel}
                </Button>
              )}

              <Button
                variant="primary"
                size="sm"
                intent={confirmIntent}
                onClick={() => runConfirmDialogAction({ onConfirm, onClose })}
              >
                {confirmLabel}
              </Button>
            </div>
          </Dialog.Panel>
        </div>
      </Dialog>
    </Transition>
  );
}
