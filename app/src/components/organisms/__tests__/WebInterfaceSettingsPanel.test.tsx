import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WebInterfaceSettingsPanel } from "../WebInterfaceSettingsPanel";
import { webInterface } from "../../../utils/apiweaveClient";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("../../../utils/apiweaveClient", () => ({
  webInterface: {
    isAvailable: () => true,
    getStatus: vi.fn(),
    setEnabled: vi.fn(),
    openInBrowser: vi.fn().mockResolvedValue(undefined),
    copySignInLink: vi.fn().mockResolvedValue(undefined),
  },
}));

const OFF = { enabled: false, url: null, previousUrl: null };
const MOVED = {
  enabled: true,
  url: "http://apiweave.localhost:47280",
  previousUrl: "http://apiweave.localhost",
};

describe("WebInterfaceSettingsPanel", () => {
  beforeEach(() => vi.clearAllMocks());

  it("offers a one-time sign-in link separately from the address and default browser", async () => {
    vi.mocked(webInterface.getStatus).mockResolvedValue(MOVED);
    const user = userEvent.setup();
    render(<WebInterfaceSettingsPanel />);

    await user.click(await screen.findByRole("button", { name: "Copy sign-in link" }));
    expect(webInterface.copySignInLink).toHaveBeenCalledOnce();
    expect(webInterface.openInBrowser).not.toHaveBeenCalled();
  });

  it("shows the address once turned on, says when it moved, and opens it", async () => {
    vi.mocked(webInterface.getStatus).mockResolvedValue(OFF);
    vi.mocked(webInterface.setEnabled).mockResolvedValue(MOVED);
    const user = userEvent.setup();
    render(<WebInterfaceSettingsPanel />);

    const toggle = await screen.findByRole("switch", { name: "Enable the web interface" });
    await vi.waitFor(() => expect(toggle).toBeEnabled());
    expect(screen.queryByRole("button", { name: "Open in browser" })).toBeNull();
    await user.click(toggle);

    expect(await screen.findByText(MOVED.url)).toBeInTheDocument();
    expect(screen.getByText("The address changed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open in browser" }));
    expect(webInterface.openInBrowser).toHaveBeenCalledOnce();
  });
});
