import { memo } from "react";
import { Cable } from "lucide-react";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import type { WebsocketNodeProps } from "../../types/WebsocketNodeProps";
import { StreamNodeShell } from "./StreamNodeShell";

const WEBSOCKET = {
  title: NODE_KIND_NAMES.websocket,
  Icon: Cable,
  chip: "WS",
  noun: "message",
  limitKey: "maxMessages",
  countKey: "messageCount",
};

function WebsocketNode(props: WebsocketNodeProps) {
  return <StreamNodeShell {...props} kind={WEBSOCKET} />;
}

export default memo(WebsocketNode);
