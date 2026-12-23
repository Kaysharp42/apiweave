# Variables and Extractors

*How to pass data between steps in a workflow: the five placeholder namespaces, how to extract values from responses, and how to manage workflow-level variables. This guide also explains how `{{secrets.NAME}}` resolves through the local scope chain.*

## Prerequisites

- [Concepts](../getting-started/concepts.md) for the basic variable and extractor definitions.
- [HTTP Request Node](nodes/http.md#extractors) for the HTTP request node where extractors live.
- [Placeholders Reference](../reference/placeholders.md) for the full placeholder grammar, resolution order, and edge cases.
- [Environments and Secrets](environments-and-secrets.md) for how the local secret store is set up.

## Placeholder Syntax

Every placeholder uses double curly braces. APIWeave resolves them before the request, assertion, or body field is sent:

```text
{{namespace.name}}
```

Five namespaces are available. They are tried in a fixed order, see the [Placeholders Reference](../reference/placeholders.md) for the exact rules.

| Namespace     | Source                                  | Typical use                                          |
| ------------- | --------------------------------------- | ---------------------------------------------------- |
| `variables.*` | Workflow variable (manual or extracted) | Token returned by a previous step                    |
| `env.*`       | Selected environment                    | Base URL, API version                                |
| `prev.*`      | Previous node result                    | Read a field from the upstream response              |
| `secrets.*`   | Local scope chain                       | API key, client secret (write-only at rest)          |
| `data.*`      | The current row of a data-driven run    | A column from a CSV or JSON row, see [Data-Driven Runs](data-driven-runs.md) |

Dynamic functions such as `{{uuid()}}` and `{{timestamp()}}` are also available; see [Dynamic Functions Reference](../reference/dynamic-functions.md).

## Environment Variables

Environment variables come from the environment selected for the run. A workflow can run against staging or production by switching the environment between runs, with no canvas edit.

```text
{{env.BASE_URL}}
{{env.API_VERSION}}
```

Combine them with literal path segments to build a full URL:

```text
{{env.BASE_URL}}/users/{{variables.userId}}
```

Environment values are plain text. Do not put secrets there; use the `secrets.*` namespace instead. In the app, a run that would read an `{{env.NAME}}` the selected environment does not define, or defines as `null`, is refused before anything is sent; see [Before a run: missing variables and secrets](environments-and-secrets.md#before-a-run-missing-variables-and-secrets).

## Workflow Variables

Workflow variables are values that belong to a single workflow. You create them in the Variables panel or by extracting them from a response. They are available in any later node on the same run.

```text
{{variables.token}}
{{variables.userId}}
{{variables.cartId}}
```

Workflow variables persist for the duration of the run and are visible in the Variables panel after each completed node.

## Previous Node Result

`prev.*` reads from the immediately previous node. After a Merge node, use `prev[index]` to address a specific branch by its index.

```text
{{prev.response.body.id}}
{{prev.response.headers.content-type}}
{{prev.response.headers.set-cookie}}
{{prev.response.statusCode}}
```

For parallel branches, the index starts at 0 and matches the branch order on the canvas:

```text
{{prev[0].response.body.id}}
{{prev[1].response.body.id}}
```

## Secrets

Secrets are declared as named keys at the workspace or environment scope. The runner resolves `{{secrets.NAME}}` through a fixed local chain: the selected environment wins, then the workspace store. The scope chain lives entirely in the encrypted local store.

Secret values are write-only at every layer. The renderer encrypts the value with a Libsodium sealed box against the install's public key before the write request leaves. The main process never accepts a plaintext secret value, and no UI, IPC handler, or MCP tool can read a stored value back. The runtime substitutes the plaintext into the field, header, or body, and the masking layer scrubs the value before any result is persisted.

```text
{{secrets.API_KEY}}        # resolved from the scope chain, never persisted
{{secrets.CLIENT_SECRET}}  # same chain, same masking
```

There is no runtime secret prompt. The value must exist in the scope before the run starts, or the run is refused before anything is sent and the **Missing environment variables and secrets** dialog lists it. See [Environments and Secrets](environments-and-secrets.md) for the full write flow.

## Adding Extractors in an HTTP request

An extractor pulls a value out of an HTTP response and stores it as a workflow variable. After the node runs, the value is reachable as `{{variables.name}}` in any later node.

The quickest way is to pick the value straight out of a response you already have:

1. Run the workflow once, so the **Response** pane of the HTTP request node holds a body from the last run.
2. Open the node and, on the **Tree** tab, hover the row you want. Two buttons appear at the end of it: **Copy** and **Save as variable**. Click **Save as variable**.
3. Accept or edit the suggested name and press Enter.

The value is now stored. The row keeps a `{{name}}` chip so the mapping stays visible in the response, and clicking that chip removes the variable again. The **Settings** tab counts what the node stores and lists each entry with what it captured from the last response.

![Choosing Save as variable in the response Tree, then reading the value as {{variables.name}} in the next node](https://apiweave.app/media/docs/variables-save-as-variable.webp)

To write a path by hand — for a field the current response does not contain, for instance — use **Settings -> Store response as variables -> Add manually**:

1. Enter a variable name (for example `token`).
2. Enter the path that points at the value to capture (for example `response.body.access_token`).
3. Save the node. Auto-save persists the change to the workflow.
4. Run the workflow. The value appears in the Variables panel and is available to downstream nodes as `{{variables.token}}`.

A typical login-then-call flow looks like this:

```text
HTTP request: POST /login  ->  200 OK { "access_token": "abc123" }

Extractor:
  name = token
  path = response.body.access_token

Later node:
  Authorization: Bearer {{variables.token}}
```

You can add more than one extractor per node. Each extractor writes to its own workflow variable name.

## When a value is missing

An extractor finds no value when the field, header or element is not there, when the path runs through a value of the wrong type (or the body is not the JSON or XML the path expects), or when the expression is invalid. `null`, an empty string, `0`, `false` and `[]` are values: the server sent them. Use an [Assertion](nodes/assertion.md) to refuse them.

The variable is left as it was, so later steps either use the value it had before or, if it was never set, send the text `{{variables.name}}`.

By default the step passes with a warning that names the variable and the path, and says which of the two happened. The warning shows on the node, above the response, in `apiweave run` output and in JUnit and HTML reports; the run still passes and the CLI still exits `0`. Agents see it in `runs_get`. Inside a [called workflow](nodes/call-workflow.md), the calling step says how many steps passed with a warning.

If later steps depend on the value, set **Settings -> Store response as variables -> When a value is missing** to **Fail the step** (`extractorMiss: "fail"`). It applies to all of the step's extractors, once, after any retries and the post-response script; it does not cause a retry (use **Until** for that). gRPC, SSE and WebSocket steps warn in reports and `runs_get` and have no fail option.

## Path Syntax

An extractor path selects a value from the node's response object. Two grammars are supported and are chosen by the first character of the path.

### Dot notation (default)

Paths are written in dot notation with `[index]` for arrays. They start with `response.` because every extractor reads from a node's response object. This grammar is deliberately small: there are no wildcards, no recursive descent, no filters, no bracketed keys (`['a.b']`) and no nested array indices (`[0][1]`). A key that contains a dot cannot be addressed.

```text
response.statusCode                 # integer status code
response.headers.content-type       # response header
response.headers.set-cookie         # every Set-Cookie header, one per line
response.body.id                    # top-level field
response.body.user.id               # nested object
response.body.items[0].id           # first element of an array
response.body.items[0].name         # field on the first array element
response.body.data[2].tokens[0]     # nested array indexing
response.body.errors[0].message     # first error message
response.headers.x-request-id       # custom header
```

### JSONPath (`$`-prefixed)

A path beginning with `$` is evaluated as an RFC 9535 JSONPath expression rooted at the same node result, so `$.response.body.items[0].id` addresses the same value as `response.body.items[0].id`. JSONPath adds what dot notation lacks: recursive descent, wildcards, filters, unions, slices and bracketed keys.

```text
$.response.body.items[*].id                    # every item id, as an array
$.response.body.items[?@.active].name          # names of active items, as an array
$.response.body.items[0].id                    # first item id (a scalar)
$.response.body..id                            # every "id" anywhere in the body
$.response.body.store.book[-1].title           # last book (a negative index)
$.duration                                     # response time in milliseconds
```

The root is the node result. The response lives under `response` (`body`, `headers`, `statusCode`), while the response time is at the top level as `duration`, so write `$.duration`, not `$.response.duration`. Recursive descent from the root (`$..id`) searches the whole node result, not only the body.

A JSONPath query that is singular (only child, name and index selectors) returns the selected value directly; a non-singular query (a wildcard, recursive descent, filter, union or slice anywhere in the path) returns an array of every match, so `count` and `contains` assertions operate on it. A query that matches nothing is reported as `path-missing`, and an expression the parser rejects is a distinct `invalid-path` failure, surfaced in the node's extractor row and in the graph diagnostics.

The same `$` grammar applies everywhere a path appears — extractors, Assertion rules, stream finish conditions and the response-tree preview — so the runner and the editor always agree on what a path addresses.

For the full placeholder grammar and resolution order, see the [Placeholders Reference](../reference/placeholders.md).

### XPath (`xpath:`-prefixed)

A path beginning with `xpath:` is evaluated as XPath 1.0 against the response body parsed as XML, which is how a SOAP response is read. A node-set selecting one node returns its text, several return an array of texts, and a number, string or boolean result is returned as is.

```text
xpath://*[local-name()="Total"]/text()          # the text of every Total element
xpath://*[local-name()="Total"]/@unit           # an attribute
xpath:count(//*[local-name()="Reading"])        # a number
xpath[s=http://schemas.xmlsoap.org/soap/envelope/;t=urn:x]:/s:Envelope/s:Body/t:Result
```

XPath 1.0 has no default namespace, so an unprefixed name never matches a namespaced element. Use `*[local-name()="Name"]`, or declare prefixes inline in square brackets (`xpath[prefix=uri;other=uri]:`); prefixes the document declares are bound automatically, an inline declaration winning. A body that is not XML is `type-mismatch`, a DTD is refused outright (SOAP forbids one, and a DTD is where entity attacks live), and an expression the parser rejects is `invalid-path`.

## Managing Variables

Open the side panel and switch to the **Variables** tab to work with workflow variables directly.

- **Add**: click **Add variable**, enter a name and a value, save. The value is available as `{{variables.name}}` in any node.
- **Edit**: click a variable row, change the value, save. The new value is used on the next run.
- **Delete**: click the trash icon on the row. Any later node that still references the deleted variable will fail until the reference is updated.
- **Inspect**: after a run, the panel shows the resolved value of every variable, including those created by extractors. Use it to confirm an extractor wrote what you expected.

The Variables panel is also where to confirm the exact placeholder syntax for a variable. The `name` field in the panel is the segment after the dot, so a row named `token` is used as `{{variables.token}}`.

## Troubleshooting

- **If a placeholder comes back as plain text in the request or response**, the namespace is misspelled or the key does not exist. The most common typo is `{{variable.token}}` (singular) instead of `{{variables.token}}` (plural). Open the Variables panel or the environment editor and confirm the key exists with the exact name. An `{{env.*}}` or `{{secrets.*}}` key that does not exist is caught before the run instead, in the **Missing environment variables and secrets** dialog; a workflow variable, `prev.*` or `data.*` key that does not exist is sent as literal text.
- **If an extractor did not set a value**, the path does not match the real response shape. Inspect the node's response body for the actual field name (including case) and update the path. Arrays use zero-based indices, so `response.body.items[0].id` reads the first element only.
- **If a `prev.*` reference is empty after a Merge node**, the index does not match a branch. Branch indices start at 0 and follow the canvas order. Check the run results to confirm how many branches completed and which index each one received.
- **If a run stops with the Missing environment variables and secrets dialog naming a `{{secrets.NAME}}`**, no scope in the chain declares the key, or the value that wins is blank. Click **Add secret** or **Set value** on its row, or open **Secrets** for the selected environment or the workspace and add the key through the Libsodium write flow. The plaintext never appears in the canvas, run history, or `.aweproject` bundle.

## Related

- [Concepts](../getting-started/concepts.md)
- [HTTP Request Node](nodes/http.md)
- [Environments and Secrets](environments-and-secrets.md)
- [Placeholders Reference](../reference/placeholders.md)
- [Dynamic Functions Reference](../reference/dynamic-functions.md)
