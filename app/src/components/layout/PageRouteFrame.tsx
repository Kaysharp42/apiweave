import { Suspense } from "react";
import { useLocation } from "react-router";
import { AsciiField } from "../atoms/AsciiField";
import { Spinner } from "../atoms/Spinner";
import { ErrorBoundary } from "../molecules/ErrorBoundary";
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
 * A page that fails is caught here, inside the surface. Caught any higher, the
 * frame goes with the page, and the canvas comes back and paints over the
 * message.
 *
 * The lazy fallback is a drag surface too: the page head that normally carries
 * the window drag lives in the lazy chunk.
 */
export function PageRouteFrame({ children }: PageRouteFrameProps) {
  const { pathname } = useLocation();
  return (
    <div className="absolute inset-0 z-10 overflow-hidden bg-surface">
      <AsciiField />
      <div className="relative z-10 h-full">
        <ErrorBoundary name="page" resetKey={pathname}>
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
        </ErrorBoundary>
      </div>
    </div>
  );
}
