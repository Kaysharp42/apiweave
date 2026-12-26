# Streaming Nodes

*The SSE stream and WebSocket nodes: bounded listeners for contract testing, their two-phase outputs, finish triggers and the result they leave behind.*

## Prerequisites

- [The Canvas](../canvas.md) for connecting nodes and routing branches.
- [Assertion Node](assertion.md) for checking the collected events or messages.

## Table of Contents

- [The Two-Phase Output](#the-two-phase-output)
- [SSE Stream](#sse-stream)
- [WebSocket](#websocket)
- [Missing Extractor Values](#missing-extractor-values)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## The Two-Phase Output

Both nodes are test probes, not long-lived sessions. Each opens a connection, collects a bounded number of messages, and closes on one of: the collection limit, a matching finish rule, the timeout, cancellation, or workflow failure.

That lifecycle gives each node two output handles:

- **ready** fires once the connection is established (and, for WebSocket, once the configured messages are sent). A downstream trigger can run without racing the subscription.
- **complete** fires only after the final bounded result exists. Use this path for a regular Assertion node that checks `response.body`.

The output body carries the collected messages, a count and a `termination` value: `event-limit` or `message-limit` when a budget closed the stream, `finish-condition` when a finish rule matched, and `stream-ended` when the server closed it.

## SSE Stream

**SSE stream** starts a bounded Server-Sent Events listener. The request is a `GET` with `Accept: text/event-stream`.

| Field | What it does |
| --- | --- |
| **SSE URL** | The endpoint. Supports environment and variable placeholders. A `{{secrets.*}}` reference is refused; put credentials in a header |
| **Event type** | Optional exact filter for the SSE `event:` field. Other events do not count toward the target |
| **Events to collect** | Maximum matching events retained. Default 1; maximum 100. With no finish trigger, reaching this cap closes the connection |
| **Query parameters** | Optional key/value rows sent in the request |
| **Headers** | Request headers, each with an active toggle. This is where `Authorization: Bearer {{secrets.API_TOKEN}}` belongs |
| **Finish trigger** | Assertion-like rules evaluated against each matching event. All rules must match the same event to close the connection. Paths support `event`, `id`, raw `data`, and JSON `data.*` fields |
| **Timeout (seconds)** | Maximum time to wait. Set to `0` only with a finish trigger to wait until that state arrives |
| **Extract variables** | Name-and-path pairs stored as workflow variables, for example `eventPayload` ← `response.body.events[0].data` |
| **Follow redirects** / **Verify TLS certificates** | HTTP transport controls, both enabled by default. A redirect to another origin takes no credentials along, as for an [HTTP request](http.md) |
| **Continue if stream test fails** | Whether a failed stream test lets the run continue |

A stream that watches order updates:

```text
SSE URL:           {{env.BASE_URL}}/events
Event type:        order.updated
Events to collect: 1
Finish trigger:    data.status equals ready
Extract variables:  payload = response.body.events[0].data
```

The output body has `events`, `eventCount` and `termination`. Each event records its `event` type, optional `id`, and exact `data` string, including multi-line data; a server `retry:` field appears as `retryMs`. A downstream Assertion can validate a frontend-facing payload directly, for example `response.body.events[0].data` or `response.body.eventCount`.

The **ready** branch fires when the connection is accepted, before the five events are collected; the **complete** branch fires after the fifth event closes the stream.

![An SSE stream firing ready when it connects, then collecting five order events and closing with complete](https://apiweave.app/media/docs/node-sse-stream.webp)

A stream that answers a non-2xx status, or a `Content-Type` other than `text/event-stream`, fails the handshake with the status and the body read back.

**Handles:** one input, two outputs, **ready** and **complete**.

## WebSocket

**WebSocket** opens a `ws://` or `wss://` connection, sends the messages you configure, and collects what comes back.

| Field | What it does |
| --- | --- |
| **WebSocket URL** | The endpoint. Supports environment and variable placeholders. A `{{secrets.*}}` reference is refused |
| **Subprotocols** | Optional comma-separated list, each requested in `Sec-WebSocket-Protocol` |
| **Query parameters** | Optional key/value rows sent in the handshake |
| **Handshake headers** | Request headers, each with an active toggle. Credentials belong here as `Authorization: Bearer {{secrets.API_TOKEN}}` |
| **Data** | The message text, per row on the **Messages** tab. Placeholders, secrets included, are substituted |
| **Type** | `text` or `binary`. A binary message's **Data** is base64 |
| **Delay before send (ms)** | Optional pause before that message, sent in order once the connection opens |
| **Messages to collect** | Maximum incoming messages retained. Default 1; maximum 100. With no finish rule, reaching it closes the connection |
| **Finish trigger** | Rules evaluated against each incoming message; all must match one message. Paths address `type`, raw `data` and JSON `data.*`; a `$` path is JSONPath |
| **Timeout (seconds)** | Maximum time for the whole connection, handshake included. `0` only with a finish rule |
| **Extract variables** | Name-and-path pairs, for example `messagePayload` ← `response.body.messages[0].data` |
| **Verify TLS certificates** / **Continue if socket test fails** | Transport and failure behaviour |

A socket that subscribes and waits for one reply:

```text
WebSocket URL:      wss://{{env.HOST}}/socket
Handshake header:   Authorization: Bearer {{secrets.API_TOKEN}}
Message (text):     {"action":"subscribe","topic":"orders"}
Messages to collect: 1
Finish trigger:     data.status equals ready
```

There is no **Auth** tab on a WebSocket node. Send credentials as a handshake header.

The output body has `messages` (each `{type, data}`; binary `data` is base64), `messageCount`, `termination`, `closeCode` and `closeReason`; `response.duration` is the connection's lifetime in milliseconds. Captured frames are bounded to 1 MiB in total, and a timeout closes with "WebSocket timed out after Ns". The proxy, trusted CAs and client-certificate settings of [Network](../network.md) apply to the handshake.

![A WebSocket node sending a subscribe message and collecting the server's reply during a run](https://apiweave.app/media/docs/node-websocket-run.webp)

**Handles:** one input, two outputs, **ready** and **complete**.

## Missing Extractor Values

On both node types, an extractor that finds no value leaves the step passing, with a warning in run reports and `runs_get`. There is no option to fail instead. See [When a value is missing](../variables-and-extractors.md#when-a-value-is-missing).

## Troubleshooting

- **If an SSE node fails with "Expected text/event-stream response"**, the endpoint answered with another `Content-Type`. Check the URL and any proxy in front of it.
- **If a stream closes before the event you wanted**, **Events to collect** or **Messages to collect** reached its cap with no finish trigger. Raise the cap, add a finish trigger, or set **Timeout (seconds)** to `0` with a finish trigger.
- **If a stream set to Timeout 0 keeps running**, no finish rule has matched and neither the collection cap nor the server has closed it. Add a finish trigger, or lower **Events to collect** or **Messages to collect**.
- **If `{{secrets.*}}` in the URL fails the run**, secrets are refused in a stream URL. Move the value to a header.
- **If a WebSocket node fails the handshake with 401**, the server wants credentials. Put them in **Handshake headers**; there is no Auth tab.
- **If the complete path never runs**, the stream did not close. A finish rule, the collection cap or the timeout has to end it; a rule that never matches leaves it running until the timeout.

## Related

- [Assertion Node](assertion.md)
- [gRPC Call Node](grpc.md)
- [Network](../network.md)
- [Variables and Extractors](../variables-and-extractors.md)
- [The Canvas](../canvas.md)
