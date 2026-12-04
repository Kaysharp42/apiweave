import { themeScopeAttributes } from "../../constants/interfaceThemes";
import type { ThemeId } from "@shared/types/ThemeId";
import type { ThemePreviewProps } from "../../types";

interface ThemePictureProps {
  readonly theme: ThemeId;
  readonly className: string;
}

/**
 * One theme's miniature app, painted from that theme's own tokens.
 *
 * The scoped span carries `data-theme` and, for the five interface themes,
 * `data-interface-theme`, so every `--aw-*` it reads resolves on the span
 * itself. That is what makes the picture identical on a light page and on a
 * dark one: a dark-variant utility or a daisyUI class would follow the page
 * instead. It is decoration — hidden from assistive tech, no text.
 */
function ThemePicture({ theme, className }: ThemePictureProps) {
  return (
    <span
      aria-hidden="true"
      data-theme-preview=""
      {...themeScopeAttributes(theme)}
      className={`block overflow-hidden bg-surface ${className}`}
    >
      {/* Sidebar, on the page ground: the active row carries the accent, as
          the real sidebar's current nav item does. Padding is in px: a
          percentage would resolve against the whole picture, not the strip. */}
      <span className="absolute inset-y-0 left-0 flex w-[22%] flex-col gap-[5px] px-[4px] pt-[9px]">
        <span className="flex h-[8px] items-center gap-[3px] rounded-[2px] bg-surface-raised px-[3px]">
          <span className="size-[3px] shrink-0 rounded-full bg-primary" />
          <span className="h-[2px] w-[60%] rounded-full bg-text-primary" />
        </span>
        <span className="mx-[3px] h-[2px] w-[55%] rounded-full bg-text-secondary/60" />
        <span className="mx-[3px] h-[2px] w-[45%] rounded-full bg-text-secondary/60" />
        <span className="mx-[3px] h-[2px] w-[50%] rounded-full bg-text-secondary/60" />
      </span>

      {/* Canvas: sunken, neutral. The accent lives only in the floating
          toolbar's Run button, which is chrome, never on the graph. */}
      <span className="absolute inset-y-0 right-0 left-[22%] border-l border-border bg-surface-sunken">
        <span className="absolute top-[7%] right-[5%] left-[5%] flex h-[12%] items-center justify-end rounded-[3px] border border-border bg-surface-raised px-[3px]">
          <span className="h-[60%] w-[18%] rounded-[2px] bg-primary" />
        </span>

        {/* A three-node graph: one node forking to two, each with its run
            status — the theme's success, error and running hues. */}
        <span className="absolute top-[57%] left-[35%] h-px w-[8%] bg-text-secondary/50" />
        <span className="absolute top-[43%] left-[43%] h-[29%] w-px bg-text-secondary/50" />
        <span className="absolute top-[43%] left-[43%] h-px w-[9%] bg-text-secondary/50" />
        <span className="absolute top-[72%] left-[43%] h-px w-[9%] bg-text-secondary/50" />

        <PreviewNode status="bg-status-success" position="top-[47%] left-[6%]" />
        <PreviewNode status="bg-status-error" position="top-[33%] left-[52%]" />
        <PreviewNode status="bg-status-running" position="top-[62%] left-[52%]" />
      </span>
    </span>
  );
}

interface PreviewNodeProps {
  /** A `bg-status-*` utility: the node's run outcome. */
  readonly status: string;
  /** The node's `top-*`/`left-*` placement on the miniature canvas. */
  readonly position: string;
}

/** One node on the miniature canvas: a status dot, a title and a detail line. */
function PreviewNode({ status, position }: PreviewNodeProps) {
  return (
    <span
      className={`absolute flex h-[20%] w-[29%] flex-col justify-center gap-[3px] rounded-[3px] border border-border bg-surface-raised px-[4px] ${position}`}
    >
      <span className="flex items-center gap-[3px]">
        <span className={`size-[4px] shrink-0 rounded-full ${status}`} />
        <span className="h-[2px] w-[65%] rounded-full bg-text-primary" />
      </span>
      <span className="h-[2px] w-[50%] rounded-full bg-text-secondary" />
    </span>
  );
}

/**
 * A theme's preview tile: one scoped picture for a named theme, or two halves
 * — light on the left, dark on the right — for `system`.
 *
 * The code outside the scoped span only frames it; the border and the radius
 * are the page's, the palette inside is the tile's.
 */
export function ThemePreview({ theme }: ThemePreviewProps) {
  return (
    <span
      aria-hidden="true"
      className="relative block aspect-[16/10] w-full overflow-hidden rounded-(--aw-radius-md) border border-border bg-surface"
    >
      {theme === "system" ? (
        <>
          <span className="absolute inset-y-0 left-0 w-1/2 overflow-hidden">
            <ThemePicture theme="light" className="absolute inset-y-0 left-0 w-[200%]" />
          </span>
          <span className="absolute inset-y-0 right-0 w-1/2 overflow-hidden">
            <ThemePicture
              theme="dark"
              className="absolute inset-y-0 -left-full w-[200%]"
            />
          </span>
          <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border" />
        </>
      ) : (
        <ThemePicture theme={theme} className="absolute inset-0" />
      )}
    </span>
  );
}
