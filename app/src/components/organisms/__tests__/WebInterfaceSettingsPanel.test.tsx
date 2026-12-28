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
    setSignInRequired: vi.fn(),
    openInBrowser: vi.fn().mockResolvedValue(undefined),
    copySignInLink: vi.fn().mockResolvedValue(undefined),
  },
}));

const OFF = { enabled: false, signInRequired: true, url: null, previousUrl: null };
const MOVED = {
  enabled: true,
  signInRequired: true,
  url: "http://apiweave.localhost:47280",
  previousUrl: "http://apiweave.localhost",
};

describe("WebInterfaceSettingsPanel", () => {
  beforeEach(() => vi.clearAllMocks());

  it("requires confirmation before allowing access by address alone", async () => {
    vi.mocked(webInterface.getStatus).mockResolvedValue(MOVED);
    vi.mocked(webInterface.setSignInRequired).mockResolvedValue({ ...MOVED, signInRequired: false });
    const user = userEvent.setup();
    render(<WebInterfaceSettingsPanel />);
    await user.click(await screen.findByRole("switch", { name: "Require sign-in" }));
    expect(webInterface.setSignInRequired).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Allow without sign-in" }));
    expect(webInterface.setSignInRequired).toHaveBeenCalledWith(false);
    expect(await screen.findByText("Sign-in is off")).toBeInTheDocument();
    expect(screen.queryByText("Copy sign-in link")).toBeNull();
  });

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
