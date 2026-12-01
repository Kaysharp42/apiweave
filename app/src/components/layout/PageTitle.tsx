import type { PageTitleProps } from "../../types";

/**
 * A page's title block, in the centred column under the drag row.
 *
 * The icon may be a bare glyph or a tile that carries its own size and colour;
 * this only lays it out. Nothing here is a drag surface — the row above is.
 */
export function PageTitle({ icon, title, subtitle, actions }: PageTitleProps) {
  return (
    <div className="mb-6 flex items-start gap-3">
      {icon !== undefined && <div className="shrink-0">{icon}</div>}
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-title font-bold tracking-tight text-text-primary dark:text-text-primary-dark">
          {title}
        </h1>
        {subtitle !== undefined && (
          <div className="mt-1 text-body text-text-secondary dark:text-text-secondary-dark">
            {subtitle}
          </div>
        )}
      </div>
      {actions !== undefined && <div className="shrink-0">{actions}</div>}
    </div>
  );
}
