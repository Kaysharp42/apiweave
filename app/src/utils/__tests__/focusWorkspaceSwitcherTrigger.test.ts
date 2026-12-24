import { afterEach, describe, expect, it } from "vitest";
import {
  workspaceSwitcherAnchor,
  workspaceSwitcherTrigger,
} from "../focusWorkspaceSwitcherTrigger";

describe("the workspace switcher's button", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("is still found for placing the menu while a dialog makes the app inert", () => {
    // A collapsed sidebar: its body is inert and the rail's button is on screen.
    document.body.innerHTML = `
      <div id="app">
        <button id="rail" data-workspace-switcher></button>
        <div inert><button id="sidebar" data-workspace-switcher></button></div>
      </div>`;
    expect(workspaceSwitcherTrigger()?.id).toBe("rail");

    document.getElementById("app")!.setAttribute("inert", "");

    expect(workspaceSwitcherAnchor()?.id).toBe("rail");
    expect(workspaceSwitcherTrigger()).toBeNull();
  });
});
