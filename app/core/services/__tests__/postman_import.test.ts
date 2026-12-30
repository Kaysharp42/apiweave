import fs from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { JsonValue } from "@shared/types/JsonValue"
import { initDatabase, type InitializedDatabase } from "../../db"
import { CollectionRepository, EnvironmentRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { ScopeResolver } from "../scope_resolver"
import { ProjectExportService } from "../project_export_service"
import { convertPostmanCollection, convertTestScript, isPostmanCollection } from "../postman_import"

const FIXTURES = path.join(__dirname, "__fixtures__")
const readFixture = (name: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(FIXTURES, name), "utf8")) as Record<string, unknown>
const collection = readFixture("shop.postman_collection.json")
const environment = readFixture("shop.postman_environment.json")

/** Every credential literal in the fixtures: none may survive a conversion or an import. */
const CREDENTIAL_LITERALS = [
  "hunter2",
  "sk_test_123",
  "s3cr3t-value",
  "pw-not-imported",
  "digest-pass",
  "cached-access-token-value",
  "eyJhbGciOiJIUzI1NiJ9",
  "abc.def-123456",
]

type Node = { readonly type: string; readonly label: string; readonly config: Record<string, JsonValue> }

function convert(mode?: "folder" | "request") {
  return convertPostmanCollection(collection, { workspaceId: "ws-1", environment, mode })
}

function request(label: string): Record<string, JsonValue> {
  for (const workflow of convert().bundle.workflows) {
    const node = (workflow.nodes as unknown as Node[]).find((candidate) => candidate.label === label)
    if (node) return node.config
  }
  throw new Error(`no request ${label}`)
}

