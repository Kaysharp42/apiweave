import { Suspense } from "react";
import { AsciiField } from "../atoms/AsciiField";
import { Spinner } from "../atoms/Spinner";
import { dragStyle } from "../../utils/windowDragStyles";
import type { PageRouteFrameProps } from "../../types";

/**
 * The surface a page route paints over the canvas that stays mounted beneath
 * it.
 *
 * Opaque, so the canvas is never seen through it. The ASCII field is its first
 * child — that puts it on the ground, under every page that renders on top, and
 * it is hidden from assistive tech and never hit-tested (see `AsciiField`). The
 * canvas route does not render this frame, which is what keeps the field off
 * the canvas.
 *
 * The lazy fallback is a drag surface too: the page head that normally carries
 * the window drag lives in the lazy chunk.
 */
export function PageRouteFrame({ children }: PageRouteFrameProps) {
  return (
    <div className="absolute inset-0 z-10 overflow-hidden bg-surface dark:bg-surface-dark">
      <AsciiField />
      <div className="relative z-10 h-full">
        <Suspense
          fallback={
            <div
              style={dragStyle}
              className="flex h-full items-center justify-center"
            >
              <Spinner size="lg" />
            </div>
          }
        >
          {children}
        </Suspense>
      </div>
    </div>
  );
}
