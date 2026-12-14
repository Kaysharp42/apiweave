import { describe, expect, it } from "vitest";
import { validateSecretFields, validateSecretName } from "../validateSecretFields";

describe("validateSecretFields", () => {
  it("reports each field on its own", () => {
    expect(validateSecretFields("API_KEY", "x", undefined, false)).toEqual({ name: null, value: null });
    expect(validateSecretFields("", "", undefined, false)).toEqual({
      name: "Secret name is required",
      value: "Secret value is required",
    });
    expect(validateSecretFields("API_KEY", "x", ["API_KEY"], false).name).toContain("already exists");
    expect(validateSecretFields("API_KEY", "x", ["API_KEY"], true).name).toBeNull();
  });
});

describe("validateSecretName", () => {
  it("accepts an identifier, trimmed", () => {
    expect(validateSecretName("API_TOKEN")).toBeNull();
    expect(validateSecretName("  _key2  ")).toBeNull();
  });

  it("requires a name", () => {
    expect(validateSecretName("")).toBe("Secret name is required");
    expect(validateSecretName("   ")).toBe("Secret name is required");
  });

  it("refuses a first character that is not a letter or underscore", () => {
    expect(validateSecretName("1KEY")).toBe(
      "Secret name must start with a letter or underscore",
    );
  });

  it("names the first character that is not allowed", () => {
    expect(validateSecretName("bad-name")).toBe(
      'Secret name cannot contain "-" — only letters, digits, and underscores are allowed',
    );
    expect(validateSecretName("with space")).toContain('cannot contain " "');
  });

  it("refuses a name the scope already holds, ignoring surrounding spaces", () => {
    expect(validateSecretName("API_KEY", ["API_KEY"])).toBe(
      'A secret named "API_KEY" already exists here',
    );
    expect(validateSecretName(" API_KEY ", ["API_KEY"])).toContain("already exists");
  });

  it("allows an existing name when the scope's names are not given", () => {
    expect(validateSecretName("API_KEY")).toBeNull();
    expect(validateSecretName("NEW_KEY", ["API_KEY"])).toBeNull();
  });

  it("checks the identifier rules before duplicates", () => {
    expect(validateSecretName("bad-name", ["bad-name"])).toContain("cannot contain");
  });
});
