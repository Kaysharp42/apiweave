import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { IpcRouter } from "../../ipc/router"
import { registerAllHandlers } from "../../ipc/handlers"
import { createMcpBenchmarkRuntime } from "../harness/services"
import { createMcpServer } from "../server"

/** Every value that must not reach an agent holds this. */
const X = "Zq7hunter2Wx"
const JWT = "eyJhbGciOi.eyJzdWIiOjF9.c2lnbmF0dXJl"
const json = JSON.stringify
const at = { x: 0, y: 0 }

const step = (nodeId: string, type: string, config: Record<string, unknown>) => ({ nodeId, type, position: at, config })
const http = (nodeId: string, config: Record<string, unknown>) =>
  step(nodeId, "http-request", { method: "POST", url: "https://x.test/a", ...config })

const NODES = [
  step("s", "start", {}),
  http("json", { body: json({ password: `${X}0`, keep: "{{env.KEEP}}" }) }),
  http("unquoted", { body: `{"id": {{variables.id}}, "password": "${X}1"}` }),
  http("soap", { bodyType: "soap", soap: { envelope: `<Password>${X}2</Password>` } }),
  step("grpc", "grpc", { target: "h:1", metadata: [{ key: "authorization", value: `Bearer ${X}3` }], message: json({ password: `${X}4` }) }),
  step("ws", "websocket", { url: "wss://x.test", messages: [{ type: "text", data: json({ password: `${X}5` }) }] }),
  step("fill", "browser", { action: "fill", locator: { kind: "label", value: "Password" }, value: `${X}6` }),
  http("gql", { bodyType: "graphql", graphql: { query: `{ login(password: "${X}7") { id } }` } }),
  http("yaml", { body: `user: a\npassword: ${X}8\n` }),
  http("query", { url: `https://x.test/a?password=my ${X}9` }),
  http("beside", { headers: [{ key: "Authorization", value: `{{env.A}}${X}a` }] }),
  { ...http("labelled", { url: "https://x.test/a?password=b" }), label: `password=${X}L` },
  http("login", { url: `https://u:${X}b@x.test/a?page=2` }),
  http("fragment", { url: `https://x.test/a#access_token=${X}c` }),
  http("path", { url: `https://x.test/${JWT}/a` }),
  step("route", "browser", { action: "navigate", url: "https://x.test/#/home" }),
]

let db: ReturnType<typeof createMcpBenchmarkRuntime>["db"]
let client: Client
let workspaceId: string
let workflowId: string
let projectId: string
let environmentId: string
let router: IpcRouter

async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; ok: boolean; result: Record<string, unknown> }> {
  const response = await client.callTool({ name, arguments: { workspaceId, ...args } })
  const text = (response.content as Array<{ text?: string }>).map((part) => part.text ?? "").join("")
  const structured = response.structuredContent as { result?: Record<string, unknown> } | undefined
  return { text: text + json(structured ?? {}), ok: response.isError !== true, result: structured?.result ?? {} }
}

async function dispatch<T>(domain: string, action: string, payload: Record<string, unknown>): Promise<T> {
  const response = await router.dispatch({ domain, action, payload })
  if (!response.ok) throw new Error(json(response.error))
  return response.data as T
}

/** The workflow as it is stored, which the app's own window reads. */
const stored = async (): Promise<string> => json(await dispatch("workflows", "get", { workspaceId, workflowId }))

