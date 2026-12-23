// The workflows that must fail, one per way a run can falsely pass.
// To add a case, add one `bad(name, steps, because)` line to MUST_FAIL: the last
// step is the one that must fail, and `because` must match its failure message.
// A page or endpoint it needs goes in check-cli-server.mjs.
export const TOKEN = "check-token-4821"
export const PASSWORD = "check-pass-4821"

const label = (value) => ({ kind: "label", value })
const css = (value) => ({ kind: "css", value })
const browser = (name, config) => ({ type: "browser", label: name, config: { timeoutMs: 1_000, ...config } })
const open = { type: "browser", label: "Open the form", config: { action: "navigate", url: "{{env.BASE_URL}}/form" } }
const get = (name, pathname, config = {}) => ({ type: "http-request", label: name, config: { method: "GET", url: `{{env.BASE_URL}}${pathname}`, ...config } })
const check = (name, rule) => ({ type: "assertion", label: name, config: { assertions: [rule] } })
/** The last step is the one that must fail. */
const bad = (name, steps, because, more = {}) => ({ name, steps, fails: steps.at(-1).label, because, ...more })

export const MUST_FAIL = [
  bad("a date the field cannot hold", [open, browser("Fill the date", { action: "fill", locator: label("When"), value: "31/12/2026" })], /cannot hold this value/),
  bad("a number the slider cannot hold", [open, browser("Fill the slider", { action: "fill", locator: label("Amount"), value: "150" })], /cannot hold this value/),
  bad("an option that does not exist", [open, browser("Pick a size", { action: "select", locator: label("Size"), values: ["Huge"] })], /^Browser step: select on /),
  bad("a missing element", [open, browser("Click nothing", { action: "click", locator: css("#nowhere") })], /was not found/),
  bad("an ambiguous element", [open, browser("Click Save", { action: "click", locator: { kind: "role", role: "button", name: "Save" } })], /matches 2 elements/),
  bad("a hidden element expected visible", [open, browser("See it", { action: "expect-visible", locator: css("#hidden") })], /was not visible/),
  bad("a visible element expected hidden", [open, browser("Do not see it", { action: "expect-visible", locator: css("#shown"), visible: false })], /was not hidden/),
  bad("the wrong text", [open, browser("Read the heading", { action: "expect-text", locator: { kind: "role", role: "heading" }, text: "Invoice" })], /did not contain/),
  bad("the wrong field value", [open, browser("Read the name", { action: "expect-value", locator: label("Name"), value: "Ada" })], /did not equal/),
  bad("the wrong page address", [open, browser("Check the address", { action: "expect-url", url: "/submitted" })], /page URL did not contain/),
  bad("a page that cannot be reached", [browser("Open nothing", { action: "navigate", url: "{{env.CLOSED_URL}}" })], /could not be loaded/),
  bad("a 404", [get("Get a missing item", "/api/missing")], /Status 404/),
  bad("a 500", [get("Get a broken item", "/api/500")], /Status 500/),
  bad("a 200 where a 404 is expected", [get("Expect no item", "/api/item", { expectedStatus: 404 })], /Status 200, expected 404/),
  bad("a request that times out", [get("Get a slow item", "/api/slow", { timeout: 1 })], /timed out after 1s/),
  bad("a wrong value", [get("Get the item", "/api/item"), check("Name is Gadget", { source: "prev", path: "response.body.name", operator: "equals", expectedValue: "Gadget" })], /1 of 1 assertion rules failed/),
  bad("a field that is not there", [get("Get the item", "/api/item"), check("Price exists", { source: "prev", path: "response.body.price", operator: "exists" })], /1 of 1 assertion rules failed/),
  bad("a missing value set to fail the step", [get("Get the item", "/api/item", { extractors: { token: "response.body.access_token" }, extractorMiss: "fail" })], /Extractor found no value: token/),
  bad("a script that throws", [get("Throw", "/api/item", { scripts: { postResponse: "throw new Error('boom')" } })], /boom/),
  bad("a script check that fails", [get("Test", "/api/item", { scripts: { postResponse: "aw.test('id is 8', () => { aw.expect(aw.response.json().id).toBe(8) })" } })], /id is 8/),
  bad("a secret that is not set", [get("Send it", "/api/echo", { headers: [{ key: "X-Check", value: "{{secrets.NOT_SET}}" }] })], /NOT_SET/, { code: 2 }),
]
