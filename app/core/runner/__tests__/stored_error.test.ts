import { describe, expect, it } from "vitest"
import { resolveWorkflowBrowser } from "@shared/browser/resolve_workflow_browser"
import type { FailureKind } from "@shared/types/FailureKind"
import { navigationFailure, timeoutReason } from "../browser/step"
import { errorKind, safeErrorClass } from "../stored_error"

describe("safeErrorClass and errorKind", () => {
  it("keep the runner's own diagnoses, reduce everything else to a class, and name the kind of each", () => {
    const cases: readonly (readonly [string, string, FailureKind])[] = [
      ["Condition not met after 3 attempts", "Condition not met after 3 attempts", "check"],
      ["Failed after 2 attempts: connect ECONNREFUSED s3cr3t", "Failed after 2 attempts: Node execution failed", "other"],
      ["Failed after 2 attempts: HTTP 503", "Failed after 2 attempts: HTTP 503", "status"],
      ["HTTP 404", "HTTP 404", "status"],
      ["HTTP 404 s3cr3t", "Node execution failed", "other"],
      ["Network error: api.example.com ECONNREFUSED (ECONNREFUSED)", "Network error: api.example.com ECONNREFUSED (ECONNREFUSED)", "no_answer"],
      ["Refused redirect from HTTPS to HTTP: http://x?token=s3cr3t", "Refused redirect from HTTPS to HTTP", "other"],
      ["Called workflow not found", "Called workflow not found", "could_not_start"],
      ["Called workflow 'Log in' not found", "Called workflow 'Log in' not found", "could_not_start"],
      ["Called workflow wf_1 not found", "Node execution failed", "other"],
      ["Call workflow node has no target workflow configured", "Call workflow node has no target workflow configured", "could_not_start"],
      ["Call workflow recursion depth exceeded", "Call workflow recursion depth exceeded", "could_not_start"],
      ["Sub-workflow Login failed at \"Fill password\": Status 404 (+1 more)", "Sub-workflow Login failed at \"Fill password\": Status 404 (+1 more)", "called_workflow"],
      ["Sub-workflow Login failed at \"Check\": 2 assertions failed", "Sub-workflow Login failed at \"Check\": 2 assertions failed", "called_workflow"],
      ["Sub-workflow Login failed at \"Open\": Not a requestable http(s) URL: ftp://s3cr3t", "Sub-workflow Login failed at \"Open\": Request configuration invalid", "called_workflow"],
      ["Sub-workflow Login failed at \"Open\": Error: Bearer s3cr3t (+2 more)", "Sub-workflow Login failed at \"Open\": Node execution failed (+2 more)", "called_workflow"],
      // A step name holding the separator moves text into the classed cause, never out of it.
      ["Sub-workflow Login failed at \"a\": b\": Bearer s3cr3t", "Sub-workflow Login failed at \"a\": Node execution failed", "called_workflow"],
      ["Sub-workflow Login failed at \"Pay\": Sub-workflow Card failed at \"Fill\": Bearer s3cr3t", "Sub-workflow Login failed at \"Pay\": Sub-workflow Card failed at \"Fill\": Node execution failed", "called_workflow"],
      ["Sub-workflow Login failed: socket hang up s3cr3t failed", "Sub-workflow Login failed: Node execution failed", "called_workflow"],
      ["Sub-workflow Login failed", "Sub-workflow Login failed", "called_workflow"],
      ["Sub-workflow Login failed in iteration 2", "Sub-workflow Login failed in iteration 2", "called_workflow"],
      ["Sub-workflow Login: 3 of 5 iteration(s) failed", "Sub-workflow Login: 3 of 5 iteration(s) failed", "called_workflow"],
      ["Sub-workflow: a prefix only the executor writes, failed", "Node execution failed", "other"],
      ["OAuth 2.0 token request failed: 401 timeout", "OAuth 2.0 token request failed: 401 timeout", "other"],
      ["AWS Signature V4 needs a region", "AWS Signature V4 needs a region", "other"],
      ["Digest auth challenge missing", "Digest auth challenge missing", "other"],
      ["JWT signing failed", "JWT signing failed", "other"],
      ["JWTx timeout", "Request timed out", "timeout"],
      ["Pre-request script failed: s3cr3t", "Pre-request script failed: s3cr3t", "script"],
      ["Post-response script: 2 tests failed", "Post-response script: 2 tests failed", "script"],
      ["Pre-request scripting cancelled", "Cancelled", "other"],
      ["Error: Not rerun: {{prev.token}} in node http_1", "Not rerun: {{prev.token}} in node http_1", "could_not_start"],
      ["Not rerun: {{prev.token}}", "Not rerun: {{prev.token}}", "could_not_start"],
      ["Response does not match the schema for status 2XX", "Response does not match the schema for status 2XX", "check"],
      ["Response does not match the schema for status 200", "Response does not match the schema for status 200", "check"],
      ["Response does not match the schema for status default", "Response does not match the schema for status default", "check"],
      ["Response does not match the schema for status 600", "Node execution failed", "other"],
      ["Redirect loop at https://x?k=s3cr3t", "Redirect not followed", "other"],
      ["redirect cancelled", "Redirect not followed", "other"],
      ["Request cancelled by user", "Cancelled", "other"],
      ["Request timed out after 2.5s", "Request timed out after 2.5s", "timeout"],
      ["Request timed out after 2.5s at s3cr3t", "Request timed out", "timeout"],
      ["socket timeout", "Request timed out", "timeout"],
      ["The operation was aborted", "Request timed out", "timeout"],
      ["URL is required", "Request configuration invalid", "could_not_start"],
      ["Failed to build request: s3cr3t", "Request configuration invalid", "could_not_start"],
      ["s3cr3t is not a requestable URL", "Request configuration invalid", "could_not_start"],
      ["Error: Bearer s3cr3t", "Node execution failed", "other"],
      ["Extractor found no value: token (response.body.timeout) (+2 more)", "Extractor found no value: token (response.body.timeout) (+2 more)", "check"],
      ["Condition not met after 3 attempts: HTTP 503", "Condition not met after 3 attempts: HTTP 503", "status"],
      ["Network error: connecting to a.example timed out (UND_ERR_CONNECT_TIMEOUT)", "Network error: connecting to a.example timed out (UND_ERR_CONNECT_TIMEOUT)", "timeout"],
      ["Post-response script: 1 of 2 tests failed", "Post-response script: 1 of 2 tests failed", "check"],
      ["Digest auth: secret API_PASSWORD is not set", "Digest auth: secret API_PASSWORD is not set", "could_not_start"],
      ["AWS Signature V4: no secret access key secret is set on the node", "AWS Signature V4: no secret access key secret is set on the node", "could_not_start"],
    ]
    for (const [input, stored, kind] of cases) {
      expect(safeErrorClass(input), input).toBe(stored)
      expect(errorKind(input), input).toBe(kind)
      expect(errorKind(stored), `stored: ${stored}`).toBe(kind)
    }
  })

  it("name the kind of a browser step's failure", () => {
    const timedOut = (log: string): string => `click on role=button "Pay" timed out after 10s: ${timeoutReason(log)}`
    const notLoaded = (message: string, name = "Error"): string =>
      `the page could not be loaded: ${navigationFailure(Object.assign(new Error(message), { name }), 30_000)}`
    const settings = (browser: { locale: string }): string => {
      const resolution = resolveWorkflowBrowser({ name: "Checkout", browser }, [])
      return resolution.kind === "refused" ? resolution.message : ""
    }
    const cases: readonly (readonly [string, FailureKind])[] = [
      [timedOut("waiting for getByRole('button')"), "element_not_found"],
      ...["element is inert", "intercepts pointer events", "element is not visible", "element is not enabled", "element is not editable", "outside of the viewport", "element is not stable", "anything else"]
        .map((log) => [timedOut(log), "element_not_ready"] as const),
      ["text \"Total\" was not visible within 2s", "check"],
      ["role=heading was not found within 2s", "check"],
      ["the text of role=heading did not equal the expected text within 2.5s", "check"],
      ["the page URL did not contain the expected URL within 2s", "check"],
      [notLoaded("page.goto: net::ERR_CONNECTION_REFUSED at http://a.example/"), "page"],
      [notLoaded("page.goto: net::ERR_CONNECTION_TIMED_OUT at http://a.example/"), "timeout"],
      [notLoaded("page.goto: NS_ERROR_NET_TIMEOUT"), "timeout"],
      [notLoaded("page.goto: Timeout 30000ms exceeded.", "TimeoutError"), "timeout"],
      ["the proxy could not be reached. Check Settings → Network, or --proxy.", "page"],
      ["{{env.BASE_URL}} is not set", "could_not_start"],
      ["a placeholder could not be resolved", "could_not_start"],
      ["no supported browser was found on this machine. Install Google Chrome or Microsoft Edge.", "could_not_start"],
      ["Playwright Firefox was not found on this machine. Install it.", "could_not_start"],
      ["Google Chrome could not be started: spawn EACCES", "could_not_start"],
      ["needs review: upload the invoice (upload); repair or delete it", "could_not_start"],
      [settings({ locale: "not a language" }), "could_not_start"],
      ["the page crashed", "other"],
      ["the browser was closed", "other"],
    ]
    for (const [message, kind] of cases) {
      const error = `Browser step: ${message}`
      expect(safeErrorClass(error)).toBe(error)
      expect(errorKind(error), error).toBe(kind)
    }
  })
})