beforeEach(async () => {
  const runtime = createMcpBenchmarkRuntime()
  db = runtime.db
  router = new IpcRouter()
  registerAllHandlers(router, runtime.deps)
  const server = createMcpServer(router, "test")
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  await server.connect(theirs)
  client = new Client({ name: "test", version: "1" })
  await client.connect(ours)
  workspaceId = (await dispatch<{ workspaceId: string }>("workspaces", "create", { name: "W", isPersonal: false })).workspaceId
  projectId = (await dispatch<{ collectionId: string }>("projects", "create", { workspaceId, name: "P" })).collectionId
  workflowId = (await dispatch<{ workflowId: string }>("workflows", "create", {
    workspaceId,
    name: "F",
    description: `password: ${X}d`,
    nodes: NODES,
    edges: [],
    variables: { db_pass: `${X}v`, keep: "seen", dsn: `https://u:${X}f@x.test/#top`, account: { private_key: `${X}k`, user: "u" } },
  })).workflowId
  await dispatch("workflows", "attachToCollection", { workspaceId, workflowId, collectionId: projectId })
  environmentId = (await dispatch<{ environmentId: string }>("environments", "create", { workspaceId, name: "E" })).environmentId
  await dispatch("environments", "setVariable", { workspaceId, environmentId, name: "pin", value: `${X}e` })
  await dispatch("environments", "update", { workspaceId, environmentId, swaggerDocUrl: `https://u:${X}s@x.test/o.json` })
  await dispatch("workflows", "setEnvironment", { workspaceId, workflowId, environmentId })
  await dispatch("nodePresets", "create", {
    workspaceId,
    name: "Preset",
    nodeType: "grpc",
    config: { target: "h:1", message: json({ password: `${X}p` }) },
  })
})

afterEach(async () => {
  await client.close()
  db.close()
})

