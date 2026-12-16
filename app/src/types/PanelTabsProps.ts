import type { TabItem } from "./TabItem";

export interface PanelTabsProps {
  tabs: TabItem[];
  activeTab: string;
  onTabChange: (key: string) => void;
  /**
   * Text-only tabs: no icons, tighter padding. For a strip that has to fit a
   * narrow side panel (the right panel's 280px minimum) where the icon would
   * take the label's room. The panel carries the labels alone.
   */
  textOnly?: boolean;
  /** The tab list's accessible name: what the tabs choose between. Defaults to "Panel tabs". */
  ariaLabel?: string;
}
