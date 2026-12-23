import type { TutorialChapter } from "../../types";

/**
 * Chapter 2 — Requests and data. The HTTP request node, variables and
 * extractors, placeholders, environments and the secret store.
 */
export const requestsAndDataChapter: TutorialChapter = {
  id: "requests-and-data",
  title: "Requests and data",
  summary:
    "Configure real HTTP calls, pass data between steps, and scope values to environments and secrets.",
  lessons: [
    {
      id: "http-requests",
      chapterId: "requests-and-data",
      title: "Configure an HTTP request",
      summary:
        "Methods, URL and path variables, query params, headers, cookies, every auth scheme, bodies, timeouts, redirects, TLS, expected status and continue-on-failure.",
      outcome:
        "You can build any request the node supports, including negative tests and file uploads, and copy it out as a cURL command.",
      keywords: [
        "http",
        "request",
        "method",
        "url",
        "query",
        "headers",
        "cookies",
        "auth",
        "bearer",
        "basic",
        "api key",
        "oauth 2.0",
        "oauth",
        "aws signature v4",
        "sigv4",
        "digest",
        "jwt",
        "jwt bearer",
        "body",
        "json",
        "form-data",
        "urlencoded",
        "binary",
        "graphql",
        "json-rpc",
        "soap",
        "upload",
        "timeout",
        "redirect",
        "tls",
        "expected status",
        "curl",
      ],
      durationMinutes: 9,
      prerequisites: ["A workflow with an HTTP request node on the canvas."],
      steps: [
        {
          title: "Choose the method and URL",
          instruction:
            "Open the node. The method selector on the request bar offers GET, POST, PUT, DELETE, PATCH, HEAD and OPTIONS. Type the URL beside it.",
          detail:
            "The URL accepts placeholders such as {{env.BASE_URL}}/users. A {{secrets.*}} reference in the URL is refused by the runner, so keep credentials in headers or the auth section.",
        },
        {
          title: "Add query parameters",
          instruction:
            "Open the Params tab and add key/value rows. Each row has an active toggle; the Full URL preview shows the assembled URL with placeholders highlighted.",
        },
        {
          title: "Add path variables",
          instruction:
            "In the node's expanded inline body, use the Path variables field with the hint Use {name} in URL. Set the URL to /users/{id} and the row to id=42.",
          detail:
            "Path variables substitute named segments in the URL path rather than appending a query string. The runner and the Postman importer both use this braced form, {id}.",
        },
        {
          title: "Add headers and cookies",
          instruction:
            "Open the Headers tab and add key/value rows. Open the Cookies tab and add single-line key=value cookies.",
          detail:
            "Both accept placeholders, for example Authorization: Bearer {{variables.token}}.",
        },
        {
          title: "Configure authorization",
          instruction:
            "Open the Auth tab and pick an Auth type: “None”, “Bearer token”, “Basic auth”, “API key”, “OAuth 2.0”, “AWS Signature V4”, “Digest” or “JWT Bearer”. Bearer, Basic and API key are the simple schemes; API key also sets where the key is added, Header or Query. The other four are covered in the Sign requests lesson.",
          detail:
            "A secret field takes the name of a secret, stored as {{secrets.NAME}}, never the value itself. These credentials stay with the workflow.",
        },
        {
          title: "Set a request body",
          instruction:
            "Open the Body tab and choose a body type: None, JSON, Raw, Form-data, x-www-form-urlencoded, Binary, GraphQL, JSON-RPC or SOAP. Fill in the matching fields.",
          detail:
            "JSON gets a formatting helper and a Monaco editor. Form-data supports per-field rows and file uploads. Binary attaches a file directly. GraphQL takes a query, variables and an operation name; JSON-RPC and SOAP are covered in the lesson on gRPC, WebSocket, SOAP and JSON-RPC.",
        },
        {
          title: "Tune request settings",
          instruction:
            "Open the Settings tab. Set Timeout (seconds, 1–300), and toggle Follow redirects and SSL verify.",
          detail:
            "Both Follow redirects and SSL verify are on by default. Timeout defaults to 30 seconds. Use cookie jar is also on by default and is covered in the Retries, polling and cookie jar lesson.",
        },
        {
          title: "Assert a negative test with Expected status",
          instruction:
            "In the same Settings tab, fill Expected status with a code or list such as 409 or 409, 422.",
          detail:
            "Setting Expected status replaces the default any-2xx rule entirely: the node passes only when the actual status matches one of your values, and fails even on a 2xx. Use it to assert that an API rejects bad input.",
        },
        {
          title: "Override failure behaviour for this node",
          instruction:
            "Toggle Continue on failure in the Settings tab to let this node's failure not stop the workflow.",
        },
        {
          title: "Copy the request as cURL",
          instruction:
            "After a run, open the node's output panel and use Copy as cURL to put the configured request on your clipboard.",
        },
      ],
      example: {
        caption: "A configured POST with a secret header",
        language: "http",
        code: "POST {{env.BASE_URL}}/orders\nHeaders:\n  Content-Type: application/json\n  Authorization: Bearer {{secrets.API_TOKEN}}\nBody (JSON):\n  { \"itemId\": \"{{variables.itemId}}\", \"qty\": 1 }\nTimeout: 30s   Follow redirects: on   SSL verify: on",
      },
      expectedResult:
        "The node runs the configured request and reports the status code. A request that matches Expected status passes even when that code is a non-2xx such as 409.",
      troubleshooting: [
        {
          title: "A placeholder arrives as literal text",
          instruction:
            "A workflow variable, a prev reference or a data column with no value stays as written. Confirm the name and namespace, and that an upstream node extracted it. An unset env or secret stops the run before it is sent instead.",
        },
        {
          title: "The body is rejected before it is sent",
          instruction:
            "A placeholder inside JSON often leaves invalid JSON when unresolved. Resolve the variable first, or add a fallback value.",
        },
        {
          title: "Expected status passes a code you did not intend",
          instruction:
            "Expected status replaces the 2xx default, so an empty or malformed value behaves differently. Enter codes between 100 and 599.",
        },
      ],
      relatedLessonIds: [
        "variables-extractors",
        "assertions",
        "protocols",
        "environments",
        "secrets",
        "http-auth",
        "http-retries",
      ],
    },
    {
      id: "http-auth",
      chapterId: "requests-and-data",
      title: "Sign requests: OAuth 2.0, AWS SigV4, Digest and JWT",
      summary:
        "Every auth scheme the HTTP request node offers, the fields each one needs, where secrets live, and what a run does when a token, challenge or signature needs to be produced.",
      outcome:
        "You can sign a request with OAuth 2.0, AWS Signature V4, Digest or JWT Bearer, and know which credentials are secret names rather than values.",
      keywords: [
        "auth",
        "authorization",
        "oauth 2.0",
        "oauth",
        "client credentials",
        "authorization code",
        "pkce",
        "aws signature v4",
        "sigv4",
        "access key",
        "digest",
        "jwt",
        "jwt bearer",
        "hs256",
        "rs256",
        "es256",
        "bearer",
        "basic auth",
        "api key",
        "secret name",
        "token",
      ],
      durationMinutes: 9,
      prerequisites: [
        "A workflow with an HTTP request node.",
        "At least one workspace secret for any scheme whose field asks for a secret name.",
      ],
      steps: [
        {
          title: "Open the Auth tab",
          instruction:
            "Open the HTTP request node and switch to Auth. The Auth type picker offers None, Bearer token, Basic auth, API key, OAuth 2.0, AWS Signature V4, Digest and JWT Bearer.",
          detail:
            "Bearer, Basic and API key are the simple schemes. The other four build or fetch credentials at run time.",
        },
        {
          title: "Use a secret name, never a value",
          instruction:
            "In any field that asks for a secret, type the secret's name. The node stores {{secrets.NAME}} and the secret store supplies the value at run time.",
          detail:
            "Characters a secret name cannot hold are dropped as you type, so the field cannot hold a literal credential. API key and Basic auth fields accept ordinary placeholders too, but a credential still belongs in a secret.",
        },
        {
          title: "Configure OAuth 2.0 client credentials",
          instruction:
            "Choose OAuth 2.0, set Grant type to Client credentials, and fill Token URL, Client ID, Client secret, and optionally Scope and Audience. Under Client authentication, choose Basic auth header or Client ID and secret in body.",
          detail:
            "Client credentials is headless, so it runs in the app and in the CLI. A token is reused until 30 seconds before it expires, and a 401 makes the node fetch a fresh token and send the request once more.",
        },
        {
          title: "Sign in with authorization code (PKCE)",
          instruction:
            "Switch Grant type to Authorization code (PKCE). Add the Authorization URL and name the secret in Store token in secret, then click Get token and sign in in the browser that opens. Clear token deletes the stored token.",
          detail:
            "Register http://127.0.0.1/callback as the provider's redirect URI. A run never opens a browser: when no token is stored, or it expired with no refresh token, the node fails and says to use Get token.",
        },
        {
          title: "Sign with AWS Signature V4",
          instruction:
            "Choose AWS Signature V4 and fill Access key ID, Secret access key, Region and Service. Add Session token when the credentials are temporary.",
          detail:
            "The secret access key and session token are secret names; the access key ID, region and service accept placeholders. The request is signed last, over exactly what is sent, and again on every retry attempt. A signed request does not follow redirects.",
        },
        {
          title: "Answer a Digest challenge",
          instruction:
            "Choose Digest, enter the Username and the Password secret name. The node sends the request, answers the server's 401 Digest challenge, and sends it once more with the Authorization header.",
          detail:
            "The second response is the node's, so a wrong password ends in the server's second 401. Digest does not follow redirects and is not available on SSE stream nodes.",
        },
        {
          title: "Sign a JWT yourself",
          instruction:
            "Choose JWT Bearer, pick Algorithm HS256, RS256 or ES256, name the Shared secret or Private key, write the Payload claims, and optionally set Extra header fields, Expires in, Header and Prefix.",
          detail:
            "A fresh token is signed for every request and retry attempt, and masked in run results like a secret. A private key is PEM; lost line breaks, or \\n written literally, are read correctly.",
        },
      ],
      example: {
        caption: "Four ways to sign the same request",
        language: "text",
        code: "OAuth 2.0          grant=client_credentials  token URL + client ID + secret\nAWS Signature V4   region=eu-west-1  service=execute-api  secret name=AWS_SECRET_ACCESS_KEY\nDigest             username=alice  password={{secrets.API_PASSWORD}}\nJWT Bearer         alg=ES256  private key={{secrets.JWT_KEY}}  payload={\"sub\":\"{{variables.userId}}\"}",
      },
      expectedResult:
        "The request arrives signed the way the API expects, the credential is never written into the workflow, and a missing secret or a failed token request fails the node before the request is sent.",
      troubleshooting: [
        {
          title: "An OAuth 2.0 run fails and says to use Get token",
          instruction:
            "No token is stored for that secret, or it expired with no refresh token. Open the node, click Get token, sign in, and run again. A run never opens a browser.",
        },
        {
          title: "A Digest request ends in a second 401",
          instruction:
            "The username or password is wrong, or the server offers only qop=auth-int, which is not supported. The second response is the real answer, so read its body.",
        },
        {
          title: "AWS Signature V4 fails before sending",
          instruction:
            "A required secret name has no value, or the region or service is empty. The error names the missing piece, for example secret AWS_SECRET_ACCESS_KEY is not set.",
        },
        {
          title: "JWT Bearer rejects the key",
          instruction:
            "The algorithm and the key kind must match. ES256 needs a P-256 EC private key, RS256 an RSA key, and HS256 a shared secret. Use PEM for a private key.",
        },
        {
          title: "A secret field will not keep the value you typed",
          instruction:
            "The field takes a name, not a value. Add the credential on the Secrets page, then type its name here; the node stores the {{secrets.NAME}} reference.",
        },
      ],
      relatedLessonIds: [
        "http-requests",
        "secrets",
        "http-retries",
        "placeholders-functions",
      ],
    },
    {
      id: "http-retries",
      chapterId: "requests-and-data",
      title: "Retries, polling and the cookie jar",
      summary:
        "Repeat a request until a condition holds, ride out network errors and 5xx, choose fixed or exponential backoff, and let the run's cookie jar carry a session between steps.",
      outcome:
        "You can poll an async API from a single node, tell a final failure from a retried one, and test a protected endpoint with or without the session cookie.",
      keywords: [
        "retry",
        "poll",
        "polling",
        "until",
        "max attempts",
        "interval",
        "backoff",
        "exponential",
        "cookie jar",
        "cookies",
        "session",
        "login",
        "set-cookie",
        "202 accepted",
      ],
      durationMinutes: 7,
      prerequisites: [
        "The HTTP request lesson, or an HTTP request node that already runs.",
        "For polling, an endpoint that reports a job's status in its body.",
      ],
      steps: [
        {
          title: "Turn retry on",
          instruction:
            "Open the request node's Settings tab and find the Retry card. Switch Retry this request on.",
          detail:
            "A new retry starts at Max attempts 5 and Interval 2000 ms. The card lives on Settings beside Contract check and Store response as variables.",
        },
        {
          title: "Set the attempt budget and wait",
          instruction:
            "Set Max attempts from 1 to 100, the first request included, and Interval in milliseconds. Choose Backoff Fixed or Exponential; Exponential doubles the wait after each attempt.",
          detail:
            "With Exponential, Max interval caps a single wait. Fixed is the default and waits the same interval every time.",
        },
        {
          title: "Add Until rules to poll",
          instruction:
            "Under Until, add assertion rules checked against this request's own response, for example status equals 200 and prev response.body.status equals done. The request stops repeating once every rule passes.",
          detail:
            "Until reads this node's response, not an upstream one. With rules, a response that does not satisfy them, a network error and a timeout are all retried. Without rules, only a network error, a timeout or a 5xx is retried; a 4xx is final.",
        },
        {
          title: "Read the final verdict",
          instruction:
            "Open the node after the run. The output panel shows the attempt count and each attempt's status or error, and the canvas node shows a repeat icon with the number of sends once it took more than one (tooltip Sent N times).",
          detail:
            "Until decides when to stop, not whether the node passes. The final response still has to satisfy the 2xx rule or Expected status. A run that never satisfies the rules fails with Condition not met after N attempts.",
        },
        {
          title: "Let a login sign in later requests",
          instruction:
            "Leave Use cookie jar on, the default, on the login request and on the requests after it. A Set-Cookie on any response is stored, and later requests send the matching cookies.",
          detail:
            "The jar starts empty with each run. A cookie row on a node wins over a jar cookie of the same name. A Call workflow node shares its caller's jar both ways, so a login sub-workflow leaves the caller signed in.",
        },
        {
          title: "Test without the session",
          instruction:
            "Turn Use cookie jar off on one node to send only its own cookie rows and store nothing. That is how you check that an endpoint rejects an unauthenticated call.",
          detail:
            "Each workflow of a project run and each iteration of a data-driven run is its own run, with its own jar. Cookies do not leak between them.",
        },
        {
          title: "Stop a retry that is still waiting",
          instruction:
            "Click Cancel while the run is in flight. Cancelling stops a retry mid-wait and records the node as skipped.",
        },
      ],
      example: {
        caption: "Poll a 202 until the job reports done",
        language: "json",
        code: "{\n  \"retry\": {\n    \"maxAttempts\": 20,\n    \"intervalMs\": 2000,\n    \"backoff\": \"exponential\",\n    \"maxIntervalMs\": 30000,\n    \"until\": [\n      { \"source\": \"status\", \"path\": \"\", \"operator\": \"equals\", \"expectedValue\": 200 },\n      { \"source\": \"prev\", \"path\": \"response.body.status\", \"operator\": \"equals\", \"expectedValue\": \"done\" }\n    ]\n  }\n}",
      },
      expectedResult:
        "The request repeats until the job reports done, the node's result lists every attempt, the final response decides pass or fail, and later requests carry the session cookie a login response set.",
      troubleshooting: [
        {
          title: "A retry fails with Condition not met after N attempts",
          instruction:
            "The Until rules never matched this request's own response. Check the path and expected value against the response in the output panel, and raise Max attempts if the job is simply slow.",
        },
        {
          title: "A retry fails with Failed after N attempts: HTTP 503",
          instruction:
            "No Until rules were set and the server kept answering 5xx. Add a condition, raise the attempt budget, or fix the upstream.",
        },
        {
          title: "A 4xx is not retried",
          instruction:
            "Without Until rules, a 4xx is final on purpose. Add Until rules if the 4xx is transient for your API, or use Expected status when the rejection is the result you want.",
        },
        {
          title: "A session cookie is missing on a later request",
          instruction:
            "Check that Use cookie jar is on for both nodes, and that the cookie's domain and path match the later URL. A cookie row with the same name on the later node replaces the jar's value.",
        },
        {
          title: "A login sub-workflow does not sign in the caller",
          instruction:
            "Call workflow shares the caller's jar, but each iteration of a data-driven run and each workflow of a project run has its own. A separate run does not inherit the earlier run's cookies.",
        },
      ],
      relatedLessonIds: [
        "http-requests",
        "http-auth",
        "variables-extractors",
        "call-workflow",
      ],
    },
    {
      id: "variables-extractors",
      chapterId: "requests-and-data",
      title: "Chain requests with extracted data",
      summary:
        "Workflow variables, extractors from JSON bodies, headers and cookies, saving values straight from a response, and ordering.",
      outcome:
        "You can pull a token out of one response and send it in the next request as {{variables.name}}.",
      keywords: [
        "variables",
        "extractors",
        "extract",
        "jsonpath",
        "xpath",
        "response",
        "chain",
        "token",
        "login",
        "store response",
      ],
      durationMinutes: 7,
      prerequisites: [
        "The HTTP request lesson, or familiarity with configuring a request.",
      ],
      steps: [
        {
          title: "Add a variable by hand",
          instruction:
            "Open the side panel's Variables tab, click Add variable, and enter a name and value. Save it.",
          detail:
            "The name is the segment after the dot, so a variable named token is used as {{variables.token}}.",
        },
        {
          title: "Capture a value from a response",
          instruction:
            "Run the workflow once so the HTTP node holds a response. Open the node, switch the response to the Tree tab, hover the row you want, and click the variable icon beside the copy icon.",
          detail:
            "Accept or edit the suggested name and press Enter. The row keeps a {{name}} chip, and clicking that chip removes the variable again.",
        },
        {
          title: "Write an extractor path by hand",
          instruction:
            "Open the node's Settings tab, find Store response as variables, and click Add manually. Enter a name such as token and a path such as response.body.access_token.",
          detail:
            "A dot path starts with response. because it reads the node's response object. A path starting with $ is RFC 9535 JSONPath over the same result, such as $.response.body.items[?@.active].id, and one starting with xpath: reads an XML body, such as a SOAP response.",
        },
        {
          title: "Use the extracted value downstream",
          instruction:
            "Add a later HTTP node and reference the variable in a header, for example Authorization: Bearer {{variables.token}}.",
          detail:
            "A node's own extractors are not available to itself; they are available to every later node in the run.",
        },
        {
          title: "Extract from headers and cookies too",
          instruction:
            "Use paths such as response.headers.content-type, response.headers.set-cookie, or response.statusCode to capture non-body values.",
        },
        {
          title: "Confirm the value after a run",
          instruction:
            "Open the Variables tab after the run. Each row shows the resolved value, including values written by extractors, so you can confirm the path matched.",
          detail:
            "The Settings tab of the HTTP node counts what the node stores and lists each entry with what it captured from the last response.",
        },
        {
          title: "Mind the order",
          instruction:
            "Place any node that consumes a variable downstream of the node that produces it. A reference before the extractor runs resolves to literal text.",
        },
      ],
      example: {
        caption: "Login, extract, reuse",
        language: "text",
        code: "HTTP request: POST /login  ->  200 { \"access_token\": \"abc123\" }\nExtractor:\n  name = token\n  path = response.body.access_token\nLater node:\n  Authorization: Bearer {{variables.token}}",
      },
      expectedResult:
        "The Variables panel shows the extracted value after the run, and the downstream request sends it in place of the placeholder.",
      troubleshooting: [
        {
          title: "An extractor did not set a value",
          instruction:
            "The path does not match the real response shape. Inspect the response body for the exact field name and casing; arrays are zero-based. The step passes with a warning; set When a value is missing to Fail the step if later steps depend on the value.",
        },
        {
          title: "{{variable.token}} resolves to nothing",
          instruction:
            "The namespace is plural: use {{variables.token}}.",
        },
        {
          title: "A variable is empty in a later branch",
          instruction:
            "After a Merge, address a specific branch with an index, for example {{prev[0].response.body.id}}.",
        },
      ],
      relatedLessonIds: [
        "http-requests",
        "placeholders-functions",
        "assertions",
        "visual-debugging",
      ],
    },
    {
      id: "placeholders-functions",
      chapterId: "requests-and-data",
      title: "Placeholders and dynamic functions",
      summary:
        "The five namespaces, direct node references, substitution order, missing values, and every dynamic function.",
      outcome:
        "You can choose the right namespace for a value, predict which one wins, and generate fresh test data on every run.",
      keywords: [
        "placeholders",
        "variables",
        "env",
        "prev",
        "secrets",
        "functions",
        "uuid",
        "timestamp",
        "random",
        "substitution",
        "unresolved",
      ],
      durationMinutes: 8,
      prerequisites: ["At least one workflow with a variable or environment."],
      steps: [
        {
          title: "Use the five namespaces",
          instruction:
            "Reference env values as {{env.NAME}}, workflow variables as {{variables.name}}, the previous node's result as {{prev.response.body.field}}, secrets as {{secrets.NAME}}, and the current row of a data-driven run as {{data.column}}.",
          detail:
            "Placeholders work in URLs, query params, headers, cookies, bodies and assertion expected values. The HTTP method and timeout are taken literally, and an assertion's path is not templated.",
        },
        {
          title: "Address a specific node by id",
          instruction:
            "Use {{<nodeId>.response.body.field}} to read a particular node's result without relying on prev adjacency.",
        },
        {
          title: "Know that namespaces are explicit",
          instruction:
            "Each namespace is chosen by its prefix, so {{variables.token}} and {{secrets.token}} are two different references, not one name that resolves to whichever wins. There is no collision to reason about: write the prefix for the source you actually mean.",
          detail:
            "The runner checks the prefix (secrets., env., variables., prev, then a node id) and resolves only that source. Nothing is tried in a fallback order, so a reference whose key is missing reads nothing rather than a same-named value from another namespace.",
        },
        {
          title: "Know which missing values stop a run",
          instruction:
            "A run that would read an unset {{env.NAME}} or {{secrets.NAME}} is refused before anything is sent. The Missing environment variables and secrets dialog lists each one, and you fix it there: Open environments or Edit for a variable, Add secret or Set value for a secret.",
          detail:
            "A workflow variable, prev or data value that is not there does not stop the run. The reference stays as literal text, and the run records it per node so the misspelled key is visible. In an assertion's expected value an unresolved template fails with a template-unresolved reason code rather than a value mismatch.",
        },
        {
          title: "Generate fresh data with functions",
          instruction:
            "Insert a function call like {{uuid()}} or {{randomString(12)}} into any interpolated field. Use the side panel's Functions tab to search functions and copy examples.",
        },
        {
          title: "Use the string and number generators",
          instruction:
            "randomString(length) alphanumeric, randomAlpha(length) letters only, randomNumeric(length) digits only, randomHex(length) hex, randomEmail() an address, and randomNumber(size) a numeric string.",
          detail:
            "Defaults: randomString and randomAlpha 10, randomNumeric 10, randomHex 16, randomNumber 6.",
        },
        {
          title: "Use the date and time functions",
          instruction:
            "uuid(), timestamp() in Unix seconds, iso_timestamp(), date(format) with a strftime pattern, futureDate(days, format), and pastDate(days, format).",
          detail:
            "Date formats default to %Y-%m-%d; directives include %Y, %m, %d, %H, %M, %S.",
        },
        {
          title: "Pick randomly from a list",
          instruction:
            "Use randomChoice(options) with a comma-separated list, for example {{randomChoice(staging,production,local)}}.",
          detail:
            "Write the options without wrapping quotes: the resolver splits the call on commas and strips surrounding quotes per argument, so a quoted list is parsed as several arguments and only the first is used.",
        },
      ],
      example: {
        caption: "Functions and namespaces together",
        language: "text",
        code: "Request id:   {{uuid()}}\nRecipient:    user_{{randomNumber(4)}}@test.com\nEnv base:     {{env.BASE_URL}}/orders/{{variables.orderId}}\nPrior status: {{prev.response.statusCode}}\nCredential:   {{secrets.API_KEY}}",
      },
      expectedResult:
        "Each placeholder is substituted before the request is sent and functions produce a fresh value on every run. A missing environment variable or secret stops the run before it is sent; any other unresolved reference remains visible as literal text in the field.",
      troubleshooting: [
        {
          title: "A run stops with Missing environment variables and secrets",
          instruction:
            "An env or secret key the workflow reads has no value. Click Add secret or Set value to save the secret, or use Open environments or Edit to add the environment variable, then run again.",
        },
        {
          title: "A function's output looks like the raw call",
          instruction:
            "The placeholder was not evaluated. Check the field supports substitution and the function name is spelled exactly.",
        },
        {
          title: "A function returns the same value across runs",
          instruction:
            "Placeholders resolve at run time, so re-run the workflow to get a fresh value.",
        },
        {
          title: "randomChoice returns an empty string",
          instruction:
            "The options argument was empty. Pass a non-empty comma-separated list.",
        },
        {
          title: "A date format is ignored",
          instruction:
            "Use strftime directives. Literal characters outside the directives pass through unchanged.",
        },
      ],
      relatedLessonIds: [
        "variables-extractors",
        "environments",
        "secrets",
        "assertions",
      ],
    },
    {
      id: "environments",
      chapterId: "requests-and-data",
      title: "Environments and inheritance",
      summary:
        "Selecting an environment, the workspace default, variable maps, import and export, base inheritance with overrides and cycle limits, and the per-environment spec URL.",
      outcome:
        "You can run one workflow against staging or production by switching environments, share variables through a base environment, and move variables in and out as files.",
      keywords: [
        "environment",
        "env",
        "variables",
        "default",
        "inheritance",
        "base environment",
        "override",
        "import variables",
        "export .env",
        "swagger url",
        "staging",
        "production",
      ],
      durationMinutes: 8,
      prerequisites: ["A workflow with at least one {{env.*}} reference."],
      steps: [
        {
          title: "Create an environment",
          instruction:
            "Open Settings → Environments and click New environment. Give it a Name, an optional Description, an optional Swagger doc URL, and add variable rows.",
          detail:
            "Variables are plain key/value strings or numbers. Type a Variable name and Value, then click Add variable. Common patterns are BASE_URL, API_VERSION, TIMEOUT_SECONDS and feature flags.",
        },
        {
          title: "Reference its variables",
          instruction:
            "Use the values anywhere a placeholder is allowed, for example {{env.BASE_URL}}/users or {{env.BASE_URL}}/orders/{{variables.orderId}}.",
        },
        {
          title: "Select the environment for a run",
          instruction:
            "Open a workflow and pick an environment from the canvas toolbar selector before clicking Run. Its first option is No environment.",
          detail:
            "The selected environment is the one whose variables feed {{env.*}} and whose secret store wins the scope chain. The environment you pick is remembered on this machine and preselected for new workflows.",
        },
        {
          title: "Set a default environment",
          instruction:
            "In Settings → Environments, click Set as default (the star) on an environment's row. The workspace's default carries a Default badge, and setting another one moves it.",
          detail:
            "Project runs preselect the workspace default, and it is saved with the workspace when it syncs to a Git repository. A workflow run still uses the environment chosen on the canvas toolbar, or none. Picking an environment there is also remembered on this machine and preselected for new workflows.",
        },
        {
          title: "Inherit from a base environment",
          instruction:
            "In the environment editor, set Base environment to another environment in the same workspace. Your environment then defines only what differs.",
          detail:
            "At run time the whole chain merges from the root down, with each descendant overriding the names it redefines. The editor lists the chain under Inherited variables, read-only and labelled from <name>, and marks a name you override as overridden below.",
        },
        {
          title: "Know the inheritance limits",
          instruction:
            "Plain variables only: secrets are not inherited and still resolve environment → workspace. Loops are refused, and chains are followed at most 8 levels deep.",
        },
        {
          title: "Import and export variables",
          instruction:
            "In the editor, use Import variables… to read a .env file, a flat JSON object or a Postman environment. Each row is marked New, Changed, Replaces secret or Unchanged, and a Secret toggle stores a value in the environment's secret store.",
          detail:
            "Changed and Replaces secret rows are written only with Overwrite existing values (otherwise they are kept) on. Secrets are stored at once; plain variables join the form, so click Save changes. Export .env downloads the plain variables and never a secret.",
        },
        {
          title: "Copy or move an environment",
          instruction:
            "Use Duplicate Staging from the row's icon buttons to name a copy and pick its destination workspace, or Move Staging to another workspace to move it.",
          detail:
            "A copy keeps the variables and description but not the secrets, and is never the workspace default. A move clears the selections and base links that point at it in the workspace it leaves, and its environment-scoped secrets travel with it.",
        },
        {
          title: "Pin a Swagger doc URL",
          instruction:
            "Paste a spec URL into the environment's Swagger doc URL field to enable Refresh from OpenAPI spec in the canvas toolbar for that environment.",
        },
        {
          title: "Delete safely",
          instruction:
            "Deleting an environment is immediate, but deleting the workspace default is refused until you set a different environment as the default.",
          detail:
            "Environment-scoped secrets are deleted with the environment; workspace secrets are untouched.",
        },
      ],
      example: {
        caption: "A chain merged from the root down",
        language: "text",
        code: "base            HOST=api.example.com   REGION=us   TIMEOUT=30\n  staging       HOST=api.staging.example.com\n       staging-eu   REGION=eu\n\nRunning against staging-eu resolves:\n  HOST=api.staging.example.com  (from staging)\n  REGION=eu                     (from staging-eu)\n  TIMEOUT=30                    (from base)",
      },
      expectedResult:
        "The same workflow targets different hosts by switching environments, and an environment with a base shows the merged effective set without running anything.",
      troubleshooting: [
        {
          title: "A run stops with Missing environment variables and secrets",
          instruction:
            "The selected environment does not define a key the workflow reads, or defines it as null. Click Open environments or Edit in the dialog, add the variable, and run again.",
        },
        {
          title: "An inherited variable does not reach the run",
          instruction:
            "Check the chain in the editor. A locally defined name overrides the inherited one, and only rows shown in the inherited section are in the effective set.",
        },
        {
          title: "A base environment is missing from the picker",
          instruction:
            "It is either this environment itself or one whose chain leads back here; both would form a cycle and are excluded on purpose.",
        },
        {
          title: "Delete is disabled on an environment",
          instruction:
            "It is the workspace default. Change isDefault in the workspace repository so another environment carries it, then open the workspace again.",
        },
      ],
      relatedLessonIds: ["secrets", "openapi", "http-requests", "settings"],
      destination: { label: "Manage environments", path: "environments" },
    },
    {
      id: "secrets",
      chapterId: "requests-and-data",
      title: "Secrets and the encrypted store",
      summary:
        "Workspace and environment scopes, the environment-first chain, write-only values, the details card, duplicating and moving a secret, masking, and resolution confidence.",
      outcome:
        "You can store an API key without ever exposing it, reference it as {{secrets.NAME}}, and see whether it resolved.",
      keywords: [
        "secret",
        "secrets",
        "encrypted",
        "libsodium",
        "write-only",
        "scope",
        "masking",
        "api key",
        "credential",
        "resolution",
      ],
      durationMinutes: 8,
      prerequisites: ["A workflow that needs an API key or token."],
      steps: [
        {
          title: "Add a secret",
          instruction:
            "Open Settings → Secrets and click Add secret. In the Add workspace secret dialog, enter a Secret name such as HTTPBIN_AUTH and the Secret value, then click Add secret.",
          detail:
            "There is no scope picker: the secret is stored in the current workspace. The renderer encrypts the value against the install's public key with a Libsodium sealed box before the write request leaves, and the main process never receives plaintext.",
        },
        {
          title: "Reference it in a request",
          instruction:
            "Add a header such as Authorization: Bearer {{secrets.HTTPBIN_AUTH}} and run the workflow.",
          detail:
            "Type {{ in any field that accepts placeholders and an autocomplete list opens with your variables, environment values, and secret names — secret values are never shown. Pick HTTPBIN_AUTH from the list instead of typing the full path by hand.",
        },
        {
          title: "Understand the scope chain",
          instruction:
            "Know that {{secrets.NAME}} resolves through a fixed chain: the selected environment's store first, then the workspace store. The first scope that declares the key wins.",
          detail:
            "The chain is read-only: a secret can be overwritten or deleted through the write flow, but never read back.",
        },
        {
          title: "Choose the right scope",
          instruction:
            "Use the Secrets page for a key any workflow in the workspace can use. For a key only workflows selecting one environment should see, open that environment's editor, click Manage under Secrets and choose Add secret.",
          detail:
            "Manage in the environment's Secrets section lists its names with Set value and a remove button, and Add secret creates a new one. Environment secrets resolve only for runs that select the environment, and are deleted with it.",
        },
        {
          title: "Read the details card",
          instruction:
            "A secret row shows the name and Updated <date>. Select it for the details card: Workspace, Key name, Status Set · encrypted and write-only, Created, Updated and Key ID.",
          detail:
            "Neither the row nor the card shows the value or the ciphertext.",
        },
        {
          title: "Duplicate or move a secret",
          instruction:
            "Use Duplicate to another scope to copy the value under a new name, or Move to another workspace to move it. A name already taken at the destination is refused rather than overwritten.",
          detail:
            "Both place the secret in the destination workspace's workspace scope. A duplicate carries the encrypted value, so deleting one copy does not revoke the other.",
        },
        {
          title: "Check resolution confidence",
          instruction:
            "After a run, open the HTTP node's response panel and read the Secrets row, or the run view's Secrets used summary. Each badge reads NAME · environment, NAME · workspace, or NAME · missing.",
          detail:
            "A green environment or workspace badge means it resolved; a red missing badge means no scope held the key when the run read it. A {{secrets.NAME}} placeholder is checked before the run instead.",
        },
        {
          title: "Know where secrets never travel",
          instruction:
            "Secret values are scrubbed before any result is persisted, never appear in .aweproject exports, never leave this machine, and are never returned by any read API or MCP tool.",
          detail:
            "Only values the run took from {{secrets.*}} are masked. A value a site puts in an address itself (a sign-in code, a signed download link, a session id in the URL) is not one of your secrets, so run history keeps it as it was, and agents connected over MCP can read it unless its query parameter is named like a credential (such as access_token): agents get that value withheld, and the fragment dropped, in every address. Report files leave the query out of every address.",
        },
      ],
      example: {
        caption: "Write, reference, verify",
        language: "text",
        code: "1. Add secret   Add workspace secret   name=HTTPBIN_AUTH\n2. Reference    Authorization: Bearer {{secrets.HTTPBIN_AUTH}}\n3. Run          request goes out with the decrypted value\n4. Verify       response panel shows: HTTPBIN_AUTH . workspace (green)",
      },
      expectedResult:
        "The upstream service receives the decrypted value, the value never appears in the canvas or run history, and the resolution badge reports which scope supplied it.",
      troubleshooting: [
        {
          title: "A run stops with Missing environment variables and secrets",
          instruction:
            "No scope in the chain holds that key, or the value that wins is blank. Click Add secret or Set value on the dialog row, add the key on the Secrets page, or add it to the environment with Add secret under Manage in its Secrets section.",
        },
        {
          title: "Secrets cannot be decrypted after restoring or moving the database",
          instruction:
            "Restore keyfile.json from the same backup as the database. It is sealed by your OS keychain, so on another machine re-enter the secrets instead.",
        },
        {
          title: "You need a stored value back",
          instruction:
            "Values cannot be read back or shown. Enter the value again in Secret value through the write flow, or use Duplicate to another scope to reuse it without retyping it.",
        },
        {
          title: "A secret is missing from the Secrets page",
          instruction:
            "It is environment-scoped. Open its environment's editor and click Manage in the Secrets section.",
        },
      ],
      relatedLessonIds: ["environments", "http-requests", "visual-debugging", "mcp"],
      destination: { label: "Manage secrets", path: "secrets" },
    },
    {
      id: "scripts",
      chapterId: "requests-and-data",
      title: "Scripts before and after a request",
      summary:
        "The Scripts tab: a pre-request script that signs or rewrites the request, a post-response script that sets variables and checks the response, the aw API, and the sandbox's sync-only limits.",
      outcome:
        "You can sign a request before it is sent, keep a computed value for the next node, fail a node on a custom check, and say what a script can and cannot touch.",
      keywords: [
        "script",
        "scripts",
        "pre-request",
        "post-response",
        "javascript",
        "signature",
        "hmac",
        "sandbox",
        "quickjs",
        "test",
        "aw.request",
        "aw.response",
      ],
      durationMinutes: 8,
      prerequisites: [
        "An HTTP request node on the canvas.",
        "A signing secret such as SIGNING_KEY, set on the Secrets page.",
      ],
      steps: [
        {
          title: "Open the Scripts tab",
          instruction:
            "Select an HTTP request node and open the Scripts tab, between Cookies and Settings. It has a Scripts card with a Pre-request script editor, a Post-response script editor and a Time limit, and a Script API card below that lists the aw API with a copyable example of each script.",
          detail:
            "Both editors highlight JavaScript and hold at most 100,000 characters each. Only an HTTP request node has this tab; stream, gRPC and browser nodes do not.",
        },
        {
          title: "Sign the request before it is sent",
          instruction:
            "In Pre-request script, timestamp the request and add its signature to aw.request.headers with aw.crypto.hmacSha256 and aw.secrets.get(\"SIGNING_KEY\").",
          detail:
            "The script runs after placeholders are resolved and the request is built, so it signs exactly what goes out, and it runs again before every retry attempt. AWS Signature V4 is the exception: that request is signed after the script.",
        },
        {
          title: "Keep a value for the next node",
          instruction:
            "In Post-response script, read aw.response.json() and pass a field on with aw.variables.set, then reference it in the next node as {{variables.name}}.",
          detail:
            "The post-response script runs once, after the last attempt's response and its extractors, and only when a response came back. A value you set is not available to the request that has already been sent.",
        },
        {
          title: "Check the response from the script",
          instruction:
            "Call aw.test(name, fn) with an aw.expect check inside, such as aw.expect(aw.response.status).toBe(201). A test passes unless fn throws, and a failed test fails the node.",
          detail:
            "aw.expect has toBe, toEqual, toContain, toMatch, toBeGreaterThan, toBeLessThan, toBeTruthy and toBeDefined, plus .not. The callbacks must be synchronous: returning a promise fails the test.",
        },
        {
          title: "Read the result in the output panel",
          instruction:
            "Run the node and open its output panel. Above the response, the Pre-request script and Post-response script sections show each run time, an x/y tests passed badge, any error, and the console output.",
          detail:
            "The same results travel into run history and reports, and a failed test is counted in the MCP run summary and named in JUnit output.",
        },
        {
          title: "Know the sandbox",
          instruction:
            "Treat a script as synchronous JavaScript with no network, file system, timers or require. It may run for 1 second by default (up to 30,000 ms on Time limit) and use 32 MB; a runaway script fails the node, not the app.",
          detail:
            "Each script gets a fresh sandbox, so nothing left on globalThis reaches the next script. Secrets are readable only as aw.secrets.get(\"NAME\") with a literal name.",
        },
        {
          title: "Read a secret safely",
          instruction:
            "Get the signing key with aw.secrets.get(\"SIGNING_KEY\") and never write the value into the script.",
          detail:
            "The run resolves the names it finds in the script before it starts, masks the value as <SECRET> in results, and lists it on the approval dialog if an agent starts the run.",
        },
      ],
      example: {
        caption: "Sign one request, then feed the next",
        language: "text",
        code: "Pre-request script\n  const timestamp = String(Date.now())\n  aw.request.headers[\"X-Timestamp\"] = timestamp\n  aw.request.headers[\"X-Signature\"] = aw.crypto.hmacSha256(\n    aw.secrets.get(\"SIGNING_KEY\"), timestamp + aw.request.url)\n\nPost-response script\n  aw.variables.set(\"orderId\", aw.response.json().id)\n\nNext node's URL\n  GET {{env.BASE_URL}}/orders/{{variables.orderId}}",
      },
      expectedResult:
        "The signed request goes out with the timestamp and signature the target expects, the next node uses the id the response carried, and the node fails with a readable test name when a custom check does not hold.",
      troubleshooting: [
        {
          title: "The node fails with Pre-request script failed",
          instruction:
            "Read the line and column in the error. The script must leave aw.request with a string method, a non-empty string URL, string header values, and a string or null body.",
        },
        {
          title: "aw.secrets.get returns undefined",
          instruction:
            "The name is not a literal string in the script, or no scope holds it. Write aw.secrets.get(\"SIGNING_KEY\") with quotes, and set the secret on the Secrets page or in the node's environment.",
        },
        {
          title: "A script times out",
          instruction:
            "Scripts cannot wait: there is no await, setTimeout or fetch. Cut the work down, or raise Time limit, which is capped at 30,000 ms.",
        },
        {
          title: "A pre-request check fails and nothing is sent",
          instruction:
            "That is how a failed aw.test in a pre-request script behaves: the request is not sent and the changes to aw.request are discarded. Fix the test, or move a response check to the post-response script.",
        },
        {
          title: "A variable set by the script is missing in the next node",
          instruction:
            "Check the name and that the node reads {{variables.name}}. The value must also be JSON, and a post-response script only passes it to nodes that run after this one.",
        },
      ],
      relatedLessonIds: [
        "http-requests",
        "variables-extractors",
        "secrets",
        "assertions",
        "runs-history",
      ],
    },
  ],
};
