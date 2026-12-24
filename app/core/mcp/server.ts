import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker"
import { ListPromptsRequestSchema } from "@modelcontextprotocol/sdk/types.js"
import { z } from "zod"
import type { IpcRouter } from "../ipc/router"
import type { RunEventBroker } from "../runner/run_event_broker"
import { registerBridgeTools } from "./bridge"
import type { McpAgentSession } from "./guarded_call"
import { MCP_GUIDES, MCP_INSTRUCTIONS, guideUri } from "./guide"
import { registerResources } from "./resources"
import { MCP_PROMPTS, MCP_PROMPT_LIST } from "./prompts"
import { promptsForClient } from "./task_words"
import { MCP_SERVER_INFO_TOOL, toolAnnotations } from "./tools"
import { encodeMcpResult } from "./result-encoding"

export const MCP_SERVER_NAME = "APIWeave"

/**
 * Build a fresh MCP server exposing the whitelisted IPC handlers as tools. A new
 * instance is created per HTTP request (stateless transport — see host.ts), which
 * is cheap: registration is a loop over the whitelisted tool specs.
 *
 * There is no custom "discovery" tool: MCP's native `tools/list` already
 * enumerates every tool with its schema + description, which is exactly what an
 * agent needs to discover the surface.
 */
export function createMcpServer(
  router: IpcRouter,
  version: string,
  broker?: RunEventBroker,
  session?: McpAgentSession,
): McpServer {
  // `instructions` rides along in the `initialize` result, which is the only
  // documentation a client receives without asking for it. Most of the agent
  // roster has no flag for standing instructions, so for those agents this is
  // the whole of what they are told about APIWeave before their first call.
  // The SDK's default validator is Ajv, which compiles schemas with `new Function`;
  // cfworker interprets them, so the host never runs generated code.
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version },
    { instructions: MCP_INSTRUCTIONS, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() },
  )

  registerBridgeTools(server, router, session)
  registerResources(server, router, broker)

  server.registerTool(
    MCP_SERVER_INFO_TOOL.name,
    {
      description: MCP_SERVER_INFO_TOOL.description,
      outputSchema: z.object({
        result: z.object({
          name: z.string(),
          version: z.string(),
          transport: z.string(),
          guides: z.array(z.object({ uri: z.string(), title: z.string(), description: z.string() })),
        }),
      }),
      annotations: toolAnnotations(MCP_SERVER_INFO_TOOL),
    },
    () => {
      // The guides are registered resources, but a client that never calls
      // resources/list would otherwise have no way to learn they exist — and
      // "the conventions are undiscoverable" is the failure this server info is
      // now expected to prevent.
      const result = {
        name: MCP_SERVER_NAME,
        version,
        transport: "loopback-http",
        guides: MCP_GUIDES.map((guide) => ({
          uri: guideUri(guide.slug),
          title: guide.title,
          description: guide.description,
        })),
      }
      return {
        content: [{ type: "text", text: encodeMcpResult(result) }],
        structuredContent: { result },
      }
    },
  )

  for (const prompt of MCP_PROMPTS) {
    server.registerPrompt(
      prompt.name,
      { description: prompt.description, argsSchema: prompt.argsSchema },
      (args) => prompt.build(args),
    )
  }
  // Replaces the SDK's own list, which is the same for every client.
  server.server.setRequestHandler(ListPromptsRequestSchema, () =>
    promptsForClient(MCP_PROMPT_LIST, server.server.getClientVersion()?.name),
  )

  return server
}
