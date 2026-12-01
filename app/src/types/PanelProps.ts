export interface PanelProps {
  title?: string;
  icon?: React.ElementType;
  collapsible?: boolean;
  defaultExpanded?: boolean;
  headerActions?: React.ReactNode;
  /** Replaces the whole title row when given. */
  header?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  /** Square and unlit: a panel docked into the shell rather than set on the page. */
  docked?: boolean;
  className?: string;
}
