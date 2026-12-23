import type { NodePaletteItem } from "./NodePaletteItem";
import type { NodePaletteSection } from "./NodePaletteSection";

/** The quick-add menu's scrolling list: the sections that match, or a note that none do. */
export interface CanvasNodeMenuListProps {
  sections: readonly NodePaletteSection[];
  query: string;
  activeIndex: number;
  onHover: (index: number) => void;
  onChoose: (node: NodePaletteItem) => void;
}
