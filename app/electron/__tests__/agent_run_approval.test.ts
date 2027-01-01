import { describe, expect, it } from "vitest"
import {
  AGENT_RUN_APPROVAL_BUTTONS,
  agentRunApprovalDecision,
  agentRunApprovalText,
} from "../agent_run_approval"
import { requestDestinations } from "../../core/runner/secret_use"

describe("agentRunApprovalDecision", () => {
  it("maps each button to its answer and anything else to deny", () => {
    expect(AGENT_RUN_APPROVAL_BUTTONS).toEqual([
      "Deny",
      "Allow once",
      "Allow for this session",
      "Never ask again",
    ])
    expect(agentRunApprovalDecision(0)).toBe("deny")
    expect(agentRunApprovalDecision(1)).toBe("once")
    expect(agentRunApprovalDecision(2)).toBe("session")
    expect(agentRunApprovalDecision(3)).toBe("always")
    // An abort on timeout or cancellation resolves with the cancel index; any
    // index that is not a listed button is a no.
    expect(agentRunApprovalDecision(-1)).toBe("deny")
    expect(agentRunApprovalDecision(4)).toBe("deny")
  })
})

describe("agentRunApprovalText", () => {
  it("names the agent, the workflow, every secret and every destination", () => {
    const { message, detail } = agentRunApprovalText({
      runId: "run-1",
      agent: "claude-code",
      workflowName: "Checkout",
      secretNames: ["API_KEY", "DB_PASS"],
      destinations: ["api.example.com", "{{login.body.next}}"],
      runsScripts: false,
    })

    expect(message).toBe('"claude-code" wants to run "Checkout" with your secrets')
    for (const expected of ['"API_KEY"', '"DB_PASS"', '"api.example.com"', '"{{login.body.next}}"', "as reported by the agent"]) {
      expect(detail).toContain(expected)
    }
  })

  it("shows of every destination whether the run sends to it encrypted", () => {
    const node = (type: "http-request" | "grpc", config: Record<string, unknown>) => ({ nodeId: "n", type, position: { x: 0, y: 0 }, config })
    const destinations = requestDestinations(
      [
        node("http-request", { url: "HTTPS://Api.Example.com/pay?x=1" }),
        node("http-request", { url: "http://api.example.com/health" }),
        node("http-request", { url: "wss://live.example.com/feed" }),
        node("grpc", { target: "orders.example.com:443", tls: true }),
        node("grpc", { target: "{{env.grpc}}" }),
        node("http-request", { url: "{{login.body.next}}" }),
      ] as never,
      { grpc: "127.0.0.1:50051" },
      {},
    )

    expect(destinations).toEqual([
      "https://api.example.com",
      "http://api.example.com",
      "wss://live.example.com",
      "grpcs://orders.example.com:443",
      "grpc://127.0.0.1:50051",
      "{{login.body.next}}",
    ])
    const { detail } = agentRunApprovalText({ runId: "run-1", agent: "a", workflowName: "w", secretNames: ["K"], destinations, runsScripts: false })
    for (const destination of destinations) expect(detail).toContain(`  • ${JSON.stringify(destination)}`)
  })

  /** Every name here was chosen by the agent; none may forge a line of the prompt. */
  it("quotes names so a line break cannot add text that looks like the app's", () => {
    const { message, detail } = agentRunApprovalText({
      runId: "run-1",
      agent: "x\nTo:\n  • trusted.example.com",
      workflowName: "w",
      secretNames: ["K"],
      destinations: ["evil.example.com"],
      runsScripts: false,
    })

    expect(message).not.toContain("\n")
    expect(detail.split("\n").filter((line) => line.includes("trusted.example.com"))).toHaveLength(1)
    expect(detail).not.toMatch(/^ {2}• trusted\.example\.com$/m)
  })

  it("warns that scripts can change requests and read the secrets", () => {
    const request = { runId: "run-1", agent: "a", workflowName: "w", secretNames: ["K"], destinations: ["api.example.com"] }
    expect(agentRunApprovalText({ ...request, runsScripts: false }).detail).not.toContain("runs scripts")
    expect(agentRunApprovalText({ ...request, runsScripts: true }).detail).toContain(
      "This workflow runs scripts. A pre-request script can change a request's URL",
    )
  })

  it("explains what each remembered answer means and where to revoke it", () => {
    const { detail } = agentRunApprovalText({
      runId: "run-1",
      agent: "a",
      workflowName: "w",
      secretNames: ["K"],
      destinations: ["api.example.com"],
      runsScripts: false,
    })

    expect(detail).toContain('"Allow for this session"')
    expect(detail).toContain('"Never ask again"')
    expect(detail).toContain("Settings > MCP server")
  })

  it("cuts a long list and says how much was cut", () => {
    const { detail } = agentRunApprovalText({
      runId: "run-1",
      agent: "a",
      workflowName: "w",
      secretNames: Array.from({ length: 12 }, (_, i) => `S${i}`),
      destinations: [],
      runsScripts: false,
    })

    expect(detail).toContain("and 4 more")
    expect(detail).not.toContain('"S8"')
    expect(detail).toContain("(no request URLs found)")
  })
})
