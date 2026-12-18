/** Where the shortcut hint row sits, e.g. spacing under a page's content. */
export interface ShortcutHintsProps {
  readonly className?: string;
  /** Whether the page shows a search field for `/` to focus; its hint shows only then. */
  readonly withSearch?: boolean;
}
