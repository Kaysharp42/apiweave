import { describe, expect, it } from "vitest"
import { createSecretMasker } from "../../runner/secret_masker"
import {
  findRedactedPlaceholders,
  redactUrlForRunHistory,
  sanitizeAgentReadValue,
  sanitizeExportValue,
  sanitizeUrlWithReferences,
  sanitizeVariablesForExport,
} from "../secret_utils"
import { isSyncSensitiveKey } from "@shared/credentials/credentials"

describe("what an agent read marks and an export leaves out", () => {
  it("judges the fragment of a page address outside typed content too", () => {
    expect(sanitizeAgentReadValue({ url: "https://x.test/#/reset?token=abc" })).toEqual({ url: "https://x.test/#/reset?token=<SECRET>" })
  })

  it("marks a removed auth value, and keeps a login of references only", () => {
    const data = {
      url: "https://{{variables.u}}:{{secrets.P}}@x.test/a",
      auth: { type: "digest", digest: { username: "u", password: "literal" } },
    }
    expect(sanitizeAgentReadValue(data)).toMatchObject({ url: data.url, auth: { digest: { password: "<SECRET>" } } })
    expect(sanitizeExportValue(data)).toMatchObject({ url: "https://x.test/a", auth: { digest: { password: "" } } })
  })
})

