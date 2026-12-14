import { describe, expect, it } from "vitest";
import {
  errorText,
  existingProjectTarget,
  importBlocked,
  importLabel,
  importedSummary,
  loadJsonFile,
  newProjectName,
} from "../postmanImport";

const jsonFile = (name: string, text: string): File => new File([text], name);

describe("errorText", () => {
  it("uses the error message, else the fallback", () => {
    expect(errorText(new Error("boom"), "fallback")).toBe("boom");
    expect(errorText(new Error(""), "fallback")).toBe("fallback");
    expect(errorText("nope", "fallback")).toBe("fallback");
  });
});

describe("loadJsonFile", () => {
  it("parses a JSON object", async () => {
    await expect(loadJsonFile(jsonFile("c.json", '{"a":1}'))).resolves.toEqual({
      name: "c.json",
      json: { a: 1 },
    });
  });

  it("explains invalid JSON", async () => {
    await expect(loadJsonFile(jsonFile("c.json", "{nope"))).rejects.toThrow(
      "c.json is not valid JSON",
    );
  });

  it.each(["[]", "3", "null"])("rejects %s as not an object", async (text) => {
    await expect(loadJsonFile(jsonFile("c.json", text))).rejects.toThrow(
      "c.json is not a JSON object",
    );
  });
});

describe("import target helpers", () => {
  it("names a new project only when creating one with a typed name", () => {
    expect(newProjectName(true, "  Shop  ")).toEqual({ projectName: "Shop" });
    expect(newProjectName(true, "   ")).toEqual({});
    expect(newProjectName(false, "Shop")).toEqual({});
  });

  it("targets an existing project only when not creating a new one", () => {
    expect(existingProjectTarget(false, "p1")).toEqual({ targetProjectId: "p1" });
    expect(existingProjectTarget(true, "p1")).toEqual({});
  });

  it("blocks importing while waiting or with no existing project chosen", () => {
    expect(importBlocked(true, true, "")).toBe(true);
    expect(importBlocked(false, true, "")).toBe(false);
    expect(importBlocked(false, false, "")).toBe(true);
    expect(importBlocked(false, false, "p1")).toBe(false);
  });

  it("labels the import button", () => {
    expect(importLabel(true, true)).toBe("Working…");
    expect(importLabel(false, true)).toBe("Import as new project");
    expect(importLabel(false, false)).toBe("Import to project");
  });

  it("summarises what was imported", () => {
    expect(importedSummary(false, 3, 0)).toBe("Created a project with 3 workflow(s).");
    expect(importedSummary(true, 2, 1)).toBe(
      "Added 2 workflow(s) to the project and its environment.",
    );
  });
});