describe("what MCP reads withhold", () => {
  it("shows no typed credential in any read of a workflow, a preset, an environment or an export", async () => {
    const nodeIds = NODES.map((node) => node.nodeId)
    const reads = {
      nodes: await call("workflows_get", { workflowId, view: "nodes", nodeIds }),
      outline: await call("workflows_get", { workflowId }),
      full: await call("workflows_get", { workflowId, view: "full" }),
      debug: await call("workflows_debugContext", { workflowId, nodeIds }),
      diagnosis: await call("workflow_diagnose", { workflowId }),
      revisions: await call("workflows_listRevisions", { workflowId }),
      search: await call("workflows_search"),
      nodeSearch: await call("workflows_searchNodes", { query: "password" }),
      map: await call("workspaces_map"),
      presets: await call("nodePresets_list"),
      environments: await call("environments_list"),
      environment: await call("environments_get", { environmentId }),
      projects: await call("projects_list"),
      exported: await call("projects_export", { projectId }),
    }
    for (const [name, read] of Object.entries(reads)) {
      expect.soft(read.ok, `${name}: ${read.text.slice(0, 300)}`).toBe(true)
      expect.soft(read.text, name).not.toContain(X)
      expect.soft(read.text, name).not.toContain(JWT)
    }
    expect(reads.nodes.text).toContain("{{env.KEEP}}")
    expect(reads.nodes.text).toContain("{{variables.id}}")
    expect(reads.full.text).toContain("seen")
    expect(reads.exported.text).toContain("seen")
  })

  it("keeps what stands after a hidden value readable", async () => {
    const nodes = [
      http("address", { url: "https://x.test/a?token=abc&page=2&sort=name" }),
      http("body", { body: json({ grant_type: "password", after: "KEPT1" }) }),
      http("script", { scripts: { preRequest: 'const url = "https://x.test/?token=abc"\nconst after = "KEPT2"' } }),
      http("pair", { body: json({ name: "password", value: `${X}q` }) }),
    ]
    await dispatch("workflows", "patch", { workspaceId, workflowId, upsertNodes: nodes })
    const read = await call("workflows_get", { workflowId, view: "nodes", nodeIds: nodes.map((node) => node.nodeId) })
    expect(read.text).toContain("page=2&sort=name")
    expect(read.text).toContain("KEPT1")
    expect(read.text).toContain("KEPT2")
    expect(read.text).not.toContain(X)
  })

  it("reads a node config schema, which is the app's own text, as it is", async () => {
    const response = await client.callTool({ name: "workflows_nodeSchema", arguments: { type: "grpc" } })
    expect(response.isError).not.toBe(true)
    expect(json(response)).not.toContain("<SECRET>")
  })

  it("reads the fragment of a page address by the address rules, so that a route is saved as it was", async () => {
    const page = (nodeId: string, fragment: string) => step(nodeId, "browser", { action: "navigate", url: `https://app.test/${fragment}` })
    const nodes = [
      page("route", "#/login"), page("order", "#/orders/42"), page("anchor", "#top"), page("list", "#/list?page=2"),
      page("implicit", "#access_token=abc&state=x"), page("reset", "#/reset?token=abc"), page("jwt", `#/a/${JWT}`),
      page("unsplit", "#/cb/access_token=abc"),
    ]
    await dispatch("workflows", "patch", { workspaceId, workflowId, upsertNodes: nodes })
    const read = await call("workflows_get", { workflowId, view: "nodes", nodeIds: nodes.map((node) => node.nodeId) })
    const shown = (read.result["nodes"] as Array<{ config: { url: string } }>).map((node) => node.config.url.slice("https://app.test/".length))
    expect(shown).toEqual([
      "#/login", "#/orders/42", "#top", "#/list?page=2",
      "#access_token=<SECRET>&state=x", "#/reset?token=<SECRET>", "#/a/<SECRET>", "#<SECRET>",
    ])

    const before = await stored()
    const [route] = read.result["nodes"] as Array<{ config: unknown }>
    const written = await call("workflows_patch", { workflowId, upsertNodes: [{ nodeId: "route", config: route!.config }] })
    expect(written.ok, written.text).toBe(true)
    expect(json(JSON.parse(await stored()).nodes)).toBe(json(JSON.parse(before).nodes))
  })

  it("does not let a node search find out a withheld value", async () => {
    expect((await call("workflows_searchNodes", { workflowId, query: `${X}6` })).result["totalMatched"]).toBe(0)
    expect((await call("workflows_searchNodes", { workflowId, query: "password" })).result["totalMatched"]).toBeGreaterThan(0)
  })

  it("loses nothing when a read is written back: the write is refused with the place named, or changes nothing", async () => {
    const before = await stored()
    const held = async () => {
      const workflow = await dispatch<{ nodes: Array<Record<string, unknown>>; variables: unknown }>("workflows", "get", { workspaceId, workflowId })
      const environment = await dispatch<Record<string, unknown>>("environments", "get", { workspaceId, environmentId })
      const presets = await dispatch("nodePresets", "list", { workspaceId })
      return json([workflow.nodes.map((node) => [node["label"], node["config"]]), workflow.variables, environment["variables"], environment["swaggerDocUrl"], presets])
    }
    const original = await held()
    const writtenBack = async (tool: string, args: Record<string, unknown>, place: string) => {
      const written = await call(tool, args)
      if (written.ok) expect.soft(await held(), place).toBe(original)
      else expect.soft(written.text, place).toMatch(new RegExp(`placeholder.*${place}`))
    }

    const read = await call("workflows_get", { workflowId, view: "nodes", nodeIds: NODES.map((node) => node.nodeId) })
    for (const { nodeId, label, config } of read.result["nodes"] as Array<{ nodeId: string; label?: string; config: unknown }>) {
      await writtenBack("workflows_patch", { workflowId, upsertNodes: [{ nodeId, config }] }, "config")
      if (label?.includes("<SECRET>")) await writtenBack("workflows_patch", { workflowId, upsertNodes: [{ nodeId, label }] }, "label")
    }
    const full = await call("workflows_get", { workflowId, view: "full" })
    for (const [name, value] of Object.entries(full.result["variables"] as Record<string, unknown>)) {
      await writtenBack("workflows_patch", { workflowId, setVariables: { [name]: value } }, name)
    }
    const environment = (await call("environments_get", { environmentId })).result
    await writtenBack("environments_update", { environmentId, variables: environment["variables"] }, "pin")
    await writtenBack("environments_update", { environmentId, swaggerDocUrl: environment["swaggerDocUrl"] }, "swaggerDocUrl")
    const [preset] = (await call("nodePresets_list")).result["items"] as Array<{ presetId: string; config: unknown }>
    await writtenBack("nodePresets_update", { presetId: preset!.presetId, config: preset!.config }, "config")
    expect(await held()).toBe(original)

    const patched = await call("workflows_patch", { workflowId, upsertNodes: [{ nodeId: "grpc", label: "Renamed" }] })
    expect(patched.ok, patched.text).toBe(true)
    expect((await stored()).match(new RegExp(X, "g"))).toHaveLength(before.match(new RegExp(X, "g"))!.length)
  })
})
