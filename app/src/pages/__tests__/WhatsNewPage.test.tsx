import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import useOnboardingStore from "../../stores/OnboardingStore";
import { WhatsNewPage } from "../WhatsNewPage";

vi.mock("../../../../CHANGELOG.md?raw", () => ({
  default: `## [1.7.0] — 2027-01-10

### Security

- **Change the proxy password.** It could reach a website.

### Added

- **Storage settings.** Choose what is kept.

## [1.6.2] — 2026-12-22

### Security

- **Check CI logs.** A long secret could be printed.
`,
}));

function upgradedFrom161(state: { focusId: string } | null = null) {
  const setSaved = (savedSettings: readonly string[]) =>
    useOnboardingStore.setState((state) => ({
      onboarding: { ...state.onboarding!, savedSettings },
    }));
  useOnboardingStore.setState({
    onboarding: {
      setupPending: false,
      release: { from: "1.6.1", to: "1.7.0", noticeVisible: true },
      savedSettings: [],
    },
    dismissReleaseNotice: vi.fn(() => Promise.resolve()),
    saveSettingForLater: async (id) => setSaved([id]),
    clearSavedSetting: async () => setSaved([]),
  });
  return render(
    <MemoryRouter initialEntries={[{ pathname: "/", state }]}>
      <WhatsNewPage />
    </MemoryRouter>,
  );
}

describe("WhatsNewPage", () => {
  it("discloses every security notice and saves a setting for later, with undo", async () => {
    upgradedFrom161();
    const user = userEvent.setup();
    expect(
      useOnboardingStore.getState().dismissReleaseNotice,
    ).toHaveBeenCalled();
    expect(screen.queryByText("Check CI logs.")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Read all 2 notices" }),
    );
    expect(screen.getByText("Change the proxy password.")).toBeInTheDocument();
    expect(screen.getByText("Check CI logs.")).toBeInTheDocument();
    // Two releases have notices, so each group is named.
    expect(screen.getByRole("heading", { name: "1.6.2" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.getByText("Saved for later")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Storage added to Saved for later. 1 saved.",
    );
    expect(screen.getByRole("button", { name: "Undo" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.queryByText("Saved for later")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Later" })).toHaveFocus();
  });

  it("opens collapsed, and restores what was open on the way back from a setting", async () => {
    const row = () =>
      screen.getByRole("button", { name: "Added, 1 change, version 1.7.0" });
    const first = upgradedFrom161();
    await userEvent.click(row());
    first.unmount();

    const back = upgradedFrom161({ focusId: "configure-storage.retention" });
    expect(row()).toHaveAttribute("aria-expanded", "true");
    back.unmount();

    upgradedFrom161();
    expect(row()).toHaveAttribute("aria-expanded", "false");
  });
});