describe("sanitizeExportValue", () => {
  it("keeps a count of tokens: a number in a body, digits in a header, query or form", () => {
    const body = JSON.stringify({ max_tokens: 50, totalTokens: 1200, options: [{ tokens: 3 }], extra: { key: "max_tokens", value: 7 } })
    const rows = [{ key: "auth_token_count", value: "50" }]
    const config = {
      body,
      graphql: { variables: body },
      jsonrpc: { params: body },
      headers: rows,
      queryParams: rows,
      formDataEntries: rows,
      urlEncodedEntries: rows,
      url: "https://api.test/chat?auth_token_count=50",
    }

    expect(sanitizeExportValue(config)).toEqual(config)
    const { headers, queryParams, url } = config
    expect(sanitizeAgentReadValue({ headers, queryParams, url })).toEqual({ headers, queryParams, url })
  })

  it("still withholds what only looks like a count of tokens", () => {
    const withheld = { max_tokens: "50", tokens: [1, 2], access_tokens: "abc", token: 5, password: 1 }
    const exported = sanitizeExportValue({
      body: JSON.stringify(withheld),
      headers: [{ key: "auth_token_count", value: "-1" }, { key: "auth_token", value: "12345" }],
      cookies: [{ key: "auth_token_count", value: "50" }],
      url: "https://api.test/chat?auth_token_count=1.5",
      auth_tokens: "50",
    }) as Record<string, unknown>

    expect(JSON.parse(exported["body"] as string)).toEqual(Object.fromEntries(Object.keys(withheld).map((name) => [name, "<SECRET>"])))
    expect(exported).toMatchObject({ headers: [], cookies: [], url: "https://api.test/chat?auth_token_count=%3CSECRET%3E", auth_tokens: "<SECRET>" })
    expect(sanitizeVariablesForExport({ auth_token_count: "50" })).toEqual({ auth_token_count: "<SECRET>" })
  })

  it("keeps what only a sent request hides: teammates and CI run the workflow from it", () => {
    const names = { userSession: "a", signature: "b", pwd: "c", passwd: "d", passphrase: "e" }
    // A body field named exactly `session` was withheld before; a variable, header or parameter was not.
    const all = { ...names, session: "f" }
    const rows = Object.entries(all).map(([key, value]) => ({ key, value }))
    const workflow = { variables: all, nodes: [{ config: { headers: rows, queryParams: rows, body: JSON.stringify(names) } }] }

    expect(sanitizeExportValue(workflow)).toEqual(workflow)
  })

  it("redacts auth sub-config leaves by structural path, not key-name heuristic", () => {
    const config = {
      method: "GET",
      url: "https://example.test/x",
      auth: {
        type: "apiKey",
        apiKey: { key: "X-API-Key", value: "raw-secret-not-keyword-shaped", addTo: "header" },
        bearer: { token: "raw-bearer-token" },
        basic: { username: "alice", password: "hunter2" },
      },
    }

    const sanitized = sanitizeExportValue(config) as Record<string, unknown>
    const auth = sanitized["auth"] as Record<string, unknown>
    expect((auth["apiKey"] as Record<string, unknown>)["value"]).toBe("<SECRET>")
    expect((auth["apiKey"] as Record<string, unknown>)["key"]).toBe("X-API-Key")
    expect((auth["bearer"] as Record<string, unknown>)["token"]).toBe("<SECRET>")
    expect((auth["basic"] as Record<string, unknown>)["password"]).toBe("<SECRET>")
    expect((auth["basic"] as Record<string, unknown>)["username"]).toBe("alice")
  })

  it("preserves a {{variables.*}}/{{secrets.*}} reference in an auth leaf instead of flattening it to <SECRET>", () => {
    const config = {
      auth: {
        type: "apiKey",
        apiKey: { key: "X-API-Key", value: "{{secrets.API_KEY}}", addTo: "header" },
        bearer: { token: "{{variables.token}}" },
        basic: { username: "alice", password: "{{env.PASSWORD}}" },
      },
    }
    const sanitized = sanitizeExportValue(config) as Record<string, unknown>
    const auth = sanitized["auth"] as Record<string, unknown>
    expect((auth["apiKey"] as Record<string, unknown>)["value"]).toBe("{{secrets.API_KEY}}")
    expect((auth["bearer"] as Record<string, unknown>)["token"]).toBe("{{variables.token}}")
    expect((auth["basic"] as Record<string, unknown>)["password"]).toBe("{{env.PASSWORD}}")
  })

  it("redacts a credential leaf in GraphQL variables the way it does in a body", () => {
    const sanitized = sanitizeExportValue({
      bodyType: "graphql",
      graphql: { query: "mutation Login($password: String!) { login(password: $password) }", variables: '{"user": "alice", "password": "hunter2", "otp": "{{variables.otp}}"}' },
    }) as { graphql: { query: string; variables: string } }
    expect(sanitized.graphql.query).toBe("mutation Login($password: String!) { login(password: $password) }")
    expect(sanitized.graphql.variables).not.toContain("hunter2")
    expect(sanitized.graphql.variables).toContain("alice")
    expect(sanitized.graphql.variables).toContain("{{variables.otp}}")
  })

  it("redacts a credential leaf in JSON-RPC params the way it does in a body", () => {
    const sanitized = sanitizeExportValue({
      bodyType: "jsonrpc",
      jsonrpc: { method: "login", params: '{"user": "alice", "password": "hunter2", "otp": "{{variables.otp}}"}' },
    }) as { jsonrpc: { method: string; params: string } }
    expect(sanitized.jsonrpc.method).toBe("login")
    expect(sanitized.jsonrpc.params).not.toContain("hunter2")
    expect(sanitized.jsonrpc.params).toContain("alice")
    expect(sanitized.jsonrpc.params).toContain("{{variables.otp}}")
  })

  it("keeps an AWS Signature V4 config's secret references and blanks a literal in their place", () => {
    const sanitized = sanitizeExportValue({
      auth: {
        type: "awsSigV4",
        awsSigV4: { accessKeyId: "AKID", secretAccessKey: "literal-secret-key", sessionToken: "{{secrets.AWS_TOKEN}}", region: "us-east-1", service: "s3" },
      },
    }) as { auth: { awsSigV4: Record<string, unknown> } }
    expect(sanitized.auth.awsSigV4).toEqual({ accessKeyId: "AKID", secretAccessKey: "", sessionToken: "{{secrets.AWS_TOKEN}}", region: "us-east-1", service: "s3" })
  })

  it("keeps a JWT signing key's secret reference and blanks a literal", () => {
    const exported = (secret: string) =>
      (sanitizeExportValue({ auth: { type: "jwt", jwt: { algorithm: "RS256", secret, payload: '{"sub": "ci"}' } } }) as { auth: { jwt: unknown } }).auth.jwt
    expect(exported("{{secrets.JWT_KEY}}")).toEqual({ algorithm: "RS256", secret: "{{secrets.JWT_KEY}}", payload: '{"sub": "ci"}' })
    expect(exported("-----BEGIN PRIVATE KEY-----abc-----END PRIVATE KEY-----")).toEqual({ algorithm: "RS256", secret: "", payload: '{"sub": "ci"}' })
  })

  it("keeps a Digest password's secret reference and blanks a literal", () => {
    const exported = (password: string) =>
      (sanitizeExportValue({ auth: { type: "digest", digest: { username: "alice", password } } }) as { auth: { digest: unknown } }).auth.digest
    expect(exported("{{secrets.PASS}}")).toEqual({ username: "alice", password: "{{secrets.PASS}}" })
    expect(exported("hunter2")).toEqual({ username: "alice", password: "" })
  })

  it("keeps an OAuth 2.0 config's secret references and blanks anything else in their place", () => {
    const sanitized = sanitizeExportValue({
      auth: {
        type: "oauth2",
        oauth2: { grantType: "authorization_code", tokenUrl: "https://idp/token", clientId: "app", clientSecret: "literal-client-secret", tokenSecret: "{{secrets.API_OAUTH}}" },
      },
    }) as { auth: { oauth2: Record<string, unknown> } }
    expect(sanitized.auth.oauth2).toEqual({
      grantType: "authorization_code",
      tokenUrl: "https://idp/token",
      clientId: "app",
      clientSecret: "",
      tokenSecret: "{{secrets.API_OAUTH}}",
    })
  })

  it("redacts KeyValuePair arrays (headers/cookies/queryParams) by value, keeping key names", () => {
    const config = {
      headers: [{ key: "Authorization", value: "Bearer secret" }, { key: "Accept", value: "application/json" }],
      cookies: [{ key: "theme", value: "opaque-session-value" }],
      queryParams: [{ key: "filter", value: "active" }],
    }
    const sanitized = sanitizeExportValue(config) as Record<string, unknown[]>
    expect(sanitized["headers"]).toEqual([{ key: "Accept", value: "application/json" }])
    expect(sanitized["cookies"]).toEqual([{ key: "theme", value: "<SECRET>" }])
    expect(sanitized["queryParams"]).toEqual([{ key: "filter", value: "active" }])
  })

  it("redacts a body leaf by leaf, strips URL userinfo and withholds a token after #", () => {
    const config = {
      body: "{\"password\":\"secret\",\"phase_code\":\"INI\"}",
      url: "https://user:pass@example.test/a/b#access_token=abc123",
    }
    const sanitized = sanitizeExportValue(config) as Record<string, unknown>
    // The credential leaf is withheld; the rest of the request payload is
    // config and has to survive, or the bundle cannot rebuild the workflow.
    expect(JSON.parse(sanitized["body"] as string)).toEqual({ password: "<SECRET>", phase_code: "INI" })
    expect(sanitized["url"]).toBe("https://example.test/a/b#access_token=<SECRET>")
  })

  it("returns an export body with nothing to redact byte-for-byte", () => {
    const body = '{ "national_identity": "APIW-MP-1",\n  "turnover": 1500000.5 }'
    expect(sanitizeExportValue({ body })).toEqual({ body })
  })

  it("withholds a whole non-JSON body that carries credential material", () => {
    expect(sanitizeExportValue({ body: "Bearer abc123.def" })).toEqual({ body: "<SECRET>" })
    expect(sanitizeExportValue({ body: "plain text payload" })).toEqual({ body: "plain text payload" })
  })

  it("recurses into arrays, e.g. nodeTemplates wrapping a config object", () => {
    const templates = [{ name: "Reusable", config: { auth: { bearer: { token: "t" } } } }]
    const sanitized = sanitizeExportValue(templates) as Array<Record<string, unknown>>
    const config = sanitized[0]?.["config"] as Record<string, unknown>
    const bearer = (config["auth"] as Record<string, unknown>)["bearer"] as Record<string, unknown>
    expect(bearer["token"]).toBe("<SECRET>")
  })

  it("redacts FileUpload.value (base64/path) but passes through variable-type references", () => {
    const config = {
      fileUploads: [
        { name: "a.pdf", type: "base64", value: "JVBERi0xLjQK...", fieldName: "file", mimeType: "application/pdf", description: "" },
        { name: "b.pdf", type: "path", value: "/Users/kay/secret.pdf", fieldName: "file", mimeType: "application/pdf", description: "" },
        { name: "c.pdf", type: "variable", value: "myFileVar", fieldName: "file", mimeType: "application/pdf", description: "" },
      ],
    }
    const sanitized = sanitizeExportValue(config) as Record<string, Array<Record<string, unknown>>>
    expect(sanitized["fileUploads"]?.[0]?.["value"]).toBe("<SECRET>")
    expect(sanitized["fileUploads"]?.[1]?.["value"]).toBe("<SECRET>")
    expect(sanitized["fileUploads"]?.[2]?.["value"]).toBe("myFileVar")
  })
})

