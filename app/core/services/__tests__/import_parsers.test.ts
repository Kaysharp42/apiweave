import { describe, expect, it, beforeEach } from "vitest"
import {
  parseCurlCommands,
  parseHarData,
  parseOpenApiSpec,
  parseSpecText,
  openApiPreview,
  harDryRun,
  extractSwaggerHints,
  definitionsFromSwaggerConfig,
  resetIdCounter,
} from "../import_parsers"

beforeEach(() => {
  resetIdCounter()
})

describe("parseCurlCommands", () => {
  it("parses a simple GET curl with start/end nodes and sequential edges", () => {
    const result = parseCurlCommands('curl -X GET "https://api.example.com/users"')
    expect(result.nodes.length).toBe(3)
    expect(result.nodes[0]!.type).toBe("start")
    expect(result.nodes[1]!.type).toBe("http-request")
    expect(result.nodes[2]!.type).toBe("end")
    expect(result.edges.length).toBe(2)
    expect(result.edges[0]!.source).toBe(result.nodes[0]!.nodeId)
    expect(result.edges[0]!.target).toBe(result.nodes[1]!.nodeId)
    expect(result.edges[1]!.source).toBe(result.nodes[1]!.nodeId)
    expect(result.edges[1]!.target).toBe(result.nodes[2]!.nodeId)
    const http = result.nodes[1]!
    expect(http.type).toBe("http-request")
    if (http.type === "http-request") {
      expect(http.config.method).toBe("GET")
      expect(http.config.url).toBe("https://api.example.com/users")
      expect(http.config.body).toBeUndefined()
    }
  })

  it("splits on && separators", () => {
    const input = 'curl "https://a.com" && curl "https://b.com"'
    const result = parseCurlCommands(input)
    const httpNodes = result.nodes.filter((n) => n.type === "http-request")
    expect(httpNodes.length).toBe(2)
  })

  it("sanitizes bearer tokens when sanitize=true", () => {
    const cmd = `curl -H "Authorization: Bearer secret-token-123" "https://api.example.com"`
    const result = parseCurlCommands(cmd, { sanitize: true })
    const http = result.nodes.find((n) => n.type === "http-request")
    expect(http).toBeDefined()
    if (http && http.type === "http-request") {
      expect(http.config.headers).toContainEqual({ key: "Authorization", value: "[FILTERED]" })
    }
  })

  it("preserves secrets when sanitize=false", () => {
    const cmd = `curl -H "Authorization: Bearer secret-token-123" "https://api.example.com"`
    const result = parseCurlCommands(cmd, { sanitize: false })
    const http = result.nodes.find((n) => n.type === "http-request")
    expect(http).toBeDefined()
    if (http && http.type === "http-request") {
      expect(http.config.headers).toContainEqual({ key: "Authorization", value: "Bearer secret-token-123" })
    }
  })

  it("throws on empty input", () => {
    expect(() => parseCurlCommands("")).toThrow("No valid curl commands found")
  })
})

describe("parseHarData", () => {
  const makeHar = (entries: Record<string, unknown>[]) => ({
    log: { entries },
  })

  it("parses a HAR with one entry and produces start/end chain", () => {
    const har = makeHar([
      {
        request: {
          method: "GET",
          url: "https://api.example.com/users",
          headers: [{ name: "Accept", value: "application/json" }],
          cookies: [],
          queryString: [],
        },
        response: { status: 200, statusText: "OK", headers: [], bodySize: 100 },
        time: 42,
      },
    ])
    const result = parseHarData(har)
    expect(result.nodes.length).toBe(3)
    expect(result.nodes[0]!.type).toBe("start")
    expect(result.nodes[2]!.type).toBe("end")
    expect(result.edges.length).toBe(2)
  })

  it("throws on empty entries", () => {
    expect(() => parseHarData(makeHar([]))).toThrow("HAR file contains no entries")
  })
})

