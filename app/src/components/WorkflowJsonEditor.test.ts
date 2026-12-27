import { describe, expect, it } from "vitest";
import { hideWorkflowCredentials } from "@shared/credentials/hide_workflow";

const sanitizeWorkflowJsonForPrompt = (workflow: unknown) => hideWorkflowCredentials(workflow, "<REDACTED>");

describe("sanitizeWorkflowJsonForPrompt — AI prompt export redaction", () => {
  it("redacts auth.bearer.token, auth.basic.password, auth.apiKey.value structurally", () => {
    const node = {
      config: {
        auth: {
          type: "apiKey",
          bearer: { token: "raw-bearer-token" },
          basic: { username: "alice", password: "hunter2" },
          apiKey: { key: "X-API-Key", value: "raw-secret-value", addTo: "header" },
        },
      },
    };
    const sanitized = sanitizeWorkflowJsonForPrompt(node) as typeof node;
    expect(sanitized.config.auth.bearer.token).toBe("<REDACTED>");
    expect(sanitized.config.auth.basic.password).toBe("<REDACTED>");
    expect(sanitized.config.auth.basic.username).toBe("alice");
    expect(sanitized.config.auth.apiKey.value).toBe("<REDACTED>");
    expect(sanitized.config.auth.apiKey.key).toBe("X-API-Key");
  });

  it("redacts secret-shaped header/cookie values but keeps other key-value pairs", () => {
    const node = {
      config: {
        headers: [
          { key: "Authorization", value: "Bearer super-secret" },
          { key: "Accept", value: "application/json" },
        ],
      },
    };
    const sanitized = sanitizeWorkflowJsonForPrompt(node) as typeof node;
    expect(sanitized.config.headers[0]).toEqual({ key: "Authorization", value: "<REDACTED>" });
    expect(sanitized.config.headers[1]).toEqual({ key: "Accept", value: "application/json" });
  });

  it("keeps the digits of a token count in a header, query or form row, and nothing else under such a name", () => {
    const rows = [{ key: "max_tokens", value: "100" }];
    const config = { headers: rows, queryParams: rows, formDataEntries: rows, urlEncodedEntries: rows };

    expect(sanitizeWorkflowJsonForPrompt(config)).toEqual(config);
    expect(
      sanitizeWorkflowJsonForPrompt({
        headers: [{ key: "max_tokens", value: "abc" }, { key: "access_token", value: "100" }],
        cookies: rows,
        max_tokens: "100",
      }),
    ).toEqual({
      headers: [{ key: "max_tokens", value: "<REDACTED>" }, { key: "access_token", value: "<REDACTED>" }],
      cookies: [{ key: "max_tokens", value: "<REDACTED>" }],
      max_tokens: "<REDACTED>",
    });
  });

  it("redacts top-level secret-shaped variable keys", () => {
    const workflow = { variables: { apiToken: "raw-token-value", label: "keep me" } };
    const sanitized = sanitizeWorkflowJsonForPrompt(workflow) as typeof workflow;
    expect(sanitized.variables.apiToken).toBe("<REDACTED>");
    expect(sanitized.variables.label).toBe("keep me");
  });

  const sanitize = <T>(workflow: T): T => sanitizeWorkflowJsonForPrompt(workflow) as T;

  it("hides named values at any depth of a JSON body, which stays JSON", () => {
    const body = JSON.stringify({ users: [{ name: "alice", password: "hunter2", otp: 123456 }], credentials: { user: "a", pass: "b" } });
    const unquoted = '{"token": {{variables.token}}, "clientSecret": "{{secrets.NAME}}", "apiKey": "raw-key", "authorization": "Bearer {{variables.token}}"}';
    const sanitized = sanitize({ config: { body, second: unquoted } }).config;

    expect(JSON.parse(sanitized.body)).toEqual({ users: [{ name: "alice", password: "<REDACTED>", otp: "<REDACTED>" }], credentials: "<REDACTED>" });
    expect(sanitized.second).toBe('{"token": {{variables.token}}, "clientSecret": "{{secrets.NAME}}", "apiKey": "<REDACTED>", "authorization": "Bearer {{variables.token}}"}');
  });

  it("hides named values in form, multipart, XML and GraphQL text and in form rows", () => {
    const config = {
      body: "grant_type=password&password=hunter2&client_secret={{secrets.NAME}}",
      multipart: '--b\r\nContent-Disposition: form-data; name="password"\r\n\r\nhunter2\r\n--b--',
      soap: { envelope: "<Login><wsse:Password>hunter2</wsse:Password></Login>" },
      graphql: { query: 'mutation($password: String!) { login(password: "hunter2", token: $password) }', variables: '{"password": "hunter2"}' },
      formDataEntries: [{ key: "pwd", value: "hunter2" }],
    };

    expect(sanitize(config)).toEqual({
      body: "grant_type=password&password=<REDACTED>&client_secret={{secrets.NAME}}",
      multipart: '--b\r\nContent-Disposition: form-data; name="password"\r\n\r\n<REDACTED>\r\n--b--',
      soap: { envelope: "<Login><wsse:Password><REDACTED></wsse:Password></Login>" },
      graphql: { query: 'mutation($password: String!) { login(password: "<REDACTED>", token: $password) }', variables: '{"password": "<REDACTED>"}' },
      formDataEntries: [{ key: "pwd", value: "<REDACTED>" }],
    });
  });

  it("hides the login and the credential parameters of an address", () => {
    const config = {
      url: "https://alice:p@ss@example.test/a?access_token=abc&page=2&sig=f00#id_token=xyz",
      templated: "{{env.BASE_URL}}/a?key=abc&token={{variables.token}}",
      referenced: "https://{{variables.user}}:{{ secrets.NAME }}@example.test/",
      queryParams: [{ key: "code", value: "abc" }, { key: "page", value: "2" }],
      path: "$.items[?@.token=='abc']",
    };

    expect(sanitize(config)).toEqual({
      url: "https://<REDACTED>@example.test/a?access_token=<REDACTED>&page=2&sig=<REDACTED>#id_token=<REDACTED>",
      templated: "{{env.BASE_URL}}/a?key=<REDACTED>&token={{variables.token}}",
      referenced: "https://{{variables.user}}:{{ secrets.NAME }}@example.test/",
      queryParams: [{ key: "code", value: "<REDACTED>" }, { key: "page", value: "2" }],
      path: "$.items[?@.token=='abc']",
    });
  });

  it("keeps references and token addresses in auth settings and headers", () => {
    const config = {
      auth: {
        bearer: { token: "{{variables.token}}" },
        apiKey: { key: "X-Custom", value: "raw", addTo: "header" },
        oauth2: { tokenUrl: "https://example.test/token", authorizationUrl: "https://example.test/authorize", clientSecret: "{{secrets.NAME}}" },
        awsSigV4: { secretAccessKey: "pasted-by-hand" },
      },
      headers: [{ key: "Authorization", value: "Bearer {{secrets.NAME}}" }, { key: "X-Token", value: "{{data.token}}" }],
    };

    expect(sanitize(config)).toEqual({
      ...config,
      auth: { ...config.auth, apiKey: { key: "X-Custom", value: "<REDACTED>", addTo: "header" }, awsSigV4: { secretAccessKey: "<REDACTED>" } },
    });
  });

  it("hides every cookie value that is not a reference alone", () => {
    const cookies = [{ key: "theme", value: "abc" }, { key: "a", value: "x{{variables.a}}" }, { key: "b", value: "{{variables.b}}" }];

    expect(sanitize({ cookies }).cookies.map((cookie) => cookie.value)).toEqual(["<REDACTED>", "<REDACTED>", "{{variables.b}}"]);
  });

  it("hides all that a workflow variable holds under a credential's name", () => {
    const variables = { login: { password: 1234 }, credentials: { user: "a", other: ["b"] }, max_tokens: 100 };

    expect(sanitize({ variables }).variables).toEqual({
      login: { password: "<REDACTED>" },
      credentials: { user: "<REDACTED>", other: ["<REDACTED>"] },
      max_tokens: 100,
    });
  });

  it("hides what an assertion or condition compares a credential with", () => {
    const assertions = [
      { source: "prev", path: "body.password", operator: "equals", expectedValue: "hunter2" },
      { source: "cookies", path: "a", operator: "equals", expectedValue: "abc" },
      { source: "prev", path: "body.token", operator: "type", expectedValue: "string" },
      { source: "prev", path: "body.name", operator: "equals", expectedValue: "alice" },
      { field: "token", operator: "equals", value: "abc" },
    ];

    expect(sanitize({ assertions }).assertions.map((item) => item.expectedValue ?? item.value)).toEqual([
      "<REDACTED>", "<REDACTED>", "string", "alice", "<REDACTED>",
    ]);
  });

  it("hides what a browser step types into a password field", () => {
    const steps = [
      { action: "fill", locator: { kind: "label", value: "Password" }, value: "hunter2" },
      { action: "fill", locator: { kind: "css", value: "#f2" }, description: "The API token", value: "abc" },
      { action: "fill", locator: { kind: "label", value: "Name" }, value: "alice" },
    ];

    expect(sanitize(steps).map((step) => step.value)).toEqual(["<REDACTED>", "<REDACTED>", "alice"]);
  });

  it("hides the quoted credentials of a script or proto file and keeps the code", () => {
    const scripts = { preRequest: 'const password = "hunter2";\nconst token = aw.response.json().token;\naw.request.headers["Authorization"] = "abc";' };
    const protoFiles = { "auth.proto": "message Login { string password = 2; }" };

    expect(sanitize({ scripts, protoFiles })).toEqual({
      scripts: { preRequest: 'const password = "<REDACTED>";\nconst token = aw.response.json().token;\naw.request.headers["Authorization"] = "<REDACTED>";' },
      protoFiles,
    });
  });

  it("hides a credential by its shape under any name, and keeps extractor paths", () => {
    const workflow = {
      body: '{"note": "eyJh.eyJi.c2ln", "n": 1}',
      extractors: { token: "response.body.token" },
      outputMapping: { token: "sessionToken" },
    };

    expect(sanitize(workflow)).toEqual({ ...workflow, body: '{"note": "<REDACTED>", "n": 1}' });
  });

  it("hides the example of a credential in a response schema, and an uploaded file's content", () => {
    const workflow = {
      responseSchemas: { "200": { properties: { password: { type: "string", example: "hunter2" } } } },
      fileUploads: [{ type: "base64", value: "aGVsbG8=" }, { type: "path", value: "/tmp/a.txt" }],
    };

    expect(sanitize(workflow)).toEqual({
      responseSchemas: { "200": { properties: { password: { type: "string", example: "<REDACTED>" } } } },
      fileUploads: [{ type: "base64", value: "<REDACTED>" }, { type: "path", value: "/tmp/a.txt" }],
    });
  });

  it("leaves the workflow it was given as it was", () => {
    const workflow = { variables: { password: "hunter2" }, nodes: [{ config: { body: '{"password":"hunter2"}' } }] };
    const before = structuredClone(workflow);

    sanitize(workflow);

    expect(workflow).toEqual(before);
  });
});
