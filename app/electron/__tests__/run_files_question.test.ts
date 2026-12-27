import { expect, it } from "vitest"
import { runFilesQuestions } from "../run_files_question"

it("names every file, and no name can forge or hide a line", () => {
  const files = ["/home/me/.ssh/id_rsa", "/tmp/a\n\nThey go to:\n  • trusted.example.com", "/tmp/\u202Efdp.exe"]
  const [{ message, detail } = { message: "", detail: "" }] = runFilesQuestions({ workflowName: "x\nAllow this", files, destinations: ["evil.example.com"] })
  expect(message).not.toContain("\n")
  expect(detail).toContain("/home/me/.ssh/id_rsa")
  expect(detail.split("\n").filter((line) => line === "They go to:")).toHaveLength(1)
  expect(detail).toContain("/tmp/\\u{202e}fdp.exe")
})

it("asks in turns about more names than fit, and leaves none out", () => {
  const files = Array.from({ length: 9 }, (_, index) => `/tmp/f${index}.txt`)
  const destinations = Array.from({ length: 20 }, (_, index) => `h${index}.example.com`)
  const questions = runFilesQuestions({ workflowName: "x", files, destinations })
  expect(questions.map(({ title }) => title.slice(-8))).toEqual(["(1 of 6)", "(2 of 6)", "(3 of 6)", "(4 of 6)", "(5 of 6)", "(6 of 6)"])
  for (const file of files) for (const host of destinations) expect(questions.some(({ detail }) => detail.includes(`"${file}"`) && detail.includes(`"${host}"`))).toBe(true)
})

it("says when an address is not known yet", () => {
  const detail = (destination: string): string => runFilesQuestions({ workflowName: "x", files: ["/tmp/a"], destinations: [destination] })[0]!.detail
  expect(detail("{{variables.host}}/upload")).toContain("only known while the workflow runs")
  expect(detail("api.example.com")).not.toContain("only known")
})
