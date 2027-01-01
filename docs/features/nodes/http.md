# HTTP Request Node

*The request node: method and URL, parameters, headers and cookies, every auth scheme, body types, timeouts, retries and polling, contract checks and extractors.*

## Prerequisites

- [The Canvas](../canvas.md) for placing and connecting the node.
- [Environments and Secrets](../environments-and-secrets.md) for `{{env.*}}` and `{{secrets.*}}`.
- [Variables and Extractors](../variables-and-extractors.md) if you want values from the response in later steps.

## Table of Contents

- [The Request Bar](#the-request-bar)
- [Params and Path Variables](#params-and-path-variables)
- [Headers and Cookies](#headers-and-cookies)
- [Auth](#auth)
  - [OAuth 2.0](#oauth-20)
  - [AWS Signature V4](#aws-signature-v4)
  - [Digest](#digest)
  - [JWT Bearer](#jwt-bearer)
- [Body Types](#body-types)
  - [GraphQL](#graphql)
  - [JSON-RPC](#json-rpc)
  - [SOAP](#soap)
- [Settings](#settings)
- [Retries and Polling](#retries-and-polling)
- [The Cookie Jar](#the-cookie-jar)
- [Response Contract Checks](#response-contract-checks)
- [Extractors](#extractors)
- [Scripts](#scripts)
- [The Response](#the-response)
- [What a Run Keeps of a Request](#what-a-run-keeps-of-a-request)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## The Request Bar

The node editor's top bar holds the method picker and the URL field. The method picker offers **GET**, **POST**, **PUT**, **PATCH**, **DELETE**, **HEAD** and **OPTIONS**. The URL accepts placeholders:

![The HTTP request editor's tab strip: Params, Auth, Headers, Body, Cookies, Scripts and Settings](https://apiweave.app/media/screens/node-http-tabs.webp)

```text
{{env.BASE_URL}}/users/{{variables.userId}}
```

A `{{secrets.*}}` reference in the URL is refused by the runner. Keep credentials in a header, a cookie or the **Auth** tab instead.

The editable body of the node on the canvas also carries the method picker, a URL field and the key/value quick fields, so a small change does not need the editor.

## Params and Path Variables

The **Params** tab holds **Query parameters** as key/value rows, each with an active toggle. The **Full URL preview** below the rows shows the assembled address with placeholders highlighted, so you can see what will be sent.

Path variables fill named segments in the path. Type the URL with braces:

```text
{{env.BASE_URL}}/users/{userId}/posts/{postId}
```

Then add rows in the expanded node body's **Path variables** field:

```text
userId=42
postId={{prev.response.body.id}}
```

The runner substitutes each `{name}` with its row. The field's hint reads **(Use {name} in URL)**, and the Postman importer writes the same braced form. A `:name` segment is left in the URL untouched, so `{userId}` is what takes effect.

## Headers and Cookies

The **Headers** tab holds key/value rows, each with an active toggle. A non-empty JSON body is sent with `Content-Type: application/json` unless you set a `Content-Type` header yourself. The **Cookies** tab holds single-line key/value cookie rows, also with active toggles.

A cookie row wins over a cookie of the same name already in the run's cookie jar. The **Use cookie jar** switch in **Settings** decides whether the jar is consulted at all. The jar treats a `Secure` cookie as a browser does: it is kept only when it came over `https` or from this computer (`http://localhost`, `http://127.0.0.1`), and it is sent only there.

The response's **Cookies** tab reports both sides. **Sent cookies** lists the name of every cookie the request carried, with a **Jar** or **Node** badge for where it came from — a **Node** cookie replaced any jar cookie of the same name. The names are recorded over every redirect hop, and for a retried request they are the last attempt's; values are never stored. **Received cookies** below it lists what the response's `Set-Cookie` headers returned, values included, as before.

## Auth

The **Auth** tab's **Auth type** picker offers these schemes. A secret field stores the *name* of a secret as `{{secrets.NAME}}`; typing anything else is reduced to that reference, so a literal credential never reaches the workflow file.

| Auth type | Fields |
| --- | --- |
| **None** | No credentials are added. |
| **Bearer token** | **Bearer token**, a placeholder such as `{{secrets.API_TOKEN}}` |
| **Basic auth** | **Username**, **Password** |
| **API key** | **Key name**, **Value**, and **Add to**: **Header** or **Query** |
| **OAuth 2.0** | Grant type, client authentication, token URL, client ID, client secret, scope, audience and, for authorization code, an authorization URL and token secret |
| **AWS Signature V4** | Access key ID, secret access key, region, service, optional session token |
| **Digest** | Username, password |
| **JWT Bearer** | Algorithm, shared secret or private key, payload, extra header fields, expires in, header and prefix |

Fields that are not secret names accept ordinary values or placeholders, such as the Basic username, the access key ID, region and service, the OAuth token URL and the JWT payload.

### OAuth 2.0

**OAuth 2.0** fetches an access token before the request and sends it as `Authorization: Bearer <token>`. Two grant types:

- **Client credentials** is headless and works in the app and the [CLI](../../guides/ci.md). Set the token URL, the client ID, the client secret, and optionally a scope and an audience.
- **Authorization code (PKCE)** is for APIs that act on behalf of a user. Set the authorization URL as well, and name the secret the token is stored in. **Get token** opens your system browser to sign in. APIWeave receives the redirect on a one-time listener on `127.0.0.1` (an ephemeral port, closed after one callback or five minutes), checks the `state`, exchanges the code with the PKCE verifier, and seals the access and refresh token into that secret. The Auth tab then shows who the token was issued to (when the server sends an OpenID `id_token`) and when it expires; **Clear token** deletes it. Register `http://127.0.0.1/callback` as a redirect URI with your provider; RFC 8252 servers accept any port on the loopback address.

![OAuth 2.0 auth with a grant type, a client secret name and the Get token action](https://apiweave.app/media/screens/node-http-oauth.webp)

**Client authentication** sends the client ID and secret as an HTTP Basic header (**Basic auth header**, the default) or as `client_id`/`client_secret` form fields (**Client ID and secret in body**).

The client secret and the token secret are secret *names*, stored in the workflow as `{{secrets.NAME}}`. A literal value is refused, so neither ever reaches the workflow file or an export. The authorization URL, token URL, client ID, scope and audience accept placeholders, but no `{{secrets.*}}`: only the client secret can use a secret. In these fields **Get token** fills only `{{env.*}}`, since it runs outside a workflow run. Get token stores the token in the environment selected for the workflow, or in the workspace when none is.

During a run:

- A client-credentials token is reused across nodes and runs until 30 seconds before it expires (`expires_in`), for as long as the app is open. Tokens are never written to disk.
- An authorization-code token that has expired is refreshed with the refresh token, and the new token (and a rotated refresh token) is written back to the same secret.
- If the API answers `401`, the node fetches a fresh token and sends the request once more.
- Every token is masked as `<SECRET>` in run history, events and reports, like a secret.
- A run never opens a browser. When no token has been fetched, or it expired with no refresh token, the node fails with a message saying to use **Get token**. This also applies to runs an agent starts over MCP.

Token endpoint failures fail the node with the status and the OAuth error code, for example "OAuth 2.0 token request failed: HTTP 401 (invalid_client)". The token endpoint is listed among the destinations when an agent-started run asks to use your secrets.

### AWS Signature V4

**AWS Signature V4** signs requests to AWS APIs (API Gateway with IAM auth, Lambda function URLs, S3, OpenSearch) the way the AWS SDKs do. Set the access key ID, the secret access key, the region and the service's signing name (`execute-api`, `s3`, `lambda`, `es`), and for temporary credentials the session token, sent as `X-Amz-Security-Token`.

The secret access key and the session token are secret *names*, stored as `{{secrets.NAME}}`; a literal is refused. The access key ID, region and service accept placeholders, so the key ID can come from `{{env.AWS_ACCESS_KEY_ID}}`.

The request is signed last, over exactly what is sent: after placeholders, the other auth fields and the [pre-request script](../scripting.md) have done their work, and again on every [retry](#retries-and-polling) attempt. The signature covers the method, the path, the query string (sent in the sorted, percent-encoded form it was signed in), the body's SHA-256 and every header the node sets (not `Cookie` or `User-Agent`). `X-Amz-Date` is added; for `s3`, so is `X-Amz-Content-Sha256`. A form-data body is encoded before it is signed. A signed request does not follow redirects, since a signature is only good for the URL it was made for: a 3xx comes back as the node's response.

A missing secret fails the node before anything is sent, for example "AWS Signature V4: secret AWS_SECRET_ACCESS_KEY is not set". In the [CLI](../../guides/ci.md), supply the secrets like any other.

### Digest

**Digest** is for servers that use HTTP Digest authentication ([RFC 7616](https://www.rfc-editor.org/rfc/rfc7616)). Set the username (placeholders work) and the password, a secret *name* stored as `{{secrets.NAME}}`.

The request goes out without credentials first. When the server answers `401` with a `WWW-Authenticate: Digest` challenge, the node computes the answer and sends the request once more with the `Authorization` header; the second response is the node's. A wrong password therefore ends in the server's second `401`. MD5 and SHA-256 are supported, with their `-sess` variants, with `qop=auth` (or no qop, for old servers); a server that offers only `qop=auth-int` fails the node with a message saying so. Every request, and every retry attempt, is challenged afresh, so a Digest request costs two round trips and sends its body twice. Like a signed request, it does not follow redirects.

Digest is not available on SSE stream nodes.

### JWT Bearer

**JWT Bearer** is for an API that accepts a token you sign yourself: a service account, a test identity provider, an API that verifies a shared secret. The node signs a fresh JWT for every request, and every retry attempt, and sends it as `Authorization: Bearer <token>`.

| Field | What it does |
| --- | --- |
| **Algorithm** | **HS256 (shared secret)**, **RS256 (RSA key)** or **ES256 (P-256 key)** |
| **Shared secret** / **Private key** | A secret *name*, stored as `{{secrets.NAME}}`; a literal is refused. A private key is PEM (PKCS#8, PKCS#1 or SEC1). A key whose line breaks were lost when it was pasted into the one-line secret field, or that spells them `\n`, is read correctly |
| **Payload** | The claims, a JSON object. Placeholders work as in a JSON body: inside a string the value is escaped, standing alone (`"sub": {{variables.userId}}`) it is inserted as a value. `iat` is set to the current time unless the payload sets it |
| **Extra header fields** | Optional JSON object, for example `{"kid": "key-1"}`. `alg` is always the chosen algorithm, `typ` defaults to `JWT` |
| **Expires in** | Seconds, five minutes for a new config. Adds `exp` = `iat` + this, unless the payload sets `exp`. Empty: no `exp` |
| **Header** / **Prefix** | Where the token goes: `Authorization` and `Bearer` by default. Another header (`X-Token`) and an empty prefix send the bare token |

Every signed token is masked as `<SECRET>` in run history, events and reports, like a secret, so an API that echoes it back does not leak it. A payload or header that is not a JSON object, a key that is not a PEM private key of the right kind, or a missing secret fails the node before anything is sent, for example "JWT: ES256 needs a P-256 EC private key".

## Body Types

The **Body** tab's **Body type** picker offers **None**, **JSON**, **Raw**, **Form-data**, **x-www-form-urlencoded**, **Binary**, **GraphQL**, **JSON-RPC** and **SOAP**. Placeholders work in any field.

| Body type | What it sends |
| --- | --- |
| **None** | No body |
| **JSON** | A formatted JSON body in a Monaco editor, with **Beautify** and `{{` autocomplete |
| **Raw** | Free text, sent as written |
| **Form-data** | Multipart rows; each row is **Text** or **File**, and has an include toggle |
| **x-www-form-urlencoded** | URL-encoded key/value rows |
| **Binary** | A file attached directly |
| **GraphQL** | A query, variables and an optional operation name |
| **JSON-RPC** | A JSON-RPC 2.0 method, params and optional notification |
| **SOAP** | A SOAP 1.1 or 1.2 envelope with an optional action |

### Files

A **Form-data** row of type **File**, and a **Binary** body of type **Local file path**, hold the path of a file on this computer. The file is read when the workflow runs.

A file inside a git folder (`.git`, or any folder that holds `HEAD`, `objects` and `refs`) is never sent: APIWeave does not ask about it, and the run does not start. A checkout inside such a folder, such as a worktree inside a bare clone, is not part of it.

A workflow can come from somebody else, through git or an import, so APIWeave asks before a run reads such a file. The dialog names every file the paths really lead to, and every host they go to, with `http` or `https` and the port. It also asks when an agent started the run.

An answer is about hosts, not full addresses: **it holds for every address on that host**. On a host that many people share, such as file storage, code hosting or a chat service, somebody who changes the workflow can send the same file to their own place on it without a new question. `http` and `https` count as different hosts.

- **Don't run** stops the run before it sends anything. It also answers for every other run started with it, such as the other rows of a data file. So does no answer within 2 minutes, also for a run an agent started.
- **Allow once** answers for this run, and for the same files and hosts in all rows of a data-driven or load run and all workflows of a project run.
- **Always allow in this workspace** is remembered on this computer, never in the repository or an export, until you delete the workspace. A workflow that later sends the file to another host asks again. An agent's runs have an answer of their own.

Some hosts are only known while the workflow runs, for example after a script or a redirect. The dialog says so when it can tell. Before a file goes to a host you were not shown, APIWeave asks again, and without a yes the step fails and the file is not sent.

What a host answers is no longer held to this: if it sends the file's content back, a later step can send that answer anywhere.

With many files or hosts, or long ones, APIWeave asks in turns. A file path longer than 400 characters or a host longer than 270 cannot be shown in full (Chinese and Japanese characters count twice), so the run is not started.

A file embedded as base64 is part of the workflow, so there is no question. In CI there is nobody to ask: see [files the tests may read](../../guides/ci.md#files-the-tests-may-read).

### GraphQL

Choose **GraphQL** as the body type to write a **Query**, its **Variables** and, optionally, an **Operation name**, in separate editors. The request is sent the way [GraphQL over HTTP](https://graphql.github.io/graphql-over-http/) describes:

- Any method but `GET` sends a JSON body, `{"query": "...", "variables": {...}, "operationName": "..."}`, with `Content-Type: application/json` unless you set one. Empty variables and operation name are left out.
- `GET` sends them as the `query`, `variables` (JSON text) and `operationName` query parameters, and no body.

Placeholders work in all three fields. The variables are a JSON template, like a JSON body: a placeholder inside a string (`"name": "{{variables.name}}"`) is escaped, and one standing alone (`"id": {{variables.userId}}`) is inserted as is, so it can be a number, a boolean or an object. Variables that are not a JSON object once filled fail the node with "GraphQL variables are not valid JSON" (or "must be a JSON object").

A GraphQL server usually answers `200` even when the operation failed, and puts the failures in an `errors` array. To fail on that, add an Assertion node rule `prev` · `response.body.errors` · **not exists**, or the same rule in a retry's `until`. Check the data with ordinary rules on `response.body.data.*`.

Postman collections import their GraphQL bodies as GraphQL. To turn a JSON body that already holds `{"query": ..., "variables": ...}` into one, copy the two values into the GraphQL editors.

### JSON-RPC

Choose **JSON-RPC** as the body type to call a [JSON-RPC 2.0](https://www.jsonrpc.org/specification) endpoint. The request is POSTed as `application/json`:

```json
{"jsonrpc": "2.0", "method": "subtract", "params": [42, 23], "id": 1}
```

- **Method** — the RPC method to invoke, e.g. `subtract` or `eth_blockNumber`. Placeholders are substituted.
- **Params** — a JSON template, like a JSON body. By-name parameters are an object (`{"minuend": 42, "subtrahend": 23}`); by-position parameters are an array (`[42, 23]`). A placeholder inside a string is escaped, and one standing alone is inserted as a value. Params that are not a JSON object or array once filled fail the node with "JSON-RPC params are not valid JSON" (or "must be a JSON object or array"). Leave empty for a method that takes none.
- **Send as a notification** — a notification omits the `id` member, and the server sends no response. Turn it on for fire-and-forget calls.

The `id` increases with each request in a run, so a server that correlates requests with responses sees unique ids. A server usually answers `200` even when the call failed, putting an `error` object with a `code` and `message` in the body. That fails the node with "JSON-RPC error -32601: Method not found". Turn **Allow error responses** on to let it pass instead, then check the error with ordinary rules on `response.body.error.code` and `response.body.error.message`. Batch requests are not supported.

### SOAP

Choose **SOAP** as the body type to send a SOAP envelope. **SOAP version** (`1.1` default, `1.2`) decides the Content-Type: 1.1 sends `text/xml` with a quoted `SOAPAction` header, 1.2 sends `application/soap+xml` with the action in the Content-Type parameter. **Action** and **Envelope** are substituted, and the envelope is sent exactly as written.

A SOAP Fault in the response fails the node (unless its status is the **Expected status**) with the fault's code and reason, and `response.fault` holds them. Read other fields with XPath extractors (`xpath://*[local-name()="Total"]/text()`), which parse the XML body on demand. Import a WSDL 1.1 document from **Import to add nodes → WSDL** to get one POST node per operation, addressed from its port's `soap:address` and pre-filled with an envelope skeleton. See [WSDL](../import.md#wsdl).

## Settings

The **Settings** tab holds the request's transport and failure behaviour.

| Setting | What it does |
| --- | --- |
| **Timeout** | Request timeout in seconds, 1 to 300 (default 30). It is the request's only deadline: a timed-out node fails with "Request timed out after Ns" |
| **Follow redirects** | Whether redirect responses are followed (on by default, at most 5 hops). A 303, or a 301/302 answering a POST, is followed with a bodiless GET; a 307/308 resends the method and body; when the redirect leaves the origin (another scheme, host or port), `Authorization`, `Cookie`, `Proxy-Authorization`, what the **Auth** tab added and any header that holds a secret are not sent on, and the step's result names them; a parameter that holds an API key or a secret is taken out of the new address when its value was in the query just sent, while one the server wrote itself stays; from `http` to `https` on the same host, on the default ports, only `Authorization`, `Cookie` and `Proxy-Authorization` are left behind. **Still sent on:** a plain header you typed, the body of a 307 or 308 with any secret in it, a secret in an `Accept*`, `User-Agent` or `Content-*` header the Auth tab did not set, a secret inside a longer value such as a `next=` address, and a secret shorter than 4 characters; a redirect from HTTPS to HTTP is refused |
| **SSL verify** | Whether the TLS certificate is verified (on by default) |
| **Use cookie jar** | On by default: the request sends the cookies earlier responses in this run set, and keeps the ones its own response sets. Off sends only the node's own cookie rows and stores nothing |
| **Continue on failure** | Whether a failed request lets the run continue down the outgoing edge |
| **Expected status** | Optional expected status code or comma-separated list. By default a node passes on any 2xx and fails on everything else. Set this to replace that rule entirely: the node passes only when the actual status matches one of the listed values, and fails otherwise, *even for a 2xx response*. This is how you assert a negative test ("the API must reject this with 409") on the request itself. A matched status renders as a green node showing the status text, for example `409 Conflict` |

**Expected status** replaces a `continueOnFail` flag plus a downstream assertion that pins a non-2xx status. `workflow_diagnose` suggests that migration when it sees that pattern.

The same tab holds **Retry**, **Contract check**, **Response schemas** and **Store response as variables**, described below.

## Retries and Polling

Workflows have no loops, so a request that has to be sent more than once says so itself, under **Retry**. This is how you test an async API: a `POST` that answers `202 Accepted`, then a `GET` on its status URL repeated until the job reports done.

| Retry field | What it does |
| --- | --- |
| **Retry this request** | Turns the retry configuration on. Off by default |
| **Max attempts** | Total requests, the first included (1 to 100). A new config starts at 5 |
| **Interval** | Milliseconds to wait between attempts. A new config starts at 2000 |
| **Backoff** | **Fixed** (default) waits the interval every time; **Exponential** doubles it after each attempt |
| **Max interval** | With exponential backoff, the longest a single wait may grow to |
| **Until** | Assertion rules, the same rules an Assertion node takes, checked against **this request's own response**: status, previous result (`response.body.status`), headers, cookies or variables. The request stops repeating once every rule passes |

With **Until** rules, a response that does not satisfy them, a network error and a timeout are all retried. With no rules, only a network error, a timeout or a 5xx response is retried; a 4xx is final. A request that could not be sent at all (a URL that is not http(s), a body that would not build) is never retried.

Each attempt is a full request: placeholders are filled and extractors run again. The node's result is the last attempt's response, plus the list of attempts (status code or error, and duration); the output panel shows the attempt count, and the canvas node shows a repeat icon with the number of sends once it took more than one (tooltip **Sent N times**). Whether the final response passes is still decided by the usual rule (any 2xx, or **Expected status**): **Until** decides when to stop, not whether the node passed. When the rules never hold the node fails with "Condition not met after N attempts", and without rules with "Failed after N attempts: HTTP 503" or the network error. Cancelling the run stops a retry mid-wait. Run reports and `apiweave run` list a retried node's attempts.

![Turning on Retry this request, adding an Until rule and seeing Sent 6 times on the node](https://apiweave.app/media/docs/http-retry-poll.webp)

A polling request for `{"status": "pending"}` → `{"status": "done"}`:

```json
"retry": {
  "maxAttempts": 20,
  "intervalMs": 2000,
  "until": [
    { "source": "status", "path": "", "operator": "equals", "expectedValue": 200 },
    { "source": "prev", "path": "response.body.status", "operator": "equals", "expectedValue": "done" }
  ]
}
```

## The Cookie Jar

Every run has its own cookie jar. A `Set-Cookie` on any response, including a redirect, is stored, and every later request in the run — the next hop of a redirect, the next node, an SSE stream — sends the cookies that match its URL, the way a browser does: by domain (a host-only cookie goes only to the host that set it, a `Domain` cookie to its subdomains too), by path, `Secure` only over HTTPS (or to localhost), and never after it expires or is deleted with `Max-Age=0`. `HttpOnly` and `SameSite` do not apply outside a browser. A login node that receives a session cookie therefore signs in every request after it, without extracting and re-sending it.

For this capture we used a small local test page on `127.0.0.1` that sets a currency cookie and reports it back; it is not a ShopFlow endpoint.

![Sending a request with Use cookie jar on to get EUR, then off to get the USD default from the small local test page](https://apiweave.app/media/docs/http-cookie-jar.webp)

The jar starts empty with each run. A Call workflow node shares its caller's jar both ways, so a login sub-workflow leaves the caller signed in. Each workflow of a project run and each iteration of a data-driven run is its own run, with its own jar. Turn **Use cookie jar** off on a node to send it without the session, for a negative test.

## Response Contract Checks

`responseSchemas` maps a status to the JSON Schema its body must match, and the node's **Contract check** mode decides whether and how that is checked. The mode's options are **Default (fail for imported endpoints)**, **Off**, **Warn** and **Fail**. **Default** means `fail` on a node imported from OpenAPI (it carries OpenAPI metadata) and `off` on any other node.

With the check on, the node picks the most specific key for the actual status — the exact code (`201`), then its class (`2XX`), then `default` — and validates the body against it. A status with no key at all is itself a contract violation: "Status 201 is not declared by the contract". Under **Fail** a violation fails the node ("Response does not match the schema for status 200"); under **Warn** it is recorded and shown but the node passes. Each violation says where in the body it is and why, in the output panel, in the HTML and JUnit reports (a warning on a passing node appears as a "Contract warning" line, in `system-out` for JUnit) and on the CLI console. The check runs on negative tests too: a request expecting `404` is checked against the `404` (or `4XX`) schema, so a negative test of an undeclared status needs **Warn** or **Off**.

![A contract check listing schema violations under the response in the node output](https://apiweave.app/media/screens/checks-contract-violation.webp)

`apiweave run --contract <off|warn|fail>` overrides every node's setting for the run. This is the one validation path: there is no separate check beside it.

[OpenAPI import](../import.md#response-schema-checks) fills this from the spec. On the **Settings** tab, **Contract check** sets the mode and **Response schemas** lists the statuses and removes one; edit a schema itself in the workflow's JSON. To check a schema from an Assertion node instead, use the `matchesSchema` operator.

## Extractors

**Store response as variables** on **Settings** holds the node's extractors: `{name, path}` pairs that pull values from the response into workflow variables. Each row shows the name, the path and what the path resolved to in the last response, so a path that no longer matches says so before the next run. Add one by hand with **Add manually**, or run the request and use the variable icon on a value in the response tree.

An extractor that finds no value passes the step with a warning. Set **When a value is missing** to **Fail the step** when later steps depend on it; see [When a value is missing](../variables-and-extractors.md#when-a-value-is-missing).

A node's own extractors are not available to itself; they are available to every later node in the run. See [Variables and Extractors](../variables-and-extractors.md).

## Scripts

The **Scripts** tab holds two optional JavaScript blocks, run in a sandbox:

- **Pre-request** runs after placeholders are resolved and auth is applied, just before the request is sent, and before every retry attempt. It can sign or rewrite the request.
- **Post-response** runs after the response, and can set variables and run custom tests.

See [Scripting](../scripting.md).

## The Response

A request that never gets a response fails with its network cause, such as "Network error: could not resolve host api.example.com (ENOTFOUND)", "connection refused", or a TLS failure naming the certificate problem. A server can also close a connection that it had kept open just as the next request is on its way to it; the step then fails with "Network error: connection to api.example.com was closed unexpectedly", and APIWeave does not send that request again unless [Retry](#retries-and-polling) tells it to.

The response body is kept up to 1 MiB. A larger body is cut there, the output panel shows **Body truncated to first 1 MB**, and the full size is recorded when the server declared one. A body that is not UTF-8 text (an image, a PDF) is stored base64-encoded and marked **Binary body (base64)**. The output panel also offers **Copy as cURL** and **Copy as fetch** for the request that produced the result.

**Handles:** one input, one output.

## What a Run Keeps of a Request

A run keeps what an HTTP request really sent, and the **Request** tab of the step's result shows it: the method and address, the headers and the body, after placeholders, auth, signing, cookies and the pre-request script, with the headers the HTTP client adds itself. `Host`, `Connection` and what a proxy adds for itself are not listed.

- A request that got no answer, refused or timed out, shows what it sent. When no connection was made at all, the tab says **Request not sent**. A request the HTTP client refuses before trying, such as one to a blocked port, shows its method and address only.
- After a redirect, the headers and body are those of the last request, and the tab says where it led. For a retried request they are the last attempt's.
- A text body is kept as it was sent, up to 1 MiB, and marked when it is cut. A form keeps its fields, and for a file its name, type and size. Any other binary body keeps its size only. File contents are never stored.
- A load run keeps no single request, so its first failures show the method and address only.

**Hidden as `<SECRET>`:**

- Every secret the run knows, wherever it appears, also when the request encodes it (JSON escapes, URL encoding, base64), and every token the run fetched or signed.
- `Authorization`, `Cookie` and every header or query parameter the **Auth** tab adds, whatever their value.
- **By name**, the value of a header, a query parameter or a body field whose name contains `token`, `secret`, `password`, `passwd`, `pwd`, `passphrase`, `api key`, `private key`, `access key`, `auth key`, `credential`, `session`, `signature`, `authorization`, `authentication`, `cookie` or `jwt`, or has `pass`, `passcode`, `pin`, `totp`, `otp`, `pw` or `creds` as a whole word, or `AccountKey`, `signingKey`, `encryptionKey`, `primaryKey` or `secondaryKey` as whole words, or ends in the word `auth`, as well as the names an export withholds. In an address also `code`, `ticket`, `SAMLResponse`, `key` and `sig`, and a user name and password before the host.

Hiding by name works in JSON, form-encoded, multipart, XML and GraphQL bodies, also JSON inside a form field, on a `name: value` line of its own and in a `{"name": …, "value": …}` pair. Only the value is replaced; the rest of the body stays as it was sent. An empty value, `null`, `true`, `false` and a `{{…}}` placeholder that nothing filled stay visible. A count of tokens stays visible: under a name that ends in `tokens` or `token_count`, such as `max_tokens`, `totalTokens` or `x-ratelimit-remaining-tokens`, a plain number is shown, and text is hidden as usual, also `"50"` in quotes in JSON. A name that only says something about a credential, such as `token_type` or `session_timeout`, is shown. To see a hidden value, look at the step, or at its row in your [data file](../data-driven-runs.md).

**Still visible:** a credential under any other name cannot be told from any other value, and neither can personal data. That includes the rows of a data file: a value from `{{data.…}}` is stored with the request that sent it unless its name hides it. A secret shorter than four characters is not masked either. Keep credentials in [secrets](../environments-and-secrets.md) or the **Auth** tab.

The request stays in run history. HTML and JUnit reports and run videos do not contain it. A connected agent can read the method, the address and a preview of the body, but never the request headers.

GraphQL, JSON-RPC and SOAP are HTTP requests and are kept the same way. gRPC, WebSocket and SSE steps keep their method and address only (gRPC also the target and RPC). The same names are hidden in a WebSocket or SSE address. The request for an OAuth token is not kept.

## Troubleshooting

- **If the node fails with "URL is required for HTTP request"**, the URL field is empty. Fill it in the editor's request bar or in the node body.
- **If a `{{secrets.*}}` reference in the URL fails the run**, secrets are refused in the URL. Move the value to a header, a cookie or the **Auth** tab.
- **If path variables do not fill**, the URL segment and the row key do not match. Use `{userId}` in the URL and a row named `userId`, with no colon.
- **If a retry ends with "Condition not met after N attempts"**, the **Until** rules never matched this request's own response. Check the path and the expected value against the response shown in the output panel.
- **If a retry ends with "Failed after N attempts: HTTP 503"**, no **Until** rules were set and the server kept answering 5xx. Add a condition, raise **Max attempts**, or fix the upstream.
- **If a session cookie is not sent to a later node**, the later node has **Use cookie jar** off, or the cookie belongs to another domain or path. Turn the switch on and check the response's `Set-Cookie`.
- **If a contract violation fails the node unexpectedly**, **Contract check** is **Fail** or **Default** on an imported node. Set **Warn** for a negative test of an undeclared status, or **Off** to skip the check.
- **If an OAuth 2.0 run fails saying to use Get token**, no token is stored for that secret, or it expired with no refresh token. Run **Get token** in the node editor and try again; a run never opens a browser.
- **If a Digest request sends the body twice**, that is the challenge flow: the first request gets `401`, the second carries the credentials. Use it on an idempotent endpoint.

## Related

- [Assertion Node](assertion.md)
- [Variables and Extractors](../variables-and-extractors.md)
- [Scripting](../scripting.md)
- [Environments and Secrets](../environments-and-secrets.md)
- [Import OpenAPI, HAR, cURL and WSDL](../import.md)
- [The Canvas](../canvas.md)
