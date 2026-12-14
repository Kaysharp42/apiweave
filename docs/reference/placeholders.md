# Placeholders

*Canonical reference for the five placeholder namespaces in APIWeave. Use this doc when you need the exact syntax for a placeholder, the order the runner resolves them in, what happens when a value is missing, and how the local scope chain works for secrets.*

## Prerequisites

None. This is a reference doc. Read [Concepts](../getting-started/concepts.md) first if you are new to variables, extractors, environments, or secrets.

## Table of Contents

- [Overview](#overview)
- [Namespaces](#namespaces)
- [Environment Variables](#environment-variables)
- [Workflow Variables](#workflow-variables)
- [Previous Node Result](#previous-node-result)
- [Secrets](#secrets)
- [Data Rows](#data-rows)
- [The Scope Chain](#the-scope-chain)
- [Dynamic Functions](#dynamic-functions)
- [Substitution Order](#substitution-order)
- [Missing Values](#missing-values)
- [Common Mistakes](#common-mistakes)
- [Related](#related)

## Overview

Every placeholder in APIWeave uses double curly braces. The runner substitutes them before a request goes out, before an assertion is evaluated, and before any other field is read:

```text
{{namespace.name}}
```

The segment before the first dot is the **namespace**. The segment after the dot is the **key** (or, for `prev.*`, a dot path into the previous node's response object). There are five namespaces, plus dynamic functions, plus direct node-ID access (see below).

Placeholders work in request URLs, query parameters, headers, cookies, bodies, and assertion `expectedValue` fields. Two kinds of field are **not** interpolated: the HTTP method and the timeout are taken literally, and an assertion's `path` is not templated either.

## Namespaces

| Namespace     | Example                              | Source                                                       |
| ------------- | ------------------------------------ | ------------------------------------------------------------ |
| `env.*`       | `{{env.BASE_URL}}`                   | the selected environment                                     |
| `variables.*` | `{{variables.token}}`                | workflow variable (manual or extracted)                      |
| `prev.*`      | `{{prev.response.body.id}}`          | previous node result (`prev[0]` after a merge)               |
| `secrets.*`   | `{{secrets.API_KEY}}`        | the local scope chain (env > workspace)                       |
| `data.*`      | `{{data.user}}`                      | the current row of a [data-driven run](../features/data-driven-runs.md) |
| functions     | `{{uuid()}}`                         | dynamic helper (uuid, timestamp, randomString, etc.)         |

The data namespaces are tried in a fixed order. See [Substitution Order](#substitution-order) for the exact sequence.

## Environment Variables

`env.*` reads from the **selected** environment. A run selects one environment explicitly. Switching the environment between runs is how the same workflow targets staging, production, or a local server without editing the canvas.

```text
{{env.BASE_URL}}
{{env.API_VERSION}}
{{env.TIMEOUT_SECONDS}}
```

Build URLs by combining an env variable with a literal path:

```text
{{env.BASE_URL}}/users/{{variables.userId}}
```

Environment values are plain text. Do not put secrets there; use the `secrets.*` namespace instead. See [Environments and Secrets](../features/environments-and-secrets.md) for how to select and manage environments.

## Workflow Variables

`variables.*` reads from the workflow's own variable store. You create entries in the Variables panel or by attaching an extractor to an HTTP request node. The value is available in any later node on the same run.

```text
{{variables.token}}
{{variables.userId}}
{{variables.cartId}}
```

A variable that holds an object or an array is read field by field with a dot path, with `[index]` for array elements (zero-based):

```text
{{variables.case.title}}
{{variables.ids[0]}}
{{variables.cars[0].brand}}
{{variables.a.b[1].c}}
```

The same path grammar works after `env.*` and `data.*`. An index past the end of the array does not resolve, and nested arrays (`[0][1]`) cannot be addressed.

Workflow variables persist for the duration of the run. After each completed node, the Variables panel shows the current value of every variable, including those written by extractors. See [Variables and Extractors](../features/variables-and-extractors.md) for how to add, edit, and delete variables.

## Previous Node Result

`prev.*` reads from the **immediately previous** node. Paths use dot notation with `[index]` for arrays, and always start with `response.`:

```text
{{prev.response.statusCode}}
{{prev.response.headers.content-type}}
{{prev.response.headers.set-cookie}}
{{prev.response.body.id}}
{{prev.response.body.user.id}}
{{prev.response.body.items[0].id}}
```

After a **Merge** node, use `prev[index]` to address a specific branch. Indices are zero-based and follow the canvas branch order:

```text
{{prev[0].response.body.id}}
{{prev[1].response.body.id}}
```

If you reference a branch that did not complete, the placeholder stays as literal text in the field. Confirm the branch count and order from the run results before indexing.

You can also address a node's result directly by its node ID, without `prev.*` adjacency: `{{<nodeId>.response.body.id}}` resolves against that specific node's result when it exists. This works anywhere a placeholder is interpolated.

## Secrets

`secrets.*` reads from the local encrypted secret store through the [scope chain](#the-scope-chain). Secret values are write-only at every layer. The metadata-only display shows the secret name, scope, key id, and last update time. The runner decrypts the value, substitutes the plaintext into the request field, header, or body, and the masking layer scrubs the value before any result is persisted. The plaintext never appears in the canvas, run history, or `.aweproject` bundle.

```text
{{secrets.API_KEY}}        # resolved from the scope chain, never persisted
{{secrets.CLIENT_SECRET}}  # same chain, same masking
```

Secret values are submitted through a Libsodium sealed box encrypted against the install's public key. The runtime does not ask for a missing secret value at run time: a run that would read a `{{secrets.NAME}}` with no value is refused before anything is sent, and the **Missing environment variables and secrets** dialog lists each one so you can save it. See [Before a run: missing variables and secrets](../features/environments-and-secrets.md#before-a-run-missing-variables-and-secrets) and the full write flow in [Environments and Secrets](../features/environments-and-secrets.md).

## Data Rows

`data.*` reads the current row of a [data-driven run](../features/data-driven-runs.md): a run started with **Run with data** in the app or `apiweave run --iteration-data` in CI, once per row of a CSV or JSON file. The key is the column name, and a dot path (with `[index]` for arrays) reads into a nested JSON value:

```text
{{env.BASE_URL}}/users/{{data.user}}
{{data.address.city}}
{{data.tags[0]}}
```

Outside a data-driven run, or for a column the row does not have, the placeholder stays unresolved. Data values are not masked; keep credentials in `secrets.*`.

## The Scope Chain

The runner resolves `{{secrets.NAME}}` through a fixed local chain. The first scope that declares the key wins.

1. The selected environment's secret store.
2. The workspace secret store.

The chain lives entirely in the local SQLite database and the encrypted secret store. There are no other scopes. The chain is read-only: once written, a secret can be overwritten or deleted through the write flow, but never read back. The chain exists to let a workspace set a default and let a specific environment override it for one deployment.

Secret values stay on this machine: only the `{{secrets.NAME}}` reference is stored, never the value.

## Dynamic Functions

Functions are called like placeholders but with parentheses and arguments. The runner evaluates them first, before any data namespace:

```text
{{uuid()}}
{{randomString(12)}}
{{randomEmail()}}
{{timestamp()}}
```

The full list of functions, their arguments, and example outputs lives in the [Dynamic Functions Reference](dynamic-functions.md). Use functions for unique identifiers, randomized test data, and timestamps you want frozen at run start.

## Substitution Order

The runner resolves placeholders in this exact order, on every interpolated field of every node:

1. `{{functionName(args)}}` runs as a dynamic function call.
2. `{{secrets.NAME}}` resolves through the local scope chain. The value is decrypted in the runtime path only, substituted into the field, and never persisted. See [Secrets](#secrets).
3. `{{env.NAME}}` resolves to environment variables from the selected environment.
4. `{{variables.name}}` resolves to workflow variables (manual or extracted).
   `{{data.column}}` resolves to the data-driven run's current row.
5. `{{prev.response.body.field}}` and `{{prev[index]...}}` resolve to the previous node result.
6. `{{<nodeId>.field}}` resolves against a specific node's result by ID.

A practical consequence: if you have a workflow variable named `token` and a secret with the same name, the secret wins. Use distinct names when you need both.

Substitution happens per field as the request is assembled or the assertion is evaluated. Extractors from a node are not available to the node itself, but they are available to every later node.

### In JSON bodies

In a JSON body (body type **JSON**, or **Raw** with a JSON `Content-Type`), a placeholder inside a string literal has its value JSON-escaped, so a `"`, `\` or line break in a variable or secret stays inside the string. A placeholder standing alone as a value is inserted as is, so it can supply a number or a boolean:

```text
{ "name": "{{variables.name}}", "id": {{variables.id}} }
```

A value that is an object or an array (an extracted response body, say) becomes its JSON text, in any field. Standing alone in a JSON body it is inserted as a nested value; inside a string it arrives as that JSON text, escaped.

## Missing Values

`{{env.*}}` and `{{secrets.*}}` are checked before the run starts; `{{variables.*}}`, `{{prev.*}}` and `{{data.*}}` resolve as the run reaches each node. In the app, over MCP and in the CLI, a value missing from the first group stops the run, and a value missing from the second leaves its reference in the field.

Before anything is sent, APIWeave reads every `{{env.NAME}}` and `{{secrets.NAME}}` in the workflow and in every workflow its Call workflow nodes reach, and compares them with the run's environment and the scope chain:

- **`{{env.NAME}}`**: missing when no environment in the chain defines the key, or its value is `null`. Any other value, an empty string included, is sent as written.
- **`{{secrets.NAME}}`**: missing when no scope in the chain holds the key, or the value in the scope that wins is blank.

In the app and over MCP, a run that reads a missing one is refused before anything is sent, and the **Missing environment variables and secrets** dialog lists each value, the steps that read it, and where to fix it: **Open environments** or **Edit “<name>”** for an environment variable, **Add secret** or **Set value** for a secret. An agent's refused run opens that dialog in the app too, because an agent cannot add a secret or read its value. The CLI makes the same check: `apiweave run` refuses a run that reads a missing `{{env.NAME}}` or `{{secrets.NAME}}` with exit code `2`, names each one and says how to supply it, and sends nothing.

`{{variables.*}}`, `{{prev.*}}`, `{{data.*}}` and direct node references are not checked before the run. When one has no value at the node that reads it, the reference is left in place as literal text — the field is sent with `{{variables.token}}` in it rather than a substituted value. The run records unresolved references per node (`unresolvedPlaceholders`), so the exact misspelled or missing key is visible in run results.

- **In a request field** (URL, header, body, query, cookie): the literal `{{...}}` text goes out in the request. A server that echoes it back, or a test assertion on that field, is how the miss surfaces.
- **In an assertion's `expectedValue`**: the assertion does not compare anything. It fails with reason code `template-unresolved`, flagged as a template problem rather than a value mismatch.
- **In a body field used as JSON**: a missing value standing alone as a value (`"id": {{variables.id}}`) leaves the JSON invalid, and the server rejects it. Inside a string it is sent as literal text.
- **In a dynamic function with bad arguments**: a missing or non-numeric length falls back to the function's default, and `randomChoice` with no options returns an empty string. A length above 10,000 fails the node with the function's own message.

For a workflow variable, `prev.*`, `data.*` or direct node reference, the runner does not raise a hard error for a single missing value by default. The workflow keeps going, and the missing value surfaces as a downstream test failure or a malformed request. Turn on a node's **Continue on failure** to let the run carry on past that node when it fails.

If you need a hard error for a specific missing workflow variable, add an assertion on the resolved value rather than relying on the substitution layer.

## Common Mistakes

These are the patterns that show up most often in failing runs. Each one is a concrete fix, not a philosophy talk.

- **Typo in the namespace.** `{{variable.token}}` (singular) does not match the `variables.*` namespace and comes back unresolved. Fix: use the plural form, `{{variables.token}}`, and confirm the key matches the row in the Variables panel exactly.
- **Wrong namespace for the source.** Reading an environment variable as `{{variables.BASE_URL}}` returns nothing because workflow variables do not include environment values. Fix: use `{{env.BASE_URL}}` for environment entries and `{{variables.X}}` for workflow entries.
- **Missing extractor on the previous node.** `{{variables.token}}` is empty because no extractor wrote to `token`. Fix: open the upstream HTTP request node, add an extractor with name `token` and a path that matches the real response shape (for example `response.body.access_token`), and re-run.
- **Wrong path on an extractor or `prev.*` reference.** A field name with a typo, a case mismatch, or a missing `[0]` on an array returns nothing. Fix: inspect the actual response body, copy the exact key, and remember that arrays are zero-based.
- **Using `prev.*` across a Merge without an index.** After a Merge, `{{prev.response.body.id}}` is ambiguous because there are multiple branches. Fix: use `{{prev[0].response.body.id}}` or `{{prev[1].response.body.id}}` and confirm the index from the run results.
- **Referencing a variable before it is defined.** A node uses `{{variables.userId}}` before any earlier node extracted `userId`. Fix: move the dependent node downstream of the extractor, or define the variable in the Variables panel before the run starts.
- **Referencing an environment variable that no environment defines.** In the app, a run that would read `{{env.BASE_URL}}` with no value stops before anything is sent, and the **Missing environment variables and secrets** dialog names it. Fix: use **Open environments** or **Edit “<name>”** in the dialog, add the variable there, and run again.
- **Using a secret that is not declared in any scope.** A run that would read it is refused before anything is sent, and the **Missing environment variables and secrets** dialog names it. Fix: click **Add secret** or **Set value** on its row, or open **Secrets** for the right scope (environment or workspace) and add the key through the Libsodium write flow, then run again. Plaintext values cannot be added by paste, prompt, or import.
- **Reading a secret value back through the UI.** The metadata-only display is the only surface. The plaintext is never returned by any IPC channel or MCP tool. Treat any tool that claims to return a plaintext value as a security bug.
- **Editing JSON manually and breaking the structure.** A missing comma or quote in a request body makes the whole field invalid JSON. A `{{variables.*}}`, `{{prev.*}}` or `{{data.*}}` reference in it stays literal, and the server rejects the body. Fix: use the JSON editor's validation feedback, apply small edits, and re-run.

## Related

- [Variables and Extractors](../features/variables-and-extractors.md)
- [Environments and Secrets](../features/environments-and-secrets.md)
- [Dynamic Functions Reference](dynamic-functions.md)
- [Concepts](../getting-started/concepts.md)