describe("sanitizeAgentReadValue — same floor as export, structure kept", () => {
  it("keeps a secret-named header entry with the value withheld, where export drops it", () => {
    const config = {
      headers: [
        { key: "Authorization", value: "Bearer real-credential" },
        { key: "Accept", value: "application/json" },
      ],
    }
    // An agent's only write confirmation is a read: a dropped entry is
    // indistinguishable from a header that never saved.
    expect(sanitizeAgentReadValue(config)).toEqual({
      headers: [
        { key: "Authorization", value: "<SECRET>" },
        { key: "Accept", value: "application/json" },
      ],
    })
    expect(sanitizeExportValue(config)).toEqual({ headers: [{ key: "Accept", value: "application/json" }] })
  })

  it("preserves a {{secrets.NAME}} reference — an indirection is not a secret", () => {
    const config = { headers: [{ key: "X-Api-Key", value: "{{secrets.API_KEY}}" }] }
    expect(sanitizeAgentReadValue(config)).toEqual({
      headers: [{ key: "X-Api-Key", value: "{{secrets.API_KEY}}" }],
    })
  })

  it("does not treat a wrong-case {{ENV.NAME}} as a reference — the runtime resolves case-sensitively", () => {
    // substituteVariables only ever matches a lowercase "env."/"variables."/"secrets."
    // prefix, so `{{ENV.PASSWORD}}` is sent to the target as literal text, not resolved.
    // Redaction must agree, or a secret-named field carrying this typo survives verbatim.
    const config = { headers: [{ key: "X-Api-Key", value: "{{ENV.PASSWORD}}" }] }
    expect(sanitizeAgentReadValue(config)).toEqual({
      headers: [{ key: "X-Api-Key", value: "<SECRET>" }],
    })
  })

  it("redacts a body leaf by leaf instead of flattening it", () => {
    const config = { body: '{"name":"Rex","password":"hunter2","note":"{{secrets.NOTE}}"}' }
    const body = JSON.parse((sanitizeAgentReadValue(config) as { body: string }).body) as Record<string, unknown>
    expect(body).toEqual({ name: "Rex", password: "<SECRET>", note: "{{secrets.NOTE}}" })
    // Export redacts the same way. It withholds more — `hunter2` is not
    // credential-shaped, so only the sensitive KEY NAME catches it — but the
    // non-secret leaves survive in both, which is what makes a bundle
    // re-importable and a read diffable.
    const exported = JSON.parse((sanitizeExportValue(config) as { body: string }).body) as Record<string, unknown>
    expect(exported).toEqual({ name: "Rex", password: "<SECRET>", note: "{{secrets.NOTE}}" })
  })

  it("returns a body with nothing to redact byte-for-byte, so a read is a usable diff", () => {
    const body = '{ "name": "Rex",\n  "tag": "{{variables.tag}}" }'
    expect(sanitizeAgentReadValue({ body })).toEqual({ body })
  })

  it("still redacts a non-JSON body that carries a credential", () => {
    expect(sanitizeAgentReadValue({ body: "password=hunter2" })).toEqual({ body: "<SECRET>" })
    expect(sanitizeAgentReadValue({ body: "plain text payload" })).toEqual({ body: "plain text payload" })
  })

  it("withholds every cookie value regardless of name", () => {
    const config = { cookies: [{ key: "theme", value: "dark" }, { key: "session", value: "opaque" }] }
    expect(sanitizeAgentReadValue(config)).toEqual({
      cookies: [{ key: "theme", value: "<SECRET>" }, { key: "session", value: "<SECRET>" }],
    })
  })

  it("withholds a cookie even when its value also carries a {{...}} reference", () => {
    // redactAllValues (cookies) is unconditional — an indirection ref elsewhere in the
    // string must not smuggle the literal session material past it.
    const config = { cookies: [{ key: "session", value: "REAL_SESSION_abc123{{env.SUFFIX}}" }] }
    expect(sanitizeAgentReadValue(config)).toEqual({
      cookies: [{ key: "session", value: "<SECRET>" }],
    })
  })
})

