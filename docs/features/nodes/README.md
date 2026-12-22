# Node Reference

*Every node kind APIWeave ships, grouped the way the Add nodes panel groups them, with a link to the page that documents its fields and behaviour.*

## Prerequisites

- [The Canvas](../canvas.md) for placing, connecting and editing nodes.
- A workflow open in a tab.

## How the Catalogue Is Grouped

The **Add nodes** panel and the canvas quick-add menu read the same catalogue, in this order:

1. **HTTP requests**: one row per method, all producing an HTTP request node.
2. **Streaming**: SSE stream and WebSocket.
3. **gRPC**: gRPC call.
4. **Browser**: one row per common action, all producing a Browser step.
5. **Control flow**: Delay, Merge, Call workflow and End.
6. **Validation**: Assertion.
7. **Annotations**: Note.
8. **Layout**: Frame.

**Saved presets** and imported OpenAPI, HAR, cURL or WSDL groups are appended when the workspace has them. A preset recreates the node it was saved from with its configuration; an imported group drops HTTP request nodes pre-filled from the document. See [Node Presets](../node-presets.md) and [Import OpenAPI, HAR, cURL and WSDL](../import.md).

**Start** is not in the palette because a new workflow opens with **Start** and **End** already on its canvas.

## HTTP Requests

- **GET request**: calls an HTTP API with `GET`. See [HTTP Request Node](http.md).
- **POST request**: calls an HTTP API with `POST`. See [HTTP Request Node](http.md).
- **PUT request**: calls an HTTP API with `PUT`. See [HTTP Request Node](http.md).
- **DELETE request**: calls an HTTP API with `DELETE`. See [HTTP Request Node](http.md).
- **PATCH request**: calls an HTTP API with `PATCH`. See [HTTP Request Node](http.md).

The row only sets the starting method. The editor's method picker also offers **HEAD** and **OPTIONS**.

## Streaming

- **SSE stream**: listens for Server-Sent Events with a bounded event budget and a finish trigger. See [SSE Stream](streaming.md#sse-stream).
- **WebSocket**: opens a connection, sends configured messages and collects replies. See [WebSocket](streaming.md#websocket).

## gRPC

- **gRPC call**: calls a unary method or a server-streaming method using a reflected or stored `.proto` schema. See [gRPC Call Node](grpc.md).

## Browser

- **Browser step**: one action in a real Chrome, Edge, Playwright Chromium or Playwright Firefox on this machine. The palette offers **Open a page**, **Click**, **Type into a field**, **Check text** and **Save a value**; the editor offers thirteen actions in total. See [Browser Steps](../browser-steps.md).

## Control Flow

- **Start**: the entry point every run begins from. No settings and no menu.
- **End**: marks a path complete. A workflow needs at least one; several are allowed. No settings and no menu. See [Start and End](control-flow.md#start-and-end).
- **Delay**: pauses the path for a fixed or randomized time. See [Delay](control-flow.md#delay).
- **Merge**: combines parallel branches under a strategy. See [Merge](control-flow.md#merge).
- **Call workflow**: runs another workflow in the same workspace as one step, optionally once per item. See [Call Workflow Node](call-workflow.md).

## Validation

- **Assertion**: checks values from the previous result, variables, status, headers or cookies, then branches on **Pass** or **Fail**. See [Assertion Node](assertion.md).

## Annotations

- **Note**: documents a branch without running. It has no handles and no run result. See [Notes and Frames](note-and-frame.md#note).

## Layout

- **Frame**: groups related nodes so the graph stays readable and the group moves as a unit. See [Notes and Frames](note-and-frame.md#frame).

## What the Working Nodes Share

- A **label**, edited in the node editor's title bar.
- An incoming and outgoing edge position: a node with no incoming edge is never reached.
- **Continue on failure** in its **Settings** tab, when the kind has one.
- A result on the canvas after a run: status colour, duration and a summary line.
- The same **Node actions** menu: **Run from here**, **Duplicate**, **Copy**, **Save as preset**, **Expand** or **Collapse**, and **Delete**, plus browser-step actions on a browser step. **Start** and **End** have no menu.

## Troubleshooting

- **If a node kind you expect is missing from the palette**, type its name into **Filter nodes…**. A workspace with no saved presets has no **Saved presets** section; imported groups appear only after an import into the canvas.
- **If a dropped node has no configuration**, some palette rows carry a starting configuration (an HTTP method, a browser action). Presets carry the saved configuration; a plain kind row starts empty.
- **If a node's menu has no Run from here**, Start and End have no menu at all, and a node that cannot run is not offered the action.
- **If a browser step sits on a parallel branch**, browser steps of one workflow share one page and must form a single ordered chain. See [Browser Steps](../browser-steps.md).

## Related

- [The Canvas](../canvas.md)
- [HTTP Request Node](http.md)
- [Assertion Node](assertion.md)
- [Control Flow Nodes](control-flow.md)
- [Node Presets](../node-presets.md)
