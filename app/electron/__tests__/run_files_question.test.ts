import { expect, it } from "vitest"
import { runFilesQuestions } from "../run_files_question"

it("names every file, and no name can forge or hide a line", () => {
  const files = ["/home/me/.ssh/id_rsa", "/tmp/a\n\nThey go to these hosts:\n  • trusted.example.com", "/tmp/\u202Efdp.exe"]
  const [{ message, detail } = { message: "", detail: "" }] = runFilesQuestions({ workflowName: "x\nAllow this", files, destinations: ["evil.example.com"] })
  expect(message).not.toContain("\n")
  expect(detail).toContain("/home/me/.ssh/id_rsa")
  expect(detail.split("\n").filter((line) => line === "They go to these hosts:")).toHaveLength(1)
  expect(detail).toContain("/tmp/\\u{202e}fdp.exe")
  expect(detail.split("\n").filter((line) => line === "Allow this")).toHaveLength(0)
})

it("asks in turns about more names than fit, and leaves none out", () => {
  const files = Array.from({ length: 9 }, (_, index) => `/tmp/f${index}.txt`)
  const destinations = Array.from({ length: 20 }, (_, index) => `h${index}.example.com`)
  const questions = runFilesQuestions({ workflowName: "x", files, destinations })
  expect(questions.map(({ title }) => title.slice(-8))).toEqual(["(1 of 8)", "(2 of 8)", "(3 of 8)", "(4 of 8)", "(5 of 8)", "(6 of 8)", "(7 of 8)", "(8 of 8)"])
  for (const file of files) for (const host of destinations) expect(questions.some(({ detail }) => unwrapped(detail).includes(`"${file}"`) && unwrapped(detail).includes(`"${host}"`))).toBe(true)
})

it("says when an address is not known yet", () => {
  const detail = (destination: string): string => runFilesQuestions({ workflowName: "x", files: ["/tmp/a"], destinations: [destination] })[0]!.detail
  expect(detail("{{variables.host}}/upload")).toContain("only known while the workflow runs")
  expect(detail("api.example.com")).not.toContain("only known")
})

const shownName = (name: string): string => JSON.stringify(name)
/** A long name stands on several lines, the later ones indented further. */
const unwrapped = (detail: string): string => detail.replaceAll(/\n\s{4}/g, "")

it("cuts a long name of the workflow, the agent or an unfinished address, and says so", () => {
  const long = "x".repeat(6000)
  const [question] = runFilesQuestions({ agent: long, workflowName: long, files: ["/tmp/a"], destinations: [`http://{{prev.host}}${long}`] })
  const text = `${question!.message}\n${question!.detail}`
  expect(unwrapped(text).length).toBeLessThan(1200)
  expect(text.split("…").length).toBeGreaterThan(3)
})

it("never cuts a file or a host, and takes turns so that the buttons stay on the screen", () => {
  const files = Array.from({ length: 4 }, (_, index) => `/tmp/${"f".repeat(300)}${index}`)
  const destinations = [`https://${"h".repeat(240)}.test`, "http://plain.test"]
  const questions = runFilesQuestions({ workflowName: "x", files, destinations })
  for (const file of files) for (const host of destinations) expect(questions.some(({ detail }) => unwrapped(detail).includes(shownName(file)) && unwrapped(detail).includes(shownName(host)))).toBe(true)
  for (const { detail } of questions) expect(files.filter((file) => unwrapped(detail).includes(file))).toHaveLength(1)
})

it("does not ask about a name too long to show: the only answer is no", () => {
  const long = `/tmp/${"f".repeat(600)}`
  const questions = runFilesQuestions({ workflowName: "x", files: ["/tmp/a", long], destinations: ["http://plain.test"] })
  expect(questions).toHaveLength(1)
  expect(questions[0]!.buttons).toEqual(["Don't run"])
  expect(questions[0]!.detail).not.toContain("fff")
})

it("spells out every control character", () => {
  const detail = runFilesQuestions({ workflowName: "x", files: ["/tmp/a\u007f\u0085\u009b"], destinations: ["http://plain.test"] })[0]!.detail
  expect(detail).toContain("/tmp/a\\u{7f}\\u{85}\\u{9b}")
})

// The native box widens for a name without a space and grows with every line: either puts the buttons off the screen.
it.each(["q", "W", "漢"])("breaks every name into short lines and takes few per question, also for %s", (character) => {
  const long = (length: number): string => character.repeat(length)
  const questions = runFilesQuestions({
    agent: long(6000),
    workflowName: long(6000),
    files: Array.from({ length: 8 }, (_, index) => `/${index}${long(index === 0 ? 240 : 40)}`),
    destinations: [`http://{{prev.host}}${long(6000)}`, `https://${long(200)}`, "https://plain.test"],
  })
  const columns = (line: string): number => Array.from(line).reduce((sum, each) => sum + (each.codePointAt(0)! < 0x1100 ? 1 : 2), 0)
  for (const { message, detail } of questions) {
    expect(columns(message)).toBeLessThanOrEqual(60)
    const names = detail.split("\n").filter((line) => line.includes(character))
    for (const line of names) expect(columns(line)).toBeLessThanOrEqual(62)
    expect(names.length).toBeLessThanOrEqual(22)
  }
})
