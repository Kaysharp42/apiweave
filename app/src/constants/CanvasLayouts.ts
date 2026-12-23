import { GitCommitHorizontal, Map, Rows3, type LucideIcon } from "lucide-react";
import type { CanvasLayout } from "@shared/types/CanvasLayout";

/** How each layout is offered. A record, so a new layout cannot go unnamed. */
export const CANVAS_LAYOUTS: Readonly<
  Record<
    CanvasLayout,
    {
      readonly name: string;
      readonly help: string;
      /** Its title in the command palette. */
      readonly command: string;
      readonly icon: LucideIcon;
    }
  >
> = {
  rows: { name: "Rows", help: "Reads like a page", command: "Arrange in rows", icon: Rows3 },
  map: { name: "Map", help: "Chapters you can open", command: "Arrange as a map", icon: Map },
  line: { name: "Line", help: "One long line", command: "Arrange in one line", icon: GitCommitHorizontal },
};