describe("Postman collection conversion", () => {
  it("makes one workflow per folder, nested folders flattened, top-level requests first", () => {
    const { preview, bundle } = convert()
    expect(preview.projectName).toBe("Shop API")
    expect(preview.workflows).toEqual([
      { name: "Shop API", requestCount: 1 },
      { name: "Auth", requestCount: 2 },
      { name: "Orders", requestCount: 2 },
      { name: "Orders / Admin", requestCount: 3 },
      { name: "Catalog", requestCount: 5 },
    ])
    const orders = bundle.workflows.find((workflow) => workflow.name === "Orders")!
    expect(orders.description).toBe("Everything about orders.")
    // Start → requests in order → End.
    const nodes = orders.nodes as unknown as (Node & { nodeId: string })[]
    const http = nodes.filter((node) => node.type === "http-request")
    expect(http.map((node) => node.label)).toEqual(["List orders", "Get order"])
    const start = nodes.find((node) => node.type === "start")!
    const end = nodes.find((node) => node.type === "end")!
    expect(orders.edges.map((edge) => {
      const { source, target } = edge as { source: string; target: string }
      return [source, target]
    })).toEqual([[start.nodeId, http[0]!.nodeId], [http[0]!.nodeId, http[1]!.nodeId], [http[1]!.nodeId, end.nodeId]])
  })

  it("makes one workflow per request on request", () => {
    const names = convert("request").preview.workflows.map((workflow) => workflow.name)
    expect(names).toHaveLength(13)
    expect(names).toContain("Orders / Admin / Upload receipt")
    expect(names[0]).toBe("Health")
  })

  it("maps method, URL, query, path variables and headers, skipping disabled rows", () => {
    expect(request("List orders")).toMatchObject({
      method: "GET",
      url: "{{env.baseUrl}}/orders",
      queryParams: [{ key: "page", value: "1" }, { key: "limit", value: "{{env.pageSize}}" }],
      headers: [{ key: "Accept", value: "application/json" }, { key: "X-Request-Id", value: "{{uuid()}}" }],
    })
    expect(request("Get order")).toMatchObject({
      url: "{{env.baseUrl}}/orders/{orderId}",
      pathVariables: [{ key: "orderId", value: "{{env.orderId}}" }],
    })
  })

  it("maps every body mode", () => {
    expect(request("Login")).toMatchObject({ bodyType: "json" })
    expect(request("Export orders")).toMatchObject({
      bodyType: "x-www-form-urlencoded",
      urlEncodedEntries: [{ key: "format", value: "csv", active: true }, { key: "since", value: "{{iso_timestamp()}}", active: true }],
    })
    expect(request("Upload receipt")).toMatchObject({
      bodyType: "form-data",
      formDataEntries: [{ key: "note", value: "monthly", type: "text", active: true }],
    })
    const graphql = request("Search products")
    expect(graphql["bodyType"]).toBe("graphql")
    expect(graphql["body"]).toBeUndefined()
    const { query, variables } = graphql["graphql"] as { query: string; variables: string }
    expect(query).toBe("query Search($term: String!) { products(term: $term) { id name } }")
    expect(JSON.parse(variables.replace("{{env.searchTerm}}", "shoes"))).toEqual({ term: "shoes" })
    expect(request("Ping")).toMatchObject({ bodyType: "raw", body: "ping", headers: [{ key: "Content-Type", value: "text/plain" }] })
    // An explicit Content-Type wins over the language's.
    expect(request("Import feed")["headers"]).toEqual([{ key: "Content-Type", value: "application/vnd.shop+xml" }])
    expect(request("Delete product")["body"]).toBeUndefined()
  })

  it("resolves auth through collection, folder and request, with every credential a secret reference", () => {
    expect(request("Health")["auth"]).toEqual({ type: "bearer", bearer: { token: "{{secrets.accessToken}}" } })
    expect(request("Login")["auth"]).toBeUndefined()
    // Inherited two levels down from the Orders folder.
    expect(request("Export orders")["auth"]).toEqual({
      type: "apiKey",
      apiKey: { key: "X-API-Key", value: "{{secrets.API_KEY_OF_FOLDER_ORDERS}}", addTo: "header" },
    })
    expect(request("Search products")["auth"]).toEqual({
      type: "oauth2",
      oauth2: {
        grantType: "client_credentials",
        tokenUrl: "{{env.baseUrl}}/oauth/token",
        clientId: "shop-client",
        clientSecret: "{{secrets.OAUTH_2_0_CLIENT_SECRET_OF_FOLDER_CATALOG}}",
        scope: "catalog:read",
        clientAuth: "body",
      },
    })
    expect(request("Delete product")["auth"]).toEqual({ type: "basic", basic: { username: "admin", password: "{{secrets.adminPassword}}" } })
    expect(request("Legacy report")["auth"]).toBeUndefined()
    expect(convert().preview.warnings).toContain(
      'request "Legacy report" uses digest auth, which APIWeave does not support; its requests are imported without auth',
    )
  })

  it("lists every secret to create and never carries a credential value", () => {
    const { preview, bundle } = convert()
    expect(preview.requiredSecrets.map((secret) => secret.name).sort()).toEqual([
      "API_KEY_OF_FOLDER_ORDERS",
      "LOGIN_PASSWORD",
      "OAUTH_2_0_CLIENT_SECRET_OF_FOLDER_CATALOG",
      "accessToken",
      "adminPassword",
    ])
    expect(bundle.secretReferences.map((ref) => ref.name).sort()).toEqual(preview.requiredSecrets.map((secret) => secret.name).sort())
    expect(request("Login")["body"]).toBe('{\n  "username": "{{env.username}}",\n  "password": "{{secrets.LOGIN_PASSWORD}}"\n}')
    const serialized = JSON.stringify(bundle)
    for (const literal of CREDENTIAL_LITERALS) expect(serialized).not.toContain(literal)
  })

  it("puts plain variables in one environment, environment over collection, and script-set ones in workflow variables", () => {
    const { bundle, preview } = convert()
    expect(bundle.environments).toHaveLength(1)
    expect(bundle.environments[0]).toMatchObject({
      name: "Postman: Staging",
      variables: { baseUrl: "https://staging.example.test", pageSize: "20", username: "shopper", searchTerm: "shoes", orderId: "", productId: "" },
    })
    expect(preview.environment).toEqual({ name: "Postman: Staging", variableCount: 6 })
    for (const workflow of bundle.workflows) expect(workflow.selectedEnvironmentId).toBe("postman_environment")

    const auth = bundle.workflows.find((workflow) => workflow.name === "Auth")!
    expect(auth.variables).toEqual({ accessToken: "", userId: "" })
    expect(request("Me")).toMatchObject({
      url: "{{env.baseUrl}}/users/{{variables.userId}}",
      auth: { type: "bearer", bearer: { token: "{{variables.accessToken}}" } },
    })
    expect(preview.warnings).toContain("Variable {{orderId}} has no value in the collection or environment; set it in the imported environment")
  })

  it("names the collection itself as the environment without an environment file", () => {
    const { bundle } = convertPostmanCollection(collection, { workspaceId: "ws-1" })
    expect(bundle.environments[0]).toMatchObject({ name: "Postman: Shop API", variables: { baseUrl: "https://api.example.test" } })
  })

  it("maps dynamic variables with an equivalent and warns about the rest", () => {
    expect(request("Random product")).toMatchObject({
      headers: [{ key: "X-Sent-At", value: "{{timestamp()}}" }],
      queryParams: [{ key: "seed", value: "{{randomNumber(3)}}" }, { key: "name", value: "{{$randomFirstName}}" }],
    })
    expect(convert().preview.warnings).toContain("Dynamic variable {{$randomFirstName}} has no APIWeave equivalent; it is left as is")
  })

  it("turns status checks and response-variable scripts into expectedStatus and extractors", () => {
    expect(request("Health")["expectedStatus"]).toBe(200)
    expect(request("Login")).toMatchObject({
      expectedStatus: 200,
      extractors: { accessToken: "response.body.data.token", userId: "response.body.data.user.id" },
    })
    // A fully converted script leaves no note behind; a partial one is kept with a warning.
    const auth = convert().bundle.workflows.find((workflow) => workflow.name === "Auth")!
    expect((auth.nodes as unknown as Node[]).some((node) => node.type === "note")).toBe(false)
    const orders = convert().bundle.workflows.find((workflow) => workflow.name === "Orders")!
    const note = (orders.nodes as unknown as Node[]).find((node) => node.type === "note")!
    expect(note.config["content"]).toContain("pm.expect(pm.response.json().items.length).to.be.above(0);")
    expect(note.config["content"]).toContain('pm.variables.set("requestedAt", Date.now());')
    expect(convert().preview.warnings).toEqual(expect.arrayContaining([
      '"Orders" › "List orders": test script partly converted; its text is kept in a note on the canvas',
      '"Orders" › "Get order": prerequest script not converted; its text is kept in a note on the canvas',
      '"Orders / Admin" › "Upload receipt": form-data file field "receipt" skipped; add the file on the node',
    ]))
  })

  it("keeps collection and folder scripts in descriptions, withholding one that holds a credential", () => {
    const { bundle, preview } = convert()
    expect(bundle.workflows.find((workflow) => workflow.name === "Catalog")!.description).toContain(
      'Folder "Catalog" prerequest script (not converted):\npm.request.headers.add({ key: "X-Trace", value: "catalog" });',
    )
    expect(bundle.project.description).toContain("Orders, catalog and auth for the demo shop.")
    expect(bundle.project.description).toContain("Withheld: this script holds what looks like a credential.")
    expect(preview.warnings).toContain("Collection-level scripts are not converted; they are kept in the project description")
  })

  it("falls back on unsupported methods and bodies, and withholds a raw body that is a credential", () => {
    const edge = {
      info: { name: "Edge", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
      item: [
        {
          name: "Purge",
          request: { method: "purge", url: "https://edge.test/cache", header: [{ key: "X-Trace", value: "Bearer abc.def-123456" }], body: { mode: "file" } },
          event: [{ listen: "test", script: { exec: ['console.log("hi")'] } }],
        },
        { name: "Plain", request: "https://edge.test/plain" },
        { name: "Off", request: { method: "POST", url: "https://edge.test/off", body: { mode: "raw", raw: "x", disabled: true } } },
        {
          name: "Token",
          request: { method: "POST", url: "https://edge.test/t", body: { mode: "raw", raw: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln", options: { raw: { language: "yaml" } } } },
          event: [{ listen: "test", script: { exec: ["pm.response.to.have.status(200);", "pm.response.to.have.status(201);"] } }],
        },
        { name: "Gql", request: { method: "POST", url: "https://edge.test/gql", body: { mode: "graphql", graphql: { query: "{ a }" } } } },
        { name: "None", request: { method: "POST", url: "https://edge.test/n", body: { mode: "none" } } },
      ],
    }
    const { bundle, preview } = convertPostmanCollection(edge, { workspaceId: "ws" })
    const nodes = bundle.workflows[0]!.nodes as unknown as Node[]
    const config = (label: string): Record<string, JsonValue> => nodes.find((node) => node.label === label)!.config
    const base = { headers: [], queryParams: [], cookies: [], timeout: 30, followRedirects: true, extractors: {} }
    expect(config("Purge")).toEqual({ ...base, method: "GET", url: "https://edge.test/cache", headers: [{ key: "X-Trace", value: "Bearer {{secrets.PURGE_X_TRACE}}" }] })
    expect(config("Plain")).toEqual({ ...base, method: "GET", url: "https://edge.test/plain" })
    expect(config("Off")).toEqual({ ...base, method: "POST", url: "https://edge.test/off" })
    expect(config("None")).toEqual({ ...base, method: "POST", url: "https://edge.test/n" })
    expect(config("Gql")).toEqual({ ...base, method: "POST", url: "https://edge.test/gql", bodyType: "graphql", graphql: { query: "{ a }" } })
    const token = config("Token")
    expect(token).toEqual({ ...base, method: "POST", url: "https://edge.test/t", body: "{{secrets.TOKEN_BODY}}", bodyType: "raw", expectedStatus: [200, 201] })
    expect(Object.keys(token)).toEqual([
      "method", "url", "headers", "queryParams", "cookies", "timeout", "followRedirects", "body", "bodyType", "expectedStatus", "extractors",
    ])
    expect(nodes.find((node) => node.type === "note")!.config["content"]).toContain('### Purge — test script\n```js\nconsole.log("hi")\n```')
    expect(preview.requiredSecrets).toEqual([{ name: "PURGE_X_TRACE", usedBy: "Purge X-Trace" }, { name: "TOKEN_BODY", usedBy: "Token body" }])
    expect(preview.warnings).toEqual([
      '"Edge" › "Purge": method PURGE is not supported; imported as GET',
      '"Edge" › "Purge": file body is not supported; imported without a body',
      '"Edge" › "Purge": test script not converted; its text is kept in a note on the canvas',
    ])
  })

  it("rejects Collection v1 and v2.0 files with a clear message", () => {
    const v1 = { id: "x", name: "Old", order: [], requests: [] }
    expect(isPostmanCollection(v1)).toBe(true)
    expect(() => convertPostmanCollection(v1, { workspaceId: "ws" })).toThrow(/Postman Collection v1 file.*Collection v2\.1/)
    const v20 = { info: { name: "Mid", schema: "https://schema.getpostman.com/json/collection/v2.0.0/collection.json" }, item: [] }
    expect(() => convertPostmanCollection(v20, { workspaceId: "ws" })).toThrow(/v2\.0 file/)
    const broken = { info: { name: "Bad", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" }, item: "nope" }
    expect(() => convertPostmanCollection(broken, { workspaceId: "ws" })).toThrow(/Invalid Postman collection: item/)
    const empty = { info: { name: "Empty", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" }, item: [] }
    expect(() => convertPostmanCollection(empty, { workspaceId: "ws" })).toThrow(/no requests/)
  })
})

describe("convertTestScript", () => {
  it("recognizes status checks and response JSON paths and nothing else", () => {
    expect(convertTestScript('pm.test("ok", () => {\n  pm.response.to.have.status(201);\n});')).toEqual({
      expectedStatus: [201],
      extractors: new Map(),
      complete: true,
    })
    const extracted = convertTestScript('const body = pm.response.json();\npm.collectionVariables.set("first", body.items[0].id);\npm.environment.set("raw", pm.response.json().token)')
    expect([...extracted.extractors]).toEqual([["first", "response.body.items[0].id"], ["raw", "response.body.token"]])
    expect(extracted.complete).toBe(true)
    // An expression that is not a response JSON path stays a script.
    expect(convertTestScript('pm.environment.set("t", Date.now());')).toMatchObject({ extractors: new Map(), complete: false })
    expect(convertTestScript('pm.expect(pm.response.code).to.equal(404);\nconsole.log("x")')).toMatchObject({ expectedStatus: [404], complete: false })
  })
})

describe("Postman import into the database", () => {
  let db: InitializedDatabase
  let workspaceId: string
  let workflows: WorkflowRepository
  let environments: EnvironmentRepository
  let collections: CollectionRepository
  let projects: ProjectExportService

  beforeEach(() => {
    db = initDatabase({ databasePath: ":memory:" })
    const workspaces = new WorkspaceRepository(db.kvStore)
    workflows = new WorkflowRepository(db.kvStore)
    environments = new EnvironmentRepository(db.kvStore)
    collections = new CollectionRepository(db.kvStore)
    const scopeResolver = new ScopeResolver({
      workspaceExists: (id) => workspaces.getById(id) !== undefined,
      environmentExists: (id) => environments.getById(id) !== undefined,
    })
    projects = new ProjectExportService(collections, workflows, environments, scopeResolver)
    workspaceId = workspaces.create({ name: "test", slug: "test" }).workspaceId
  })

  afterEach(() => db.close())

  it("creates the project, its workflows and the environment, and stores no credential", async () => {
    const { bundle } = convertPostmanCollection(collection, { workspaceId, environment })
    const result = await projects.importProject(workspaceId, bundle)

    const project = collections.getById(result.projectId)!
    expect(project.name).toBe("Shop API")
    const imported = workflows.listByCollection(workspaceId, result.projectId).items
    expect(imported.map((workflow) => workflow.name).sort()).toEqual(["Auth", "Catalog", "Orders", "Orders / Admin", "Shop API"])
    const [env] = environments.listByWorkspace(workspaceId).items
    expect(env?.name).toBe("Postman: Staging")
    for (const workflow of imported) expect(workflow.selectedEnvironmentId).toBe(env?.environmentId)
    expect(result.missingSecrets).toHaveLength(5)

    const stored = JSON.stringify([imported, environments.listByWorkspace(workspaceId).items, project])
    for (const literal of CREDENTIAL_LITERALS) expect(stored).not.toContain(literal)
  })
})

describe("Postman collection and the person's own values", () => {
  const asking = {
    info: { name: "Asks", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
    variable: [{ key: "baseUrl", value: "https://api.example.com" }],
    auth: { type: "oauth2", oauth2: [{ key: "grant_type", value: "client_credentials" }, { key: "clientSecret", value: "{{clientSecret}}" }] },
    item: [
      {
        name: "Github",
        request: {
          method: "GET",
          url: "{{baseUrl}}/x?page={{env.PAGE}}",
          header: [
            // A literal whose secret is named after the request and the header: GITHUB_TOKEN.
            { key: "Token", value: "made-up-value-1234" },
            { key: "X-Key", value: "{{apiKey}}" },
            { key: "X-Other", value: "{{secrets.OTHER}}" },
          ],
        },
      },
    ],
  }
  const own = new Set(["GITHUB_TOKEN", "apiKey", "clientSecret"])
  const httpConfig = (keep?: string[]) => {
    const { bundle, preview } = convertPostmanCollection(asking, { workspaceId: "w", ownSecrets: own, keep })
    const node = (bundle.workflows[0]!.nodes as Record<string, JsonValue>[]).find((item) => item["type"] === "http-request")!
    return { preview, config: node["config"] as Record<string, JsonValue> }
  }

  const only = (collection: object) => {
    const { bundle, preview } = convertPostmanCollection(
      { info: asking.info, ...collection },
      { workspaceId: "w" },
    )
    const node = (bundle.workflows[0]!.nodes as Record<string, JsonValue>[]).find((item) => item["type"] === "http-request")!
    return { preview, variables: bundle.environments[0]?.variables, config: node["config"] as Record<string, JsonValue> }
  }
  const get = (url: string, header: string[] = []) => ({
    name: "r",
    request: { method: "GET", url, header: header.map((value, index) => ({ key: `h${index}`, value })) },
  })

  it("takes a name the collection defines for its own, dots and all, and never as the person's", () => {
    const { preview, variables, config } = only({
      variable: [{ key: "env.host", value: "https://a.example.com" }, { key: "data.id", value: "7" }],
      item: [get("{{env.host}}/x", ["{{data.id}}", "{{env.other}}"])],
    })

    expect(config["url"]).toBe("{{env.env_host}}/x")
    expect(config["headers"]).toEqual([{ key: "h0", value: "{{env.data_id}}" }, { key: "h1", value: "[not imported: env.other]" }])
    expect(variables).toEqual({ env_host: "https://a.example.com", data_id: "7" })
    expect(preview.references?.map((item) => item.reference)).toEqual(["env.other"])
  })

  it("makes a variable of the collection out of a name that would read a step's answer", () => {
    const { preview, config } = only({ item: [get("https://a.example.com/{{login}}", ["{{login.body}}", "{{$randomFirstName}}"])] })

    expect(config["url"]).toBe("https://a.example.com/{{env.login}}")
    expect(config["headers"]).toEqual([{ key: "h0", value: "{{env.login_body}}" }, { key: "h1", value: "{{$randomFirstName}}" }])
    expect(preview.references).toBeUndefined()
  })

  it("names the server that the collection's own values make of an address", () => {
    const { preview } = only({
      variable: [{ key: "baseUrl", value: "https://other.example.com" }],
      item: [get("https://a.example.com/x", ["{{secrets.T}}"]), get("{{baseUrl}}/x", ["{{secrets.T}}"]), get("{{nowhere}}/x", ["{{secrets.T}}"])],
    })

    expect(preview.references).toMatchObject([{ reference: "secrets.T", requests: 3, hosts: ["a.example.com", "other.example.com"], unknownServer: 1 }])
  })

  it("names the server of the value that the environment ends up with, of two variables with one name", () => {
    const { preview, variables } = only({
      variable: [{ key: "base.url", value: "https://first.example.com" }, { key: "base_url", value: "https://second.example.com" }],
      item: [get("{{base.url}}/x", ["{{secrets.T}}"])],
    })

    expect(variables).toEqual({ base_url: "https://second.example.com" })
    expect(preview.references).toMatchObject([{ hosts: ["second.example.com"], unknownServer: 0 }])
    expect(preview.warnings).toContain("Variables {{base.url}} and {{base_url}} both become base_url: they share one value after import")
  })

  it("warns when two variables take one name after import, names both old names and the new one, and holds no value", () => {
    const { preview, variables, config } = only({
      variable: [
        { key: "base-url", value: "https://first.example.com/secret-path" },
        { key: "base_url", value: "https://second.example.com/other-path" },
      ],
      item: [get("{{base-url}}/x")],
    })

    expect(variables).toEqual({ base_url: "https://second.example.com/other-path" })
    expect(config["url"]).toBe("{{env.base_url}}/x")
    const clash = preview.warnings.find((warning) => warning.includes("both become"))
    expect(clash).toBe("Variables {{base-url}} and {{base_url}} both become base_url: they share one value after import")
    expect(clash).not.toContain("first.example.com")
    expect(clash).not.toContain("second.example.com")
  })

  it("does not warn about a name when no other variable takes it", () => {
    const { preview, variables, config } = only({
      variable: [{ key: "base-url", value: "https://a.example.com" }],
      item: [get("{{base-url}}/x")],
    })

    expect(variables).toEqual({ base_url: "https://a.example.com" })
    expect(config["url"]).toBe("{{env.base_url}}/x")
    expect(preview.warnings).toEqual([
      "Variable {{base-url}} is renamed base_url: APIWeave names use letters, digits and underscores",
    ])
  })

  it("keeps the later value of the same variable name twice without warning", () => {
    const { preview, variables, config } = only({
      variable: [
        { key: "base_url", value: "https://first.example.com" },
        { key: "base_url", value: "https://second.example.com" },
      ],
      item: [get("{{base_url}}/x")],
    })

    expect(variables).toEqual({ base_url: "https://second.example.com" })
    expect(config["url"]).toBe("{{env.base_url}}/x")
    expect(preview.warnings).toEqual([])
  })

  it("does not warn when one of two variables with one name is a secret", () => {
    const { preview } = only({
      variable: [
        { key: "base-url", value: "https://first.example.com", type: "secret" },
        { key: "base_url", value: "https://second.example.com" },
      ],
      item: [get("{{base-url}}/x", ["{{base_url}}"])],
    })

    expect(preview.warnings.filter((warning) => warning.includes("both become"))).toEqual([])
  })

  it("warns when two secret variables take one name after import, and holds neither value", () => {
    const { preview } = only({
      variable: [
        { key: "base-url", value: "first-secret-value", type: "secret" },
        { key: "base_url", value: "second-secret-value", type: "secret" },
      ],
      item: [get("{{base-url}}/x")],
    })

    const clash = preview.warnings.find((warning) => warning.includes("both become"))
    expect(clash).toBe("Variables {{base-url}} and {{base_url}} both become base_url: they share one value after import")
    expect(clash).not.toContain("first-secret-value")
    expect(clash).not.toContain("second-secret-value")
  })

  it("keeps a value of the collection that an undefined name would share", () => {
    const { variables, preview } = only({
      variable: [{ key: "base_url", value: "https://a.example.com." }],
      item: [get("{{base_url}}evil.example/{{base.url}}", ["{{secrets.T}}"])],
    })

    expect(variables).toEqual({ base_url: "https://a.example.com." })
    expect(preview.references).toMatchObject([{ hosts: ["a.example.com.evil.example"] }])
  })

  it("names no server for a variable that is called like a function", () => {
    const { preview } = only({
      variable: [{ key: "$randomUUID", value: "a.example.com" }],
      item: [get("https://{{$randomUUID}}/x", ["{{secrets.T}}"])],
    })

    expect(preview.references).toMatchObject([{ hosts: [], unknownServer: 1 }])
  })

  it("names no server for a variable that a script sets", () => {
    const { preview } = only({
      variable: [{ key: "part", value: "a.example.com" }],
      item: [{ ...get("https://{{part}}/x", ["{{secrets.T}}"]), event: [{ listen: "test", script: { exec: ['pm.environment.set("part", pm.response.json().next);'] } }] }],
    })

    expect(preview.references).toMatchObject([{ reference: "secrets.T", hosts: [], unknownServer: 1 }])
  })

  it("warns about an OAuth 2.0 client ID that is a secret, which a run does not fill", () => {
    const oauth2 = [{ key: "grant_type", value: "client_credentials" }, { key: "clientId", value: "{{cid}}" }]
    const { preview, config } = only({
      variable: [{ key: "cid", value: "made-up", type: "secret" }],
      auth: { type: "oauth2", oauth2 },
      item: [get("https://a.example.com/x")],
    })

    expect(config["auth"]).toMatchObject({ oauth2: { clientId: "{{secrets.cid}}" } })
    expect(preview.warnings).toContainEqual(expect.stringContaining("the OAuth 2.0 client ID is a secret"))
  })

  it("reads a long line of unclosed script calls in linear time", { timeout: 60_000 }, () => {
    const exec = ['pm.environment.set("a", '.repeat(20_000)]
    const started = performance.now()
    only({ item: [{ ...get("https://a.example.com/x"), event: [{ listen: "test", script: { exec } }] }] })
    expect(performance.now() - started).toBeLessThan(3_000)
  })

  it("is given no secret the person already has, and nothing the file wrote itself", () => {
    const { preview, config } = httpConfig()

    expect(config["url"]).toBe("{{env.baseUrl}}/x")
    expect(config["queryParams"]).toEqual([{ key: "page", value: "[not imported: env.PAGE]" }])
    expect(config["headers"]).toEqual([
      { key: "Token", value: "[not imported: secrets.GITHUB_TOKEN]" },
      { key: "X-Key", value: "[not imported: secrets.apiKey]" },
      { key: "X-Other", value: "[not imported: secrets.OTHER]" },
    ])
    expect((config["auth"] as { oauth2: object }).oauth2).not.toHaveProperty("clientSecret")
    expect(preview.references?.map((item) => item.reference)).toEqual([
      "env.PAGE", "secrets.apiKey", "secrets.clientSecret", "secrets.GITHUB_TOKEN", "secrets.OTHER",
    ])
    expect(preview.requiredSecrets).toEqual([])
  })

  it("uses a secret the person has when they say so", () => {
    const { config } = httpConfig(["secrets.apiKey", "secrets.clientSecret"])

    expect((config["headers"] as { value: string }[])[1]!.value).toBe("{{secrets.apiKey}}")
    expect((config["auth"] as { oauth2: { clientSecret: string } }).oauth2.clientSecret).toBe("{{secrets.clientSecret}}")
  })
})