describe("findRedactedPlaceholders — catches a redacted read written back", () => {
  it("names every path holding the placeholder", () => {
    const paths = findRedactedPlaceholders({
      nodes: [{ config: { headers: [{ key: "Authorization", value: "<SECRET>" }], body: "ok" } }],
    })
    expect(paths).toEqual(["nodes[0].config.headers[0].value"])
  })

  it("reports nothing for a clean payload, including secret references", () => {
    expect(findRedactedPlaceholders({ headers: [{ key: "X-Api-Key", value: "{{secrets.API_KEY}}" }] })).toEqual([])
  })

})

describe("sanitizeVariablesForExport", () => {
  it("redacts secret-shaped keys, matching prior behavior", () => {
    const sanitized = sanitizeVariablesForExport({ API_TOKEN: "raw-value", label: "keep me" })
    expect(sanitized["API_TOKEN"]).toBe("<SECRET>")
    expect(sanitized["label"]).toBe("keep me")
  })

  it("redacts a secret-looking VALUE stored under an innocuous key (JWT, sk_live_)", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"
    const sanitized = sanitizeVariablesForExport({
      BASE_URL_TOKEN: jwt,
      STRIPE_KEY: "sk_live_abcdef1234567890",
      COUNT: "42",
    })
    expect(sanitized["BASE_URL_TOKEN"]).toBe("<SECRET>")
    expect(sanitized["STRIPE_KEY"]).toBe("<SECRET>")
    expect(sanitized["COUNT"]).toBe("42")
  })

  it("strips credentials from a tokenized URL value but leaves a plain URL untouched", () => {
    const sanitized = sanitizeVariablesForExport({
      BASE_URL: "https://user:pass@api.example.com/v1#access_token=abc123",
      PLAIN_URL: "https://api.example.com",
    })
    expect(sanitized["BASE_URL"]).toBe("https://api.example.com/v1#access_token=<SECRET>")
    // No credentials/secrets present — must round-trip byte-for-byte, no reformatting.
    expect(sanitized["PLAIN_URL"]).toBe("https://api.example.com")
  })
})

