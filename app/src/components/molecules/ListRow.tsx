import type { ListRowProps } from "../../types";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:-outline-offset-2";

/** The title and meta stack shared by the button and the static row. */
function RowText({
  title,
  meta,
  badges,
  metaWrap = false,
  mono = false,
}: Pick<ListRowProps, "title" | "meta" | "badges" | "metaWrap" | "mono">) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex min-w-0 items-center gap-2">
        <span
          className={[
            "truncate text-body font-medium text-text-primary",
            mono ? "font-mono" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {title}
        </span>
        {badges !== undefined && (
          <span className="flex shrink-0 items-center gap-1.5">{badges}</span>
        )}
      </span>
      {meta !== undefined && (
        <span
          className={[
            "text-xs text-text-secondary",
            metaWrap ? "whitespace-normal" : "truncate",
          ].join(" ")}
        >
          {meta}
        </span>
      )}
    </span>
  );
}

/** Row actions stay hidden on a selectable row until hover, focus or an open menu. */
function actionsFadeClass(selectable: boolean, selected: boolean): string {
  if (!selectable || selected) return "";
  // `focus-within` covers the row's own controls. A menu inside them
  // portals its list to the body and moves focus there, so the row loses
  // focus and the actions would fade out from under the open trigger;
  // Headless UI marks that trigger `data-open` while its list is up.
  return "opacity-0 transition-opacity duration-chrome-fast ease-chrome group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-open]]:opacity-100 motion-reduce:transition-none";
}

/** The leading glyph slot of a row. */
function RowLeading({
  leading,
  className,
}: {
  leading: ListRowProps["leading"];
  className: string | undefined;
}) {
  if (leading === undefined) return null;
  return (
    <span
      className={["flex shrink-0 items-center", className ?? ""]
        .filter(Boolean)
        .join(" ")}
    >
      {leading}
    </span>
  );
}

/**
 * One row in a `RowList`: leading glyph, title, badges and meta, an
 * always-visible trailing value, then row actions. With `onSelect` the title,
 * meta and leading parts become one button, so the row is operable from the
 * keyboard; actions stay its siblings. The button carries the row's left and
 * vertical padding, so the whole row up to the trailing value is the target.
 */
export function ListRow({
  title,
  meta,
  leading,
  leadingClassName,
  badges,
  trailing,
  actions,
  selected = false,
  onSelect,
  metaWrap = false,
  mono = false,
}: ListRowProps) {
  const actionsFade = actionsFadeClass(onSelect !== undefined, selected);

  const body = (
    <>
      <RowLeading leading={leading} className={leadingClassName} />
      <RowText
        title={title}
        meta={meta}
        badges={badges}
        metaWrap={metaWrap}
        mono={mono}
      />
    </>
  );

  const main = onSelect !== undefined ? (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={`flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 pl-4 text-left ${FOCUS_RING}`}
    >
      {body}
    </button>
  ) : (
    <div className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4">
      {body}
    </div>
  );

  return (
    <li
      className={[
        "group flex min-h-11 items-center gap-3 pr-4",
        selected ? "bg-surface-hover" : "hover:bg-surface-hover",
      ].join(" ")}
    >
      {main}
      {trailing !== undefined && (
        <div className="shrink-0 text-xs text-text-secondary tabular-nums">
          {trailing}
        </div>
      )}
      {actions !== undefined && (
        <div className={`flex shrink-0 items-center gap-1 ${actionsFade}`}>
          {actions}
        </div>
      )}
    </li>
  );
}
