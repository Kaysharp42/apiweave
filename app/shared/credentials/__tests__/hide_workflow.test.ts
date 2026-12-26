import { describe, expect, it } from "vitest"
import { hideWorkflowCredentials } from "../hide_workflow"

const X = "Zq7hunter2Wx"
const json = JSON.stringify
const hidden = (value: unknown, key?: string): string => json(hideWorkflowCredentials(value, "<R>", key))
const config = (node: Record<string, unknown>): string => hidden({ nodes: [{ config: node }] })

describe("hideWorkflowCredentials", () => {
  it.each([
    "pass", "user_pass", "userPass", "db_pass", "passcode", "pin", "totp", "otp", "pw", "creds", "auth",
    "AccountKey", "signingKey", "encryptionKey",
  ])("hides a value named %s", (name) => {
    expect(config({ body: json({ [name]: X }) })).not.toContain(X)
    expect(config({ url: `https://x.test/?${name}=${X}` })).not.toContain(X)
    expect(hidden({ variables: { [name]: X } })).not.toContain(X)
  })

  it.each([
    "bypass", "pinned", "compass", "author", "token_type", "sessionTimeout", "sort_key", "Idempotency-Key", "clientAuth",
  ])("keeps a value named %s readable", (name) => {
    expect(config({ body: json({ [name]: X }) })).toContain(X)
    expect(config({ headers: [{ key: name, value: X }] })).toContain(X)
  })

  it.each<[string, Record<string, unknown>]>([
    ["a query with a quote", { url: `https://x.test/?password=my'${X}` }],
    ["a query with a space", { url: `https://x.test/?password=my ${X}` }],
    ["a query with a backslash", { url: `https://x.test/?password=my\\${X}` }],
    ["a query with <", { url: `https://x.test/?sig=a<${X}` }],
    ["a query with a double quote", { url: `https://x.test/?password=a"${X}` }],
    ["a query starting with =", { url: `https://x.test/?password==${X}` }],
    ["a login with a quote", { url: `https://u:a'${X}@x.test/` }],
    ["a login with a space", { url: `https://u:a ${X}@x.test/` }],
    ["a login with a double quote", { url: `https://u:a"${X}@x.test/` }],
    ["a login with a backslash and <", { url: `https://u:a\\<${X}@x.test/` }],
    ["a login inside a body", { body: json({ dsn: `postgres://u:a'${X}@db/x` }) }],
    ["a form value with a double quote", { body: `password=a"${X}` }],
    ["a form value with <", { body: `user=a&password=a<${X}` }],
    ["a form value that starts quoted", { body: `password="a" ${X}&b=1` }],
    ["a form value that starts with =", { body: `password==${X}` }],
    ["text before a reference", { headers: [{ key: "Authorization", value: `${X} {{env.A}}` }] }],
    ["text after a reference", { headers: [{ key: "Authorization", value: `{{env.A}}${X}` }] }],
    ["text after a reference in a JSON body", { body: `{"password": "{{env.A}}${X}"}` }],
    ["text after an unquoted reference", { body: `{"password": {{env.A}}${X}}` }],
    ["text after a reference in a form", { body: `password={{env.A}}${X}&b=1` }],
    ["a YAML line", { body: `user: a\npassword: ${X}\n` }],
    ["a line of plain text", { body: `password: ${X}` }],
    ["a line that starts with a reference", { body: `password: {{env.A}}${X}` }],
    ["a STOMP header", { messages: [{ type: "text", data: `CONNECT\nlogin:a\npasscode:${X}\n\n` }] }],
    ["a {name, value} pair in a body", { body: json({ fields: [{ name: "password", value: X }] }) }],
    ["a {key, type, value} pair in a body", { body: json([{ key: "password", type: "text", value: X }]) }],
    ["a {name, value} row", { rows: [{ name: "password", value: X }] }],
    ["a postResponse script", { scripts: { postResponse: `const password = "${X}"` } }],
    ["a percent-encoded name in an address", { url: `https://x.test/?p%61ssword=${X}` }],
    ["a percent-encoded name in a form", { body: `pass%77ord=${X}` }],
    ["a percent-encoded name that only an address has", { url: `https://x.test/?si%67=${X}` }],
    ["a query of an address that starts with a reference", { url: `{{env.BASE}}/login?password=a ${X}` }],
    ["a query of an address in a variable", { variables: { base: `https://x.test/?password=a'${X}` } }],
    ["a cookie beside a scheme word", { cookies: [{ key: "a", value: `Bearer {{env.A}}` }, { key: "b", value: X }] }],
    ["a form row that is not ticked", { formDataEntries: [{ key: "password", value: X, active: false }] }],
    ["an expected value object", { assertions: [{ path: "response.body", operator: "equals", expectedValue: { password: X } }] }],
    ["an object expected under a token", { assertions: [{ path: "response.body.token", operator: "equals", expectedValue: { v: X } }] }],
    ["text under a name that counts tokens", { body: json({ token_count: X }) }],
    ["an indexed assertion path", { assertions: [{ path: "response.body.otp[0]", operator: "equals", expectedValue: X }] }],
    ["a schema default", { responseSchemas: { 200: { properties: { password: { default: X } } } } }],
    ["a schema const", { responseSchemas: { 200: { properties: { password: { const: X } } } } }],
    ["a schema enum", { responseSchemas: { 200: { properties: { password: { enum: [X] } } } } }],
    ["a matchesSchema const", { assertions: [{ path: "response.body", operator: "matchesSchema", expectedValue: { properties: { password: { const: X } } } }] }],
    ["a matchesSchema enum under a token path", { assertions: [{ path: "response.body.token", operator: "matchesSchema", expectedValue: { enum: [X] } }] }],
    ["a checked text", { action: "expect-text", locator: { kind: "testId", value: "api-token" }, text: X }],
    ["a PEM key", { body: json({ cert: `-----BEGIN PRIVATE KEY-----\nMIIE${X}\n-----END PRIVATE KEY-----` }) }],
    ...["ghp_", "xoxb-", "sk-proj-"].map((shape): [string, { body: string }] => [`a ${shape} key`, { body: json({ note: `${shape}${X}` }) }]),
    ["an AWS access key id", { body: json({ note: "AKIAIOSFODNN7EXAMPLE" }) }],
  ])("hides %s, leaving nothing of it behind", (_, node) => {
    const out = config(node)
    expect(out).not.toContain(X)
    expect(out).not.toContain("AKIAIOSFODNN7EXAMPLE")
    expect(out).toContain("<R>")
  })

  it.each(["API key", "Private key", "PIN", "OTP", "Pass"])("hides what a browser types into %s", (label) => {
    expect(config({ action: "fill", locator: { kind: "label", value: label }, value: X })).not.toContain(X)
    expect(config({ action: "fill", locator: { kind: "css", value: "input", within: { kind: "text", value: label } }, value: X })).not.toContain(X)
  })

  it.each([
    ["a scheme word beside a reference", { headers: [{ key: "Authorization", value: "Bearer {{login.response.body.token}}" }] }],
    ["a form value that is a reference", { body: "user=a&password={{env.P}}" }],
    ["a line that is a reference", { body: "password: {{env.P}}" }],
    ["a GraphQL alias on its own line", { graphql: { query: "query {\n  password: pw\n}" } }],
    ["a title that starts with a name", { label: "Auth: log in" }],
    ["a message that only mentions a password", { assertions: [{ path: "response.body.error", operator: "contains", expectedValue: "Invalid password: try again" }] }],
    ["a count under a token path", { assertions: [{ path: "response.body.otp", operator: "count", expectedValue: 3 }] }],
    ["the types in a matchesSchema assertion", { assertions: [{ path: "response.body.token", operator: "matchesSchema", expectedValue: { type: "string", minLength: 10 } }] }],
    ["an expression in a script", { scripts: { postResponse: "const token = aw.response.json().token" } }],
  ])("keeps %s as it is", (_, node) => {
    expect(config(node)).toBe(json({ nodes: [{ config: node }] }))
  })

  it("hides a cookie that is more than a reference", () => {
    expect(config({ cookies: [{ key: "a", value: "Bearer {{env.A}}" }] })).not.toContain("Bearer")
  })

  it("hides a JSON Web Token and keeps what is written before it", () => {
    expect(hidden({ note: "id-eyJhbGci.eyJzdWIi.sig end" })).toBe(json({ note: "id-<R> end" }))
  })

  // Each of these takes seconds, or for ever, where a pattern is tried again at every place.
  it.each([
    ["many eyJ", { body: "eyJ-".repeat(50_000) }],
    ["references in a login without an @", { url: `https://${"{{a}}".repeat(40)}` }],
    ["references in a login inside a text", { body: `see //${"{{a}}".repeat(40)} ` }],
  ])("reads %s in linear time", (_, node) => {
    const started = performance.now()
    config(node)
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
