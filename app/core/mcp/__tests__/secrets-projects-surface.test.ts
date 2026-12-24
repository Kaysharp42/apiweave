import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { createMcpBenchmarkRuntime, openMcpBenchmarkClient } from "../harness/services"
import type { McpBenchmarkRuntime } from "../harness/types"
import { MCP_GUIDES } from "../guide"
import { MCP_TOOLS } from "../tools"

type ToolResult = { content: Array<{ type: string; text?: string }>; isError?: boolean }

let runtime: McpBenchmarkRuntime
let client: Client
let close: () => Promise<void>
let workspaceId: string

beforeEach(async () => {
  runtime = createMcpBenchmarkRuntime()
  ;({ client, close } = await openMcpBenchmarkClient(runtime.deps))
  workspaceId = runtime.repositories.workspaces.create({ name: "Surface", slug: "surface" }).workspaceId
})

afterEach(async () => {
  await close()
  runtime.db.close()
})

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = (await client.callTool({ name, arguments: args })) as ToolResult
  return { text: result.content[0]?.text ?? "", isError: result.isError === true }
}

describe("secrets_list", () => {
  it("lists the workspace scope when only workspaceId is given", async () => {
    const list = vi.spyOn(runtime.deps.secrets, "list")
    const result = await call("secrets_list", { workspaceId })
    expect(result.isError).toBe(false)
    expect(list).toHaveBeenCalledWith(workspaceId, "workspace", workspaceId)
  })

  it("still needs the environment id for an environment scope", async () => {
    const result = await call("secrets_list", { workspaceId, scopeType: "environment" })
    expect(result.isError).toBe(true)
    expect(result.text).toContain("scopeId")
  })
})

describe("a project's id", () => {
  it("is collectionId, and the project carries no projectId", async () => {
    const created = await call("projects_create", { workspaceId, name: "Checkout" })
    const project = JSON.parse(created.text) as Record<string, unknown>
    expect(project["collectionId"]).toEqual(expect.any(String))
    expect(project).not.toHaveProperty("projectId")
  })

  it("is explained on the project tools, naming the ones that call it projectId", () => {
    for (const spec of MCP_TOOLS.filter((tool) => tool.domain === "projects" && ["create", "get", "update", "delete", "list", "run", "listRuns", "export"].includes(tool.action))) {
      expect(spec.description, spec.action).toContain("A project's id is its `collectionId`; projects_run, projects_listRuns and projects_export call that same id `projectId`.")
    }
  })
})

describe("projects_reorder and workflows_reorder", () => {
  it("list the named ones first, a later one at the top, and refuse what the list does not hold", async () => {
    const { collections, workflows } = runtime.repositories
    const project = (name: string): string => collections.create({ workspaceId, name }).collectionId
    const loose = (name: string): string => workflows.create({ workspaceId, name }).workflowId
    const [shop, billing, search] = [project("Shop"), project("Billing"), project("Search")]
    const [ping, login] = [loose("Ping"), loose("Login")]
    const member = workflows.create({ workspaceId, name: "Pay", collectionId: shop }).workflowId

    const projects = await call("projects_reorder", { workspaceId, collectionIds: [shop, search] })
    expect(JSON.parse(projects.text)).toEqual({ collectionIds: [shop, search, billing] })
    const order = await call("workflows_reorder", { workspaceId, workflowIds: [ping] })
    expect(JSON.parse(order.text)).toEqual({ workflowIds: [ping, login] })

    const late = project("Late")
    const listed = JSON.parse((await call("projects_list", { workspaceId })).text) as { items: { collectionId: string }[] }
    expect(listed.items.map((item) => item.collectionId)).toEqual([late, shop, search, billing])
    expect(workflows.listItems(workspaceId).items.map((item) => item.workflowId)).toEqual([ping, login])

    const refused = await call("workflows_reorder", { workspaceId, workflowIds: [login, member] })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain("projects_reorderWorkflows")
    expect(workflows.listItems(workspaceId).items.map((item) => item.workflowId)).toEqual([ping, login])
  })
})

describe("projects_reorderWorkflows", () => {
  it("moves the named workflows first, keeps the settings and members it leaves out, and refuses an outsider", async () => {
    const { collections, workflows } = runtime.repositories
    const { collectionId } = collections.create({ workspaceId, name: "Checkout" })
    const add = (name: string, project: string | null = collectionId): string =>
      workflows.create({ workspaceId, name, collectionId: project }).workflowId
    const [login, pay, refund, late, outsider] = [add("Login"), add("Pay"), add("Refund"), add("Late"), add("Other", null)]
    collections.update(collectionId, {
      workflowOrder: [
        { workflowId: login, order: 0, enabled: true, continueOnFail: true },
        { workflowId: pay, order: 1, enabled: true, continueOnFail: true },
        { workflowId: refund, order: 2, enabled: false, continueOnFail: false },
      ],
    })

    const result = await call("projects_reorderWorkflows", {
      workspaceId,
      collectionId,
      workflows: [{ workflowId: refund, enabled: true }, { workflowId: login }],
    })

    const expected = [
      { workflowId: refund, order: 0, enabled: true, continueOnFail: false },
      { workflowId: login, order: 1, enabled: true, continueOnFail: true },
      { workflowId: pay, order: 2, enabled: true, continueOnFail: true },
      { workflowId: late, order: 3, enabled: true, continueOnFail: true },
    ]
    expect(result.isError, result.text).toBe(false)
    expect((JSON.parse(result.text) as { workflowOrder: unknown }).workflowOrder).toEqual(expected)

    const refused = await call("projects_reorderWorkflows", { workspaceId, collectionId, workflows: [{ workflowId: pay }, { workflowId: outsider }] })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain("not in this project")
    expect(collections.getById(collectionId)?.workflowOrder).toEqual(expected)
  })
})

describe("the guides", () => {
  const guide = (slug: string): string => MCP_GUIDES.find((item) => item.slug === slug)?.text ?? ""

  it("tell an agent where a new workflow lands, how to follow a long run, and the shared-login hazard", () => {
    const startHere = guide("start-here")
    expect(startHere).toContain("`collectionId`")
    expect(startHere).toContain("workspace and project names")
    expect(startHere).toContain("`terminal: false`")
    expect(startHere).toContain("`runs_wait`")
    expect(startHere).toContain("end each other's session")
  })

  it("tell a browser author to assert the page after a save, and where node fields go", () => {
    const authoring = guide("workflow-authoring")
    expect(authoring).toContain("assert the page it shows after a successful save")
    expect(authoring).toContain("never keys of `config`")
  })
})