describe("reference-aware export sanitization", () => {
  const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig"

  it("keeps indirection references under sensitive variable keys and in nested structures, while literal secrets stay withheld", () => {
    const sanitized = sanitizeVariablesForExport({
      token: "{{variables.token}}",
      password: "{{secrets.password}}",
      authorization: "Bearer {{variables.token}}",
      nested: { token: "{{secrets.token}}" },
      list: ["{{env.API_KEY}}", "plain"],
      plain: "password=abc1234",
    })
    expect(sanitized["token"]).toBe("{{variables.token}}")
    expect(sanitized["password"]).toBe("{{secrets.password}}")
    expect(sanitized["authorization"]).toBe("Bearer {{variables.token}}")
    expect(sanitized["nested"]).toEqual({ token: "{{secrets.token}}" })
    expect(sanitized["list"]).toEqual(["{{env.API_KEY}}", "plain"])
    // A literal under an innocuous key that names a credential is still withheld.
    expect(sanitized["plain"]).toBe("<SECRET>")
  })

  it("keeps references in export headers and cookies instead of dropping or flattening them", () => {
    const config = {
      headers: [
        { key: "Authorization", value: "Bearer {{variables.token}}" },
        { key: "X-Api-Key", value: "{{secrets.API_KEY}}" },
      ],
      cookies: [
        { key: "session", value: "{{env.SESSION}}" },
        { key: "sid", value: "REAL{{env.SUFFIX}}" },
      ],
    }
    const sanitized = sanitizeExportValue(config) as Record<string, unknown[]>
    expect(sanitized["headers"]).toEqual([
      { key: "Authorization", value: "Bearer {{variables.token}}" },
      { key: "X-Api-Key", value: "{{secrets.API_KEY}}" },
    ])
    // A cookie is trusted only when it is nothing but the reference: the mixed
    // value is still withheld, so a reference cannot smuggle session material.
    expect(sanitized["cookies"]).toEqual([
      { key: "session", value: "{{env.SESSION}}" },
      { key: "sid", value: "<SECRET>" },
    ])
  })

  it("still drops a literal secret-named export header and withholds a literal cookie", () => {
    const config = {
      headers: [{ key: "Authorization", value: "Bearer abc123" }],
      cookies: [{ key: "session", value: "opaque-session-value" }],
    }
    const sanitized = sanitizeExportValue(config) as Record<string, unknown[]>
    expect(sanitized["headers"]).toEqual([])
    expect(sanitized["cookies"]).toEqual([{ key: "session", value: "<SECRET>" }])
  })

  it("preserves URL query references byte-for-byte and refuses a reference next to credential material", () => {
    const clean = sanitizeExportValue({ url: "https://api.test/run?token={{variables.token}}&page=2" }) as { url: string }
    expect(clean.url).toBe("https://api.test/run?token={{variables.token}}&page=2")

    const mixed = sanitizeExportValue({ url: `https://api.test/run?token={{variables.token}}${JWT}` }) as { url: string }
    expect(mixed.url).not.toContain(JWT)
    expect(mixed.url).not.toContain("{{variables.token}}")

    const literal = sanitizeExportValue({ url: "https://api.test/run?password=abc1234" }) as { url: string }
    expect(literal.url).not.toContain("abc1234")
  })

  it("does not let a reference elsewhere in a URL launder a literal sensitive query value", () => {
    const sanitized = sanitizeVariablesForExport({
      CALLBACK: "https://api.test/run?token={{variables.token}}&password=abc1234",
    })
    expect(sanitized["CALLBACK"]).not.toContain("abc1234")
    expect(sanitized["CALLBACK"]).toContain("{{variables.token}}")
  })
})

