import { Fragment } from "react";
import { Dialog, Transition } from "@headlessui/react";
import { X } from "lucide-react";
import { Backdrop } from "../atoms/Backdrop";
import type { ModalInternalProps } from "../../types";
import { IconButton } from "../atoms/IconButton";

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
  const sizeClasses: Record<string, string> = {
    sm: "max-w-md",
    md: "max-w-2xl",
    lg: "max-w-4xl",
    xl: "max-w-6xl",
    fullscreen: "max-w-[95vw] max-h-[95vh]",
  };

  const panelSize = sizeClasses[size] ?? sizeClasses.md;

  return (
    <Transition appear show={isOpen} as={Fragment}>
      <Dialog
        as="div"
        className="relative z-50"
        onClose={onClose}
        {...(initialFocus && { initialFocus })}
      >
        <Backdrop />

        <div className="fixed inset-0 flex items-center justify-center p-4">
          <Transition.Child
            as={Fragment}
            enter="ease-chrome duration-chrome-normal motion-reduce:transition-none"
            enterFrom="opacity-0 translate-y-1.5 scale-99"
            enterTo="opacity-100 translate-y-0 scale-100"
            leave="ease-chrome duration-chrome-fast motion-reduce:transition-none"
            leaveFrom="opacity-100 scale-100"
            leaveTo="opacity-0 scale-99"
          >
            <Dialog.Panel
              className={[
                "w-full rounded-(--aw-radius-xl) bg-surface-float shadow-float",
                "flex flex-col",
                size === "fullscreen" ? "h-[90vh]" : "max-h-[90vh]",
                panelSize,
                className,
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {title && (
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
          </Transition.Child>
        </div>
      </Dialog>
    </Transition>
  );
}