describe("harDryRun", () => {
  it("produces sanitized preview data", () => {
    const har = {
      log: {
        entries: [
          {
            request: {
              method: "GET",
              url: "https://a.com",
              headers: [{ name: "Authorization", value: "Bearer secret" }],
            },
            time: 10,
          },
        ],
      },
    }
    const result = harDryRun(har, { sanitize: true })
    expect(result.stats.totalEntries).toBe(1)
    expect(result.preview).toHaveLength(1)
    expect(result.preview[0]!.headers).toContain("[FILTERED]")
  })
})

describe("parseOpenApiSpec", () => {
  const minimalSpec = {
    openapi: "3.0.0",
    info: { title: "Test API", version: "1.0.0" },
    paths: {
      "/users": {
        get: {
          operationId: "listUsers",
          summary: "List users",
          tags: ["users"],
        },
      },
    },
  }

  it("parses all endpoints with start/end chain", () => {
    const result = parseOpenApiSpec(minimalSpec)
    expect(result.nodes.length).toBe(3)
    expect(result.nodes[0]!.type).toBe("start")
    expect(result.nodes[2]!.type).toBe("end")
    expect(result.edges.length).toBe(2)
  })

  it("throws on empty paths", () => {
    expect(() => parseOpenApiSpec({ openapi: "3.0.0", info: { title: "x", version: "1" }, paths: {} })).toThrow(
      "OpenAPI spec contains no paths",
    )
  })

  it("handles Swagger 2.0 host/basePath", () => {
    const swagger2 = {
      swagger: "2.0",
      info: { title: "Test", version: "1.0" },
      host: "api.test.com",
      basePath: "/v1",
      schemes: ["https"],
      paths: {
        "/items": {
          get: { operationId: "listItems" },
        },
      },
    }
    const result = parseOpenApiSpec(swagger2)
    const http = result.nodes.find((n) => n.type === "http-request")
    expect(http).toBeDefined()
    if (http && http.type === "http-request") {
      expect(http.config.url).toBe("https://api.test.com/v1/items")
    }
  })
})

describe("openApiPreview", () => {
  it("returns servers, tags, and stats", () => {
    const spec = {
      openapi: "3.0.0",
      info: { title: "Test", version: "2.0" },
      servers: [{ url: "https://api.test.com", description: "Production" }],
      paths: {
        "/a": { get: { tags: ["x"] } },
        "/b": { post: { tags: ["y"] } },
      },
    }
    const result = openApiPreview(spec)
    expect(result.stats.apiTitle).toBe("Test")
    expect(result.stats.totalEndpoints).toBe(2)
    expect(result.availableServers).toHaveLength(1)
    expect(result.availableTags.map((t) => t.name).sort()).toEqual(["x", "y"])
  })
})

describe("parseSpecText", () => {
  it("parses JSON", () => {
    const result = parseSpecText('{"openapi":"3.0.0","info":{"title":"t","version":"1"},"paths":{}}')
    expect(result).toHaveProperty("openapi", "3.0.0")
  })

  it("parses YAML", () => {
    const yaml = `
openapi: "3.0.0"
info:
  title: Test
  version: "1.0"
paths: {}
`
    const result = parseSpecText(yaml)
    expect(result).toHaveProperty("openapi", "3.0.0")
  })
})