describe("URL redaction regression fixes", () => {
  it("sanitizes every duplicate query value, not just the first one for a key", () => {
    const url = "https://api.test/run?password={{variables.p}}&password=abc1234"
    expect(sanitizeUrlWithReferences(url, "", isSyncSensitiveKey)).toBe(
      "https://api.test/run?password={{variables.p}}&password=",
    )
    expect(sanitizeUrlWithReferences(url, "<SECRET>", isSyncSensitiveKey)).toBe(
      "https://api.test/run?password={{variables.p}}&password=%3CSECRET%3E",
    )
  })

  it("restores more than ten references exactly (no index-1 / index-10 collision)", () => {
    const params = Array.from({ length: 12 }, (_, index) => `p${index + 1}={{variables.v${index + 1}}}`)
    const url = `https://api.test/run?${params.join("&")}&password=abc1234`
    const sanitized = sanitizeUrlWithReferences(url, "", isSyncSensitiveKey)
    for (let index = 1; index <= 12; index++) {
      expect(sanitized).toContain(`{{variables.v${index}}}`)
    }
    expect(sanitized).not.toContain("abc1234")
  })

  it("restores a reference in a lowercased host and still blanks a literal query value", () => {
    expect(
      sanitizeUrlWithReferences("https://{{env.HOST}}/login?password=abc1234", "", isSyncSensitiveKey),
    ).toBe("https://{{env.HOST}}/login?password=")
  })

  it("sanitizes a scheme-less template base while keeping the reference", () => {
    expect(
      sanitizeUrlWithReferences("{{env.BASE_URL}}/login?password=abc1234", "", isSyncSensitiveKey),
    ).toBe("{{env.BASE_URL}}/login?password=")
  })

  it("sanitizes a template URL in variables export instead of preserving it as a reference", () => {
    const sanitized = sanitizeVariablesForExport({
      CALLBACK: "{{env.BASE_URL}}/login?password=abc1234",
    })
    expect(sanitized["CALLBACK"]).toContain("{{env.BASE_URL}}")
    expect(sanitized["CALLBACK"]).not.toContain("abc1234")
  })
})

