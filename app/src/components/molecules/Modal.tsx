import { Fragment, useEffect, useRef } from "react";
import { Dialog, Transition } from "@headlessui/react";
import { X } from "lucide-react";
import { Backdrop } from "../atoms/Backdrop";
import type { ModalInternalProps } from "../../types";
import { IconButton } from "../atoms/IconButton";

/**
 * Headless UI restores focus when a dialog's leave transition ends
 * (`duration-chrome-fast`, 120ms). A nested dialog's parent focus trap can
 * re-run its own `initialFocus` in the same window and steal the focus back,
 * so the shared modal restores after that transition instead.
 */
const FOCUS_RETURN_DELAY_MS = 200;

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

  /**
   * The element focused when this dialog opened. Captured during the render
   * that flips `isOpen` on, before any child layout effect (Headless UI's
   * focus trap) can move focus. `document.activeElement` is the trigger.
   */
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  // Starts false so a dialog whose component mounts already open still
  // captures its trigger on the first render.
  const wasOpenRef = useRef(false);
  if (isOpen !== wasOpenRef.current) {
    wasOpenRef.current = isOpen;
    if (isOpen) {
      const active = document.activeElement;
      restoreFocusRef.current =
        active instanceof HTMLElement && active !== document.body ? active : null;
    }
  }

  /**
   * Headless UI's own `initialFocus` runs again whenever the dialog becomes
   * the top layer (a nested dialog closing does exactly that), which is how a
   * nested fullscreen viewer sent focus to the editor's "Node name" field.
   * Focusing it ourselves, once per open, keeps the first focus and leaves the
   * later top-layer change to the restore below.
   */
  useEffect(() => {
    if (!isOpen || !initialFocus) return;
    const frame = requestAnimationFrame(() => {
      initialFocus.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen, initialFocus]);

  useEffect(() => {
    if (isOpen) return;
    const target = restoreFocusRef.current;
    restoreFocusRef.current = null;
    if (!target || !target.isConnected) return;
    const timer = window.setTimeout(() => {
      if (target.isConnected) target.focus({ preventScroll: true });
    }, FOCUS_RETURN_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  return (
    <Transition appear show={isOpen} as={Fragment}>
      <Dialog
        as="div"
        className="relative z-50"
        onClose={onClose}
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
