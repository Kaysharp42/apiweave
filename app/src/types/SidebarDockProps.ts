import type { ReactNode } from "react";
import type { SidebarChromeState } from "./SidebarChromeState";

export interface SidebarDockProps {
  readonly chrome: SidebarChromeState;
  readonly children: ReactNode;
}
