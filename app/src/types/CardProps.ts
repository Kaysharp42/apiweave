export interface CardProps {
  title?: string;
  /** A 12px meta line under the title (DESIGN.md §5). */
  description?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  headerActions?: React.ReactNode;
  collapsible?: boolean;
  defaultExpanded?: boolean;
  /** The body loses its padding so rows can run edge to edge. */
  flush?: boolean;
  /** A hairline-topped strip for card-level actions. */
  footer?: React.ReactNode;
  /** The heading level under a page `h1`; cards inside a Modal pass 3. */
  headingLevel?: 2 | 3;
  children?: React.ReactNode;
  className?: string;
}