describe("parseOpenApiSpec edge cases", () => {
  it("survives a self-referential schema instead of blowing the stack", () => {
    const spec = {
      openapi: "3.0.1",
      info: { title: "Recursive", version: "1.0" },
      paths: {
        "/tree": {
          post: {
            operationId: "createTree",
            requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Node" } } } },
          },
        },
      },
      components: {
        schemas: {
          Node: {
            type: "object",
            properties: { name: { type: "string" }, child: { $ref: "#/components/schemas/Node" } },
          },
        },
      },
    }
    const wf = parseOpenApiSpec(spec)
    const node = wf.nodes.find((n) => n.type === "http-request")!
    expect(JSON.parse((node as { config: { body: string } }).config.body)).toEqual({ name: "string" })
  })

  it("bounds the example body for a shared-component schema instead of expanding it combinatorially", () => {
    // A fan-out DAG: every level references the level below from 6 properties.
    // Nothing here is a cycle, so the activeRefs guard does not apply — only
    // the depth/budget bound keeps this from becoming 6^depth values. The real
    // spec that motivated this produced a 43 MB body from one endpoint.
    const width = 6
    const levels = 8
    const schemas: Record<string, unknown> = {
      Leaf: { type: "object", properties: { v: { type: "string" } } },
    }
    for (let l = 0; l < levels; l++) {
      const props: Record<string, unknown> = {}
      for (let w = 0; w < width; w++) {
        props[`p${w}`] = { $ref: `#/components/schemas/${l === 0 ? "Leaf" : `L${l - 1}`}` }
      }
      schemas[`L${l}`] = { type: "object", properties: props }
    }
    const spec = {
      openapi: "3.0.1",
      info: { title: "Wide", version: "1.0" },
      paths: {
        "/wide": {
          post: {
            operationId: "createWide",
            requestBody: {
              content: { "application/json": { schema: { $ref: `#/components/schemas/L${levels - 1}` } } },
            },
          },
        },
      },
      components: { schemas },
    }

    const wf = parseOpenApiSpec(spec)
    const body = (wf.nodes.find((n) => n.type === "http-request") as { config: { body: string } }).config.body

    expect(JSON.parse(body)).toBeTypeOf("object")
    expect(body.length).toBeLessThan(200_000)
  })

  it("does not double up slashes on a relative servers entry", () => {
    const spec = {
      openapi: "3.0.1",
      info: { title: "Rel", version: "1.0" },
      servers: [{ url: "/" }],
      paths: { "/api/v1/x": { get: { operationId: "x" } } },
    }
    const withoutSource = parseOpenApiSpec(spec)
    expect((withoutSource.nodes[1] as { config: { url: string } }).config.url).toBe("/api/v1/x")
    const withSource = parseOpenApiSpec(spec, { source: { definitionSpecUrl: "https://gw.test/swagger/x/v3/api-docs" } })
    expect((withSource.nodes[1] as { config: { url: string } }).config.url).toBe("https://gw.test/api/v1/x")
  })
})

describe("extractSwaggerHints", () => {
  it("extracts url from SwaggerUIBundle config", () => {
    const html = `<script>SwaggerUIBundle({ url: "https://petstore.swagger.io/v2/swagger.json" })</script>`
    const hints = extractSwaggerHints(html, "https://petstore.swagger.io")
    expect(hints.specUrls).toContain("https://petstore.swagger.io/v2/swagger.json")
  })

  it("extracts configUrl, including the JSON-quoted key springdoc emits", () => {
    const html = `<script>SwaggerUIBundle({ configUrl: "https://example.com/swagger-config.json" })</script>`
    expect(extractSwaggerHints(html, "https://example.com").configUrls).toContain("https://example.com/swagger-config.json")
    const js = `SwaggerUIBundle({ "configUrl" : "/v3/api-docs/swagger-config" })`
    expect(extractSwaggerHints(js, "https://example.com/webjars/swagger-ui/swagger-initializer.js").configUrls)
      .toContain("https://example.com/v3/api-docs/swagger-config")
  })

  it("extracts the multi-definition urls array with names", () => {
    const html = `<script>SwaggerUIBundle({ urls: [{ url: "https://a.com/spec.json", name: "A" }, { url: "https://b.com/spec.json" }] })</script>`
    const hints = extractSwaggerHints(html, "https://example.com")
    expect(hints.definitions).toEqual([
      { name: "A", specUrl: "https://a.com/spec.json" },
      { name: "https://b.com/spec.json", specUrl: "https://b.com/spec.json" },
    ])
  })

  it("extracts href links to spec files", () => {
    const html = `<a href="/openapi.json">API</a>`
    expect(extractSwaggerHints(html, "https://example.com").specUrls).toContain("https://example.com/openapi.json")
  })

  it("collects page scripts to follow but skips swagger-ui's own bundles", () => {
    const html = `<script src="./swagger-ui-bundle.js"></script><script src="./swagger-initializer.js"></script>`
    const hints = extractSwaggerHints(html, "https://example.com/webjars/swagger-ui/index.html")
    expect(hints.scriptUrls).toEqual(["https://example.com/webjars/swagger-ui/swagger-initializer.js"])
  })
})

