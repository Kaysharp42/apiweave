import { describe, expect, it } from "vitest";
import {
  NODE_PREVIEW_CLASS,
  NODE_SELECT_CLASS,
  NODE_TEXTAREA_CLASS,
  nodeInputClass,
} from "./nodeControlClasses";

describe("nodeControlClasses", () => {
  it("keeps compact textareas vertically resizable at node width", () => {
    expect(NODE_TEXTAREA_CLASS).toContain("resize-y");
    expect(NODE_TEXTAREA_CLASS).toContain("w-full");
    expect(NODE_TEXTAREA_CLASS).toContain("text-xs");
  });

  it("keeps compact sizing on selects and inputs", () => {
    expect(NODE_SELECT_CLASS).toContain("text-xs");
    expect(nodeInputClass()).toContain("text-xs");
  });

  it("paints every control as a well, not a bordered raised box", () => {
    for (const className of [
      NODE_SELECT_CLASS,
      NODE_TEXTAREA_CLASS,
      nodeInputClass(),
      nodeInputClass({ invalid: true }),
      NODE_PREVIEW_CLASS,
    ]) {
      expect(className).toContain("bg-well");
      expect(className).toContain("shadow-inset");
      expect(className).not.toContain("border-border");
    }
  });

  it("keeps the node field radius on the node family", () => {
    expect(NODE_SELECT_CLASS).toContain("rounded-node-ctl");
    expect(nodeInputClass()).toContain("rounded-node-ctl");
  });
});
