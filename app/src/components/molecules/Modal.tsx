import { Fragment, useRef } from "react";
import { Dialog, Transition } from "@headlessui/react";
import { X } from "lucide-react";
import { Backdrop } from "../atoms/Backdrop";
import { useFocusOnOpen } from "../../hooks/useFocusOnOpen";
import { useModalFocusRestore } from "../../hooks/useModalFocusRestore";
import type { ModalInternalProps } from "../../types";
import { IconButton } from "../atoms/IconButton";

const SIZE_CLASSES: Record<string, string> = {
  sm: "max-w-md",
  md: "max-w-2xl",
  lg: "max-w-4xl",
  xl: "max-w-6xl",
  fullscreen: "max-w-[95vw] max-h-[95vh]",
};

function panelClassName(
  size: NonNullable<ModalInternalProps["size"]>,
  className: string,
): string {
  return [
    // Focused by code only (see `useFocusOnOpen`); a container, not
    // a control, so it draws no ring.
    "w-full rounded-(--aw-radius-xl) bg-surface-float shadow-float focus:outline-none",
    "transition duration-chrome-normal ease-chrome motion-reduce:transition-none",
    "data-closed:scale-99 data-closed:opacity-0 data-enter:data-closed:translate-y-1.5 data-leave:duration-chrome-fast",
    "flex flex-col",
    size === "fullscreen" ? "h-[90vh]" : "max-h-[90vh]",
    SIZE_CLASSES[size] ?? SIZE_CLASSES.md,
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

/** The titled bar across the top of a modal, with the optional close button. */
function ModalHeader({
  title,
  headerExtra,
  showClose,
  onClose,
}: Pick<ModalInternalProps, "title" | "headerExtra" | "onClose"> & {
  showClose: boolean;
}) {
  return (
    <div className="flex min-h-13 shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-2.5">
      <Dialog.Title className="truncate text-heading font-semibold text-text-primary">
        {title}
      </Dialog.Title>
      <div className="flex items-center gap-2 shrink-0">
        {headerExtra}
        {showClose && (
          <IconButton onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        )}
      </div>
    </div>
  );
}

export function Modal({
  isOpen,
  onClose,
  title,
  children,
  footer,
  headerExtra,
  size = "md",
  className = "",
  showClose = true,
  scrollable = true,
  initialFocus,
}: ModalInternalProps) {
  // The dialog with no `initialFocus` still needs somewhere to land after a
  // reopen mid-close; its own panel takes focus.
  const panelRef = useRef<HTMLDivElement | null>(null);

  /**
   * Headless UI's own `initialFocus` runs again whenever the dialog becomes
   * the top layer (a nested dialog closing does exactly that), which is how a
   * nested fullscreen viewer sent focus to the editor's "Node name" field.
   * Focusing it ourselves, once per open, keeps the first focus and leaves the
   * later top-layer change to the restore below.
   */
  useFocusOnOpen(isOpen, initialFocus, panelRef);
  useModalFocusRestore(isOpen);

  return (
    <Transition appear show={isOpen} as={Fragment}>
      <Dialog
        as="div"
        className="relative z-50"
        onClose={onClose}
      >
        <Backdrop />

        <div className="fixed inset-0 flex items-center justify-center p-4">
          <Dialog.Panel
            ref={panelRef}
            tabIndex={-1}
            transition
            className={panelClassName(size, className)}
          >
            {title && (
              <ModalHeader
                title={title}
                headerExtra={headerExtra}
                showClose={showClose}
                onClose={onClose}
              />
            )}

            <div
              className={["flex-1 min-h-0", scrollable && "overflow-y-auto"]
                .filter(Boolean)
                .join(" ")}
            >
              {children}
            </div>

            {footer && (
              <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3">
                {typeof footer === "function" ? footer() : footer}
              </div>
            )}
          </Dialog.Panel>
        </div>
      </Dialog>
    </Transition>
  );
}
