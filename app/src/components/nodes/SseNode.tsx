import { memo } from "react";
import { Radio } from "lucide-react";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import type { SseNodeProps } from "../../types/SseNodeProps";
import { StreamNodeShell } from "./StreamNodeShell";

const SSE = {
  title: NODE_KIND_NAMES.sse,
  Icon: Radio,
  chip: "SSE",
  noun: "event",
  limitKey: "maxEvents",
  countKey: "eventCount",
  activityKey: "eventType",
};

function SseNode(props: SseNodeProps) {
  return <StreamNodeShell {...props} kind={SSE} />;
}

export default memo(SseNode);
