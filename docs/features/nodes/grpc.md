# gRPC Call Node

*The gRPC node: reflected or stored schemas, unary and server-streaming calls, metadata and auth, the result shape, and its limits.*

## Prerequisites

- [The Canvas](../canvas.md) for placing and connecting the node.
- A gRPC server reachable from this machine, with reflection enabled or its `.proto` files at hand.
- [Network](../network.md) if the server needs a private CA or a client certificate.

## Table of Contents

- [Choosing the Schema](#choosing-the-schema)
- [The Call](#the-call)
- [Server Streaming](#server-streaming)
- [Result](#result)
- [Limits](#limits)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Choosing the Schema

The **Endpoint** tab holds the address and the schema source.

| Field | What it does |
| --- | --- |
| **Target** | `host:port`. Supports environment and variable placeholders; secrets are refused |
| **Use TLS** | Uses a TLS channel. The trusted CAs and the client certificate for the host come from [Settings › Network](../network.md); **Verify TLS certificates** off accepts an untrusted server |
| **Schema source** | **Server reflection** asks the server for its schema at run time; **Proto files** uses `.proto` files stored **inside the workflow** |
| **Call type** | **Unary** (one request, one response) or **Server streaming** (one request, a stream of responses) |
| **Service** / **Method** | The fully-qualified service (`shop.Orders`) and the method. Client and bidirectional streaming are not offered |

Click **Discover** after setting the target and source. With **Server reflection** it queries the server (`grpc.reflection.v1`, falling back to `v1alpha`); with **Proto files** it reads the files you chose or pasted, where imports resolve among the files and Google's well-known types are built in. Pick a service and a method from the lists and the message is filled with a skeleton generated from the request type; **Reset to skeleton** restores it. Before discovery, **Service** and **Method** are free-text fields; run **Discover** to pick from a list.

![Running Discover against server reflection, choosing a method, then reading a server-streaming call](https://apiweave.app/media/docs/node-grpc-discover.webp)

Because the `.proto` text is saved in the workflow, it travels in `.aweproject` exports and git; reflection needs the server to be reachable.

## The Call

The **Message** tab holds the request as JSON text, with field names as written in the `.proto`. Placeholders are substituted JSON-aware; secrets are allowed. `int64` values may be strings, and bytes are base64.

The **Metadata** tab holds gRPC's headers as key/value rows. Keys are sent in lowercase, and a key ending in `-bin` is sent as binary from base64.

**Auth** on the same tab offers:

| Type | What it sends |
| --- | --- |
| **None** | No auth metadata |
| **Bearer token** | `authorization: Bearer <token>` |
| **API key (metadata)** | The named **Metadata key** with its **Value** |

Digest and AWS Signature V4 are not offered. An API key cannot be added to the query of a gRPC call; it goes in metadata.

The **Finish** tab holds **Finish trigger** rules for a server stream. The **Settings** tab holds:

| Setting | What it does |
| --- | --- |
| **Deadline (seconds)** | Seconds before the call ends with `DEADLINE_EXCEEDED`. Default 30; 1 to 3600 |
| **Max responses** | Server streaming only: the most responses retained (default 1000). Without finish rules the call also closes when this limit is reached |
| **Expected status** | A gRPC code name. The node passes on a match and fails otherwise; empty expects `OK`. Use it for negative tests, such as `NOT_FOUND`. On a server stream it is checked against the final status |
| **Extract variables** | Name-and-path pairs, for example `orderId` ← `response.body.order_id` |
| **Verify TLS certificates** / **Continue if the call fails** | Transport and failure behaviour |

## Server Streaming

**Server streaming** opens a stream. The **ready** output fires once the call is accepted (initial metadata, the first response, or the final status); the **complete** output fires when the stream closes, and the node's result carries the final status and trailers.

**Finish trigger** rules on the **Finish** tab close the call when every rule matches the same received response. Paths address the decoded message (`status`, `$.items[0].done`). A non-OK status that the node does not expect fails it; an expected one is the call's outcome. The **Deadline** bounds the whole call, so it is also the listener's timeout.

**Handles:** a unary call has one input and one output; a server-streaming call has one input and two outputs, **ready** and **complete**.

## Result

For a unary call, `response.body` is the decoded message (int64 as strings, enums as names, bytes as base64). `response.status` is the code name (`OK`, `NOT_FOUND`), `response.statusCode` its number, plus `response.statusMessage`, `response.headers` (initial metadata), `response.trailers` and `response.duration`.

A unary call in full:

```text
Target:        localhost:50051
Schema source: Server reflection
Call type:     Unary
Service:       shop.Orders
Method:        GetOrder
Message:       {"orderId": "{{variables.orderId}}"}
Expected status: OK
Extract variables: orderTotal = response.body.total
```

For a server stream the same status and metadata fields describe the final state, and `response.body` is `messages` (the decoded responses, in order), `messageCount` and `termination` (`finish-condition`, `message-limit` or `stream-ended`).

Extractors and assertions use the same paths as for HTTP, including `$` JSONPath: `response.body.order_id`, `$.response.body.items[0].id`, `response.trailers.x-request-id`. An extractor that finds no value leaves the step passing, with a warning in run reports and `runs_get`. A gRPC step has no option to fail instead. See [When a value is missing](../variables-and-extractors.md#when-a-value-is-missing).

## Limits

- When a proxy is configured, a gRPC channel goes through it, but only an `http://` proxy can carry it: an `https://` proxy is refused. `NO_PROXY` applies, and TLS to the target stays end to end.
- A unary response is bounded by the gRPC library's default 4 MiB message size.
- A server stream captures at most 1 MiB of decoded responses, then fails with a capture-limit error.
- Reflection reads at most 500 files.
- Agents can list a server's schema with the read-only `grpc_discover` tool.

## Troubleshooting

- **If Discover fails with a reflection error**, the server does not expose `grpc.reflection.v1` or `v1alpha`, or it is unreachable from this machine. Choose **Proto files** and paste the schema instead.
- **If Discover needs a literal address**, it does not resolve a placeholder; a placeholder is filled only when the call runs. Enter the real `host:port` to discover, then restore the placeholder.
- **If the call fails with DEADLINE_EXCEEDED**, raise **Deadline (seconds)** or make the server answer sooner. On a server stream the deadline is also the listener's timeout.
- **If a message fails to parse**, field names must match the `.proto` and the body must be a JSON object. A placeholder that resolves to the wrong type is a common cause.
- **If a server stream never fires complete**, no finish rule matched and the stream has not ended. Add a finish trigger, lower **Max responses**, or raise the deadline only if the stream should genuinely run longer.
- **If the call fails on the proxy**, gRPC can only go through an `http://` proxy. Change **Proxy URL** in **Settings › Network**, or the CLI's `--proxy` / `HTTPS_PROXY`, to an `http://` one; check **Bypass the proxy for** if the server should instead be reached directly.
- **If the server sees no credentials**, put them in **Metadata** or choose **Bearer token** / **API key (metadata)**; there is no query-string auth for gRPC.

## Related

- [Streaming Nodes](streaming.md)
- [Assertion Node](assertion.md)
- [Network](../network.md)
- [Variables and Extractors](../variables-and-extractors.md)
- [The Canvas](../canvas.md)
