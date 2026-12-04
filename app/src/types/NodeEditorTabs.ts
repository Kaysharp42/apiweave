import type { NodeModalAssertionTabKey } from "./NodeModalAssertionTabKey";
import type { NodeModalBrowserTabKey } from "./NodeModalBrowserTabKey";
import type { NodeModalDelayTabKey } from "./NodeModalDelayTabKey";
import type { NodeModalGrpcTabKey } from "./NodeModalGrpcTabKey";
import type { NodeModalHttpTabKey } from "./NodeModalHttpTabKey";
import type { NodeModalMergeTabKey } from "./NodeModalMergeTabKey";
import type { NodeModalSseTabKey } from "./NodeModalSseTabKey";
import type { NodeModalWebsocketTabKey } from "./NodeModalWebsocketTabKey";

/** The tab each node kind that has tabs is on. The editor keeps one per kind, so stepping between nodes of a kind stays on its tab. */
export interface NodeEditorTabs {
  "http-request": NodeModalHttpTabKey;
  sse: NodeModalSseTabKey;
  websocket: NodeModalWebsocketTabKey;
  grpc: NodeModalGrpcTabKey;
  browser: NodeModalBrowserTabKey;
  assertion: NodeModalAssertionTabKey;
  delay: NodeModalDelayTabKey;
  merge: NodeModalMergeTabKey;
}
