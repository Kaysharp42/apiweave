import { expect, it } from "vitest"
import { runFilesText } from "../run_files_question"

it("names every file, and no name can forge or hide a line", () => {
  const files = ["/home/me/.ssh/id_rsa", "/tmp/a\n\nIts requests go to:\n  • trusted.example.com", "/tmp/\u202Efdp.exe"]
  const { message, detail } = runFilesText({ workflowName: "x\nAllow this", files, destinations: ["evil.example.com"] })
  expect(message).not.toContain("\n")
  expect(detail).toContain("/home/me/.ssh/id_rsa")
  expect(detail.split("\n").filter((line) => line === "Its requests go to:")).toHaveLength(1)
  expect(detail).toContain("/tmp/\\u{202e}fdp.exe")
})
