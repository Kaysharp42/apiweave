import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({ workspaceId: "ws-1" }),
}));
vi.mock("../../contexts/PaletteContext", () => ({
  usePalette: () => ({ addImportedGroup: vi.fn() }),
}));

const { OpenAPIImport } = await import("../OpenAPIImport");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the OpenAPI preview", () => {
  it("lists a short file's endpoints from the first one", async () => {
    const nodes = ["List pets", "Add a pet"].map((label) => ({
      type: "http-request",
      label,
      config: { method: "GET" },
    }));
    vi.stubGlobal("__APIWEAVE_IPC__", {
      invoke: async () => ({ ok: true, data: { nodes } }),
      onRunProgress: () => () => undefined,
    });
    const user = userEvent.setup();
    render(<OpenAPIImport onClose={() => {}} />);
    await user.upload(
      screen.getByLabelText("OpenAPI file upload"),
      new File(["{}"], "pets.json"),
    );

    await user.click(screen.getByRole("button", { name: "Preview" }));

    expect(await screen.findByText("List pets")).toBeInTheDocument();
    expect(screen.getByText("Add a pet")).toBeInTheDocument();
  });
});
