import { useState } from "react";
import {
  Cookie,
  FileText,
  Filter,
  GitMerge,
  KeyRound,
  Link2,
  ListChecks,
  MousePointerClick,
  Radio,
  Settings,
  SlidersHorizontal,
  SquareCode,
  Timer,
  Waypoints,
} from "lucide-react";
import type {
  NodeEditorTabs,
  NodeModalNodeType,
  NodeModalShellTab,
} from "../../types";

const SETTINGS_TAB: NodeModalShellTab = { key: "settings", label: "Settings", icon: Settings };

const HTTP_TABS: NodeModalShellTab[] = [
  { key: "params", label: "Params", icon: Link2 },
  { key: "auth", label: "Auth", icon: KeyRound },
  { key: "headers", label: "Headers", icon: FileText },
  { key: "body", label: "Body", icon: SlidersHorizontal },
  { key: "cookies", label: "Cookies", icon: Cookie },
  { key: "scripts", label: "Scripts", icon: SquareCode },
  SETTINGS_TAB,
];

const KIND_TABS: Record<keyof NodeEditorTabs, NodeModalShellTab[]> = {
  "http-request": HTTP_TABS,
  sse: [
    { key: "endpoint", label: "Endpoint", icon: Radio },
    { key: "headers", label: "Headers", icon: FileText },
    { key: "finish", label: "Finish", icon: ListChecks },
    SETTINGS_TAB,
  ],
  websocket: [
    { key: "endpoint", label: "Endpoint", icon: Radio },
    { key: "headers", label: "Headers", icon: FileText },
    { key: "messages", label: "Messages", icon: SlidersHorizontal },
    { key: "finish", label: "Finish", icon: ListChecks },
    SETTINGS_TAB,
  ],
  grpc: [
    { key: "endpoint", label: "Endpoint", icon: Waypoints },
    { key: "message", label: "Message", icon: FileText },
    { key: "metadata", label: "Metadata", icon: KeyRound },
    { key: "finish", label: "Finish", icon: SlidersHorizontal },
    SETTINGS_TAB,
  ],
  browser: [
    { key: "step", label: "Step", icon: MousePointerClick },
    SETTINGS_TAB,
  ],
  assertion: [{ key: "rules", label: "Rules", icon: ListChecks }, SETTINGS_TAB],
  delay: [{ key: "duration", label: "Duration", icon: Timer }, SETTINGS_TAB],
  merge: [
    { key: "strategy", label: "Strategy", icon: GitMerge },
    { key: "conditions", label: "Conditions", icon: Filter },
    SETTINGS_TAB,
  ],
};

const INITIAL_TABS: NodeEditorTabs = {
  "http-request": "params",
  sse: "endpoint",
  websocket: "endpoint",
  grpc: "endpoint",
  browser: "step",
  assertion: "rules",
  delay: "duration",
  merge: "strategy",
};

function hasTabs(nodeType: NodeModalNodeType): nodeType is keyof NodeEditorTabs {
  return Object.hasOwn(KIND_TABS, nodeType);
}

/** The HTTP tab strip, its Settings tab badged with how many extractors it holds. */
function httpTabs(extractorCount: number): NodeModalShellTab[] {
  if (extractorCount === 0) return HTTP_TABS;
  return HTTP_TABS.map((tab) =>
    tab.key === "settings" ? { ...tab, badge: extractorCount } : tab,
  );
}

/**
 * The tab state of the node editor. Each node kind keeps its own tab across
 * steps, so walking a run on Settings stays on Settings. `tabs` is the
 * strip the shell draws for `nodeType`, `activeTab` its selection.
 */
export function useNodeEditorTabs(
  nodeType: NodeModalNodeType,
  extractorCount: number,
) {
  const [activeTabs, setActiveTabs] = useState(INITIAL_TABS);

  if (!hasTabs(nodeType)) {
    return { activeTabs, tabs: [], activeTab: "", onTabChange: () => {} };
  }
  return {
    activeTabs,
    tabs:
      nodeType === "http-request" ? httpTabs(extractorCount) : KIND_TABS[nodeType],
    activeTab: activeTabs[nodeType],
    onTabChange: (tabKey: string) =>
      setActiveTabs({ ...activeTabs, [nodeType]: tabKey } as NodeEditorTabs),
  };
}