describe("definitionsFromSwaggerConfig", () => {
  it("resolves relative definition urls against the config url", () => {
    const config = { urls: [{ url: "/swagger/actors/v3/api-docs", name: "Actor Service" }] }
    expect(definitionsFromSwaggerConfig(config, "https://gw.example.com/v3/api-docs/swagger-config")).toEqual([
      { name: "Actor Service", specUrl: "https://gw.example.com/swagger/actors/v3/api-docs" },
    ])
  })
})

describe("reference-aware import sanitization", () => {
  function harWithRequest(request: Record<string, unknown>): Record<string, unknown> {
    return { log: { entries: [{ request, response: { status: 200 }, time: 1 }] } }
  }

  function bodyOf(result: ReturnType<typeof parseHarData>): string | undefined {
    const http = result.nodes.find((node) => node.type === "http-request")
    return http && http.type === "http-request" ? http.config.body : undefined
  }

  it("redacts a mixed JSON body leaf while keeping references (curl)", () => {
    const result = parseCurlCommands(
      `curl --data '{"password":"abc1234","user":"{{variables.token}}"}' "https://api.example.com"`,
      { sanitize: true },
    )
    const http = result.nodes.find((node) => node.type === "http-request")
    const body = http && http.type === "http-request" ? http.config.body : undefined
    expect(body).toBeDefined()
    expect(body).not.toContain("abc1234")
    expect(body).toContain("{{variables.token}}")
    expect(body).toContain("[FILTERED]")
  })

  it("keeps a count of tokens in an imported body", () => {
    const result = parseCurlCommands(`curl --data '{"password":"abc1234","max_tokens":50}' "https://api.example.com"`, { sanitize: true })
    const http = result.nodes.find((node) => node.type === "http-request")

    expect(JSON.parse(http?.type === "http-request" ? http.config.body ?? "" : "")).toEqual({ password: "[FILTERED]", max_tokens: 50 })
  })

  it("redacts a mixed JSON body leaf while keeping references (HAR)", () => {
    const result = parseHarData(
      harWithRequest({
        method: "POST",
        url: "https://a.com",
        headers: [],
        cookies: [],
        queryString: [],
        postData: { text: '{"password":"abc1234","user":"{{variables.token}}"}' },
      }),
      { sanitize: true },
    )
    const body = bodyOf(result)
    expect(body).not.toContain("abc1234")
    expect(body).toContain("{{variables.token}}")
    expect(body).toContain("[FILTERED]")
  })

  it("withholds a non-JSON body that mixes a reference with a literal password", () => {
    const result = parseHarData(
      harWithRequest({
        method: "POST",
        url: "https://a.com",
        headers: [],
        cookies: [],
        queryString: [],
        postData: { text: "password=abc1234&x={{variables.token}}" },
      }),
      { sanitize: true },
    )
    expect(bodyOf(result)).toBe("[FILTERED]")
  })

  it("keeps a reference-only body intact", () => {
    const result = parseHarData(
      harWithRequest({
        method: "POST",
        url: "https://a.com",
        headers: [],
        cookies: [],
        queryString: [],
        postData: { text: "{{variables.payload}}" },
      }),
      { sanitize: true },
    )
    expect(bodyOf(result)).toBe("{{variables.payload}}")
  })

  it("preserves a reference header and filters a literal credential header", () => {
    const result = parseHarData(
      harWithRequest({
        method: "GET",
        url: "https://a.com",
        headers: [
          { name: "Authorization", value: "Bearer {{secrets.TOKEN}}" },
          { name: "X-Api-Key", value: "Bearer abc.123" },
        ],
        cookies: [],
        queryString: [],
      }),
      { sanitize: true },
    )
    const http = result.nodes.find((node) => node.type === "http-request")
    expect(http && http.type === "http-request" ? http.config.headers : undefined).toEqual([
      { key: "Authorization", value: "Bearer {{secrets.TOKEN}}" },
      { key: "X-Api-Key", value: "[FILTERED]" },
    ])
  })
})