describe("the #… part of an address in an export", () => {
  const exported = (url: string): unknown => (sanitizeExportValue({ url }) as { url: unknown }).url

  it("is kept, and an address with nothing to withhold stays as it was typed", () => {
    for (const url of [
      "{{env.BASE_URL}}/#/login",
      "https://App.test#/orders/7?tab=a%20b",
      "https://app.test/docs#section-2",
      "https://app.test/cb#access_token={{variables.token}}",
    ]) {
      expect(exported(url)).toBe(url)
    }
    expect(exported("https://user:pass@app.test/#/login")).toBe("https://app.test/#/login")
    expect(sanitizeVariablesForExport({ PAGE: "https://app.test/#/login" })).toEqual({ PAGE: "https://app.test/#/login" })
  })

  it.each([
    ["a parameter named like a credential", "#access_token=Zq9xKv2m&state=1", "#access_token=<SECRET>&state=1"],
    ["a password in JSON", '#d={"password":"Zq9xKv2m"}', '#d={"password":"<SECRET>"}'],
    ["a JWT in a route", "#/reset/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sgn4ture", "#/reset/<SECRET>"],
    ["a part that does not split into parameters", "#/cb/token=Zq9xKv2m", "#<SECRET>"],
    ["a name that only an export withholds", "#auth_type=Zq9xKv2m", "#auth_type=<SECRET>"],
    ["a key that a reference splits", "#sk_live_{{env.x}}Zq9xKv2m", "#<SECRET>"],
    ["an encoded login", "#to=https%3A%2F%2Fada%3AZq9xKv2m%40app.test", "#<SECRET>"],
    ["a key that a tab splits", "#/k/sk_li\tve_Zq9xKv2m", "#<SECRET>"],
  ])("withholds %s", (_form, fragment, shown) => {
    expect(exported(`https://app.test/a${fragment}`)).toBe(`https://app.test/a${shown}`)
  })

  it("withholds the rest of a password that holds a #", () => {
    expect(exported("https://ada:12#Zq9xKv2m@app.test/x")).toBe("https://ada:12#<SECRET>")
  })
})

describe("vault storage fields and extractor values", () => {
  it("drops forbidden vault storage keys instead of keeping them blank", () => {
    expect(sanitizeExportValue({ ciphertext: "abc", privateKey: "key", body: "ok" })).toEqual({ body: "ok" })
    expect(sanitizeVariablesForExport({ ciphertext: "abc", token: "{{variables.t}}" })).toEqual({
      token: "{{variables.t}}",
    })
  })

  it("withholds a credential-shaped extractor value but keeps a valid response path", () => {
    expect(
      sanitizeExportValue({ extractors: { token: "response.body.token", bad: "Bearer abc.123" } }),
    ).toEqual({ extractors: { token: "response.body.token", bad: "<SECRET>" } })
  })
})

describe("redactUrlForRunHistory — what a stored run URL keeps", () => {
  it("keeps the path, every query value and the fragment exactly as visited", () => {
    const url = "https://app.test/orders/2026?q=red%20shoes&status=open&from=2026-01-01&code=abc123&state=xyz#/list?tab=all"
    expect(redactUrlForRunHistory(url)).toBe(url)
  })

  it("drops embedded userinfo, and nothing else", () => {
    expect(redactUrlForRunHistory("https://ada:hunter2@app.test/v1?page=2#top")).toBe("https://app.test/v1?page=2#top")
    expect(redactUrlForRunHistory("https://ada@app.test/v1")).toBe("https://app.test/v1")
    // The authority ends at the first `/`, `?` or `#`: an `@` after it is data, and a password may hold `@` itself.
    expect(redactUrlForRunHistory("https://a:p@ss@app.test/u/ada@example.test?to=b@example.test")).toBe(
      "https://app.test/u/ada@example.test?to=b@example.test",
    )
  })

  it("leaves the masker's <SECRET> legible, wherever it sits", () => {
    const masked = createSecretMasker(["abc def/ghi"])("https://app.test/s/abc%20def/ghi?q=abc%20def/ghi")
    expect(masked).toBe("https://app.test/s/<SECRET>?q=<SECRET>")
    expect(redactUrlForRunHistory(masked)).toBe(masked)
  })

  it("leaves a URL it cannot parse, or one with no userinfo, byte-for-byte", () => {
    expect(redactUrlForRunHistory("about:blank")).toBe("about:blank")
    expect(redactUrlForRunHistory("not a url")).toBe("not a url")
  })
})
