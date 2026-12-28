import { describe, expect, it } from "vitest"
import { hideCredentialShapes } from "../credentials"
import { findMarkedPlaces, hideWorkflowCredentials } from "../hide_workflow"

const X = "Zq7hunter2Wx"
const json = JSON.stringify
const hidden = (value: unknown, key?: string): string => json(hideWorkflowCredentials(value, "<R>", key))
const config = (node: Record<string, unknown>): string => hidden({ nodes: [{ config: node }] })

describe("hideWorkflowCredentials", () => {
  it.each([
    "pass", "user_pass", "userPass", "db_pass", "passcode", "pin", "totp", "otp", "pw", "creds", "auth",
    "AccountKey", "signingKey", "encryptionKey", "primaryKey", "primary_key", "secondaryKey",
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
    ["a PEM key with header lines", { body: `-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-256-CBC,0F\n\nMIIE${X}\n-----END RSA PRIVATE KEY-----` }],
    ["a PGP private key block in a JSON body", { body: json({ key: `-----BEGIN PGP PRIVATE KEY BLOCK-----\nComment: made-up test key\n\nlQOY${X}\n=abcd\n-----END PGP PRIVATE KEY BLOCK-----` }) }],
    ...["ghp_", "xoxb-", "sk-proj-"].map((shape): [string, { body: string }] => [`a ${shape} key`, { body: json({ note: `${shape}${X}` }) }]),
    ["an AWS access key id", { body: json({ note: "AKIAIOSFODNN7EXAMPLE" }) }],
    ["a query row that only an address names", { queryParams: [{ key: "code", value: X }] }],
    ["an element named SECRET with children", { body: `<SECRET><v>${X}</v></SECRET>` }],
    ["an element named SECRET with CDATA", { body: `<SECRET><![CDATA[${X}]]></SECRET>` }],
    ["an element named SECRET with no end", { body: `<SECRET>${X}` }],
    ["an element named SECRET inside another", { body: `<SECRET>${X}<SECRET>a</SECRET></SECRET>` }],
    ["an element named SECRET with no end before a closed one", { body: `<SECRET>${X} <SECRET>a</SECRET>` }],
    ["a typed password of several words", { action: "fill", locator: { kind: "label", value: "Password" }, value: `correct horse ${X}` }],
    ["a login after a reference with spaces, in a text", { body: json({ note: `go to https://{{ env.U }}:${X}@x.test now` }) }],
    ["a GraphQL default in quotes under a type named as a credential", { graphql: { query: `query ($password: Password = "${X}") { a }` } }],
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
    ...["Basic", "Token", "ApiKey", "api-key", "Digest", "JWT", "SSO", "OAuth", "Key"].map((word): [string, Record<string, unknown>] =>
      [`the scheme word ${word} beside a reference`, { headers: [{ key: "Authorization", value: `${word} {{env.T}}` }] }]),
    ["a header under a name that only an address hides", { headers: [{ key: "code", value: "abc" }] }],
    ["a title in a name field", { name: "Auth: log in" }],
    ["proto files by their file names", { protoFiles: { "auth_token.proto": "message A { int32 id = 1; }" } }],
    ["a login with no password", { url: "https://{{env.U}}:@x.test/" }],
    ["a count in an address", { url: "https://x.test/?max_tokens=100" }],
    ["an expression in a script at the start of its line", { scripts: { preRequest: "token=getToken()" } }],
    ["a GraphQL variable's type on its own line", { body: "query A(\n$password: String!\n) { x }" }],
    ["GraphQL types named as credentials, with defaults", { graphql: { query: "query ($auth: Auth = none, $n: [Token] = []) { me(auth: $auth) { id } }" } }],
    ["such a type in a JSON body", { body: json({ query: "query ($auth: Auth = none) { id }" }) }],
    ["a count of a list of tokens", { assertions: [{ path: "response.body.tokens.length", operator: "gt", expectedValue: 0 }] }],
    ["a message of the page at a password field", { action: "expect-text", locator: { kind: "css", value: ".password-error" }, text: "Password is required" }],
  ])("keeps %s as it is", (_, node) => {
    expect(config(node)).toBe(json({ nodes: [{ config: node }] }))
  })

  // One pass writes the mark and the next one reads it, within one call too: it must not take it for text.
  describe.each(["<SECRET>", "<REDACTED>"])("with the mark %s", (mark) => {
    const key = `ghp_${X}`
    it.each<[string, Record<string, unknown>]>([
      ["an address", { url: `https://x.test/a?token=abc&page=${key}&sort=KEPT` }],
      ["a JSON body", { body: json({ password: "abc", note: key, after: "KEPT" }) }],
      ["a form", { body: `password=abc&note=${key}&after=KEPT` }],
      ["an encoded form field", { body: `data=%3Ca%3E&note=%3C${mark.slice(1, -1)}%3E&after=KEPT` }],
      ["XML", { body: `<a><password>abc</password><note>${key}</note><after>KEPT</after></a>` }],
      ["a script", { scripts: { preRequest: `const url = "https://x.test/?token=abc"\nconst note = "${key}"\nconst after = "KEPT"` } }],
      ["YAML", { body: `password: abc\nnote: ${key}\nafter: KEPT\n` }],
      ["an element named as the mark is", { body: `<SECRET>abc</SECRET><after>KEPT</after>` }],
    ])("changes nothing in %s that is masked, and keeps what follows", (_, node) => {
      const once = hideWorkflowCredentials(node, mark)
      expect(hideWorkflowCredentials(once, mark)).toStrictEqual(once)
      expect(json(once)).toContain("KEPT")
      expect(json(once)).not.toContain("abc")
    })
  })

  it("keeps what follows a quoted value on a line of a text that is no form", () => {
    expect(config({ body: '# note\ntoken="abc" retries=3' })).toContain("retries=3")
  })

  it("finds a mark that is written percent-encoded, in any case", () => {
    expect(findMarkedPlaces({ a: ["x?y=%3cSecret%3e"] }, "<SECRET>")).toEqual(["a[0]"])
  })

  it.each(["#/login", "#/orders/42", "#top", "#/list?page=2", "#/docs#intro", "#:~:text=a%20b"])(
    "keeps the fragment %s", (fragment) => {
      const node = { url: `https://app.test/${fragment}` }
      expect(hideWorkflowCredentials(node, "<REDACTED>")).toStrictEqual(node)
    })

  it.each([
    ["#access_token=abc&state=x", "#access_token=<REDACTED>&state=x"],
    ["#/reset?token=abc", "#/reset?token=<REDACTED>"],
    ["#/a/eyJa.eyJb.cc", "#/a/<REDACTED>"],
    ["#view=eyJa.eyJb.cc&page=2", "#view=<REDACTED>&page=2"],
    // What the address rules cannot take apart is hidden whole.
    ["#access_token%3Dabc", "#<REDACTED>"],
    ["#state=x&access_token%3Dabc", "#<REDACTED>"],
    ["#%2Freset%3Ftoken%3Dabc", "#<REDACTED>"],
    ["#/cb/access_token=abc", "#<REDACTED>"],
    ["#/a;token=abc", "#<REDACTED>"],
    ["#to=/a?token=abc", "#<REDACTED>"],
    ["#/a?next=/b?token=abc", "#<REDACTED>"],
    ["#access token=abc", "#<REDACTED>"],
  ])("shows the fragment %s as %s", (fragment, shown) => {
    expect(hideWorkflowCredentials({ url: `https://app.test/${fragment}` }, "<REDACTED>")).toStrictEqual({ url: `https://app.test/${shown}` })
  })

  it("hides a fragment that is the end of a password, and keeps a line of text after an address", () => {
    expect(config({ url: `https://u:12#${X}@x.test/` })).not.toContain(X)
    const note = { content: "https://x.test/docs#intro then set page=2" }
    expect(config(note)).toBe(json({ nodes: [{ config: note }] }))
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

  const long = "e".repeat(20_000_000)
  it.each([
    ["a login", { url: `https://${long}@x.test` }, "https://<R>@x.test"],
    ["a login inside a text", { body: `see //${long}@x.test` }, "see //<R>@x.test"],
    ["a value in an address", { url: `https://x.test/?token=${long}` }, "https://x.test/?token=<R>"],
    ["a value in a text", { body: `see /a?token=${long}` }, "see /a?token=<R>"],
    ["what is written on to a reference", { body: `{"password": {{a}}${long}}` }, `{"password": "<R>"}`],
  ])("reads %s of millions of characters", (_, node, expected) => {
    // Not `toEqual`, which would print the whole text.
    expect(config(node) === json({ nodes: [{ config: Object.fromEntries(Object.keys(node).map((key) => [key, expected])) }] })).toBe(true)
  })
})

describe("hideCredentialShapes", () => {
  const F = "Nvtd0".repeat(8)
  const shapes = (text: string): string => hideCredentialShapes(text, "<R>")
  // Built here, so that no scanner of this repository takes a test for a key.
  const BEGIN = ["-----BEGIN", "PRIVATE", "KEY-----"]

  it.each([
    `glpat-${F.slice(0, 20)}`,
    `npm_${F.slice(0, 36)}`,
    `AIza${F.slice(0, 35)}`,
    `ASIA${F.slice(0, 16).toUpperCase()}`,
    `Bearer abcd/${F}+x~y==`,
    `Bearer 1abc/${F}`,
    `eyJ${F}..${F}.${F}.${F}`,
    `eyJ${F}.${F}.${F}.${F}.${F}`,
  ])("hides %s whole", (key) => {
    expect(shapes(`a ${key} b`)).toBe("a <R> b")
  })

  it.each([
    "npm_config_user_agent=npm",
    "ASIAPACIFICOPERATION",
    "bearer and/or a cookie",
    `AIza${F}`,
  ])("keeps %s", (text) => {
    expect(shapes(text)).toBe(text)
  })

  it.each([
    ["in a form body, with +", `key=${BEGIN.join("+")}%0A${F}%2B${F}%3D`],
    ["in a form body, with %20", `key=${BEGIN.join("%20")}%0A${F}`],
    ["encrypted, in a form body", `key=${BEGIN.join("+")}%0D%0AProc-Type%3A+4%2CENCRYPTED%0D%0ADEK-Info%3A+AES%2C0F%0D%0A%0D%0A${F}`],
    ["right behind a certificate", `-----END CERTIFICATE-----${BEGIN.join(" ")}\n${F}`],
  ])("hides a private key %s", (_, text) => {
    expect(shapes(text)).not.toContain("Nvtd0")
  })

  it("reads a run of millions of characters, and finds the keys in it and after it", () => {
    const run = "e".repeat(20_000_000)
    expect(hideCredentialShapes(`${run} eyJ${X}.${X}.${X}`, "<R>") === `${run} <R>`).toBe(true)
    expect(hideCredentialShapes(`ghp_${run}`, "<R>")).toBe("<R>")
  })
})
