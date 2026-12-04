import { useRef } from "react";
import { Dialog, Transition } from "@headlessui/react";
import { X } from "lucide-react";
import { Backdrop } from "../atoms/Backdrop";
import { IconButton } from "../atoms/IconButton";
import { useFocusOnOpen } from "../../hooks/useFocusOnOpen";
import type { SlidePanelProps } from "../../types";

const SIZE_MAP: Record<string, string> = {
  sm: "max-w-xs",
  md: "max-w-md",
  lg: "max-w-lg",
};

export function SlidePanel({
  open,
  onClose,
  title,
  children,
  footer,
  side = "right",
  size = "md",
  showClose = true,
  className = "",
}: SlidePanelProps) {
  const isRight = side === "right";
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusOnOpen(open, panelRef);

  return (
    <Transition show={open}>
      <Dialog onClose={onClose} className="relative z-50">
        <Backdrop />

        <div className="fixed inset-0 overflow-hidden">
          <div
            className={`absolute inset-y-0 flex ${
              isRight ? "right-0 justify-end" : "left-0 justify-start"
            }`}
          >
            <Dialog.Panel
              ref={panelRef}
              tabIndex={-1}
              transition
              className={`flex h-full w-screen flex-col bg-surface-float shadow-float focus:outline-none transition-transform duration-chrome-slow ease-chrome data-leave:duration-chrome-normal motion-reduce:transition-none ${isRight ? "data-closed:translate-x-full" : "data-closed:-translate-x-full"} ${SIZE_MAP[size] || SIZE_MAP.md}`}
            >
              <div className="flex min-h-13 items-center justify-between gap-3 border-b border-border px-4 py-2.5">
                <Dialog.Title className="truncate text-heading font-semibold text-text-primary">
                  {title}
                </Dialog.Title>
                {showClose && (
                  <IconButton
                    tooltip="Close panel"
                    size="sm"
                    variant="ghost"
                    onClick={onClose}
                  >
                    <X size={16} />
                  </IconButton>
                )}
              </div>

              <div className={`flex-1 overflow-y-auto px-4 py-3 ${className}`}>
                {children}
              </div>

              {footer && (
                <div className="border-t border-border px-4 py-3">{footer}</div>
              )}
            </Dialog.Panel>
          </div>
        </div>
      </Dialog>
    </Transition>
  );
}
