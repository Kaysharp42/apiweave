import { describe, expect, it } from "vitest"
import type { RunInputsRefusal } from "@shared/types/RunInputsRefusal"
import { RUN_INPUTS_NOTICE_COOLDOWN_MS, RunInputsNoticeThrottle } from "../run_inputs_notice"

function refusal(kind: "workflow" | "project", name: string, workflowId: string, workspaceId = "ws-1"): RunInputsRefusal {
  return {
    target: { kind, name },
    checks: [
      {
        workspaceId,
        workflowId,
        workflowName: name,
        environment: null,
        missing: [{ kind: "env", name: "BASE_URL", reason: "unset", storedIn: null, usedBy: [] }],
      },
    ],
  }
}

function throttle() {
  let now = 1_000_000
  const notice = new RunInputsNoticeThrottle(RUN_INPUTS_NOTICE_COOLDOWN_MS, () => now)
  return { notice, advance: (ms: number) => (now += ms) }
}

describe("RunInputsNoticeThrottle", () => {
  it("shows a workflow's first refusal, then stays quiet for it until the cooldown has passed", () => {
    const { notice, advance } = throttle()
    const login = refusal("workflow", "Login", "wf-1")

    expect(notice.admit(login)).toBe(true)
    advance(1_000)
    expect(notice.admit(login)).toBe(false)
    advance(RUN_INPUTS_NOTICE_COOLDOWN_MS - 1_001)
    expect(notice.admit(login)).toBe(false)
    advance(1)
    expect(notice.admit(login)).toBe(true)
  })

  it("counts the cooldown from when it was shown, so a loop re-raises once per cooldown, not never", () => {
    const { notice, advance } = throttle()
    const login = refusal("workflow", "Login", "wf-1")
    const shown: boolean[] = []

    // An agent retrying every 5 seconds for a minute and a bit.
    for (let attempt = 0; attempt < 14; attempt += 1) {
      shown.push(notice.admit(login))
      advance(5_000)
    }

    expect(shown.filter(Boolean)).toHaveLength(3)
  })

  it("keeps each workflow and project on its own cooldown", () => {
    const { notice } = throttle()

    expect(notice.admit(refusal("workflow", "Login", "wf-1"))).toBe(true)
    expect(notice.admit(refusal("workflow", "Checkout", "wf-2"))).toBe(true)
    expect(notice.admit(refusal("workflow", "Login", "wf-1", "ws-2"))).toBe(true)
    expect(notice.admit(refusal("project", "Smoke", "wf-1"))).toBe(true)
    expect(notice.admit(refusal("project", "Smoke", "wf-2"))).toBe(false)
    expect(notice.admit(refusal("workflow", "Login renamed", "wf-1"))).toBe(false)
  })
})
