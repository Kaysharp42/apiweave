import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_STORAGE_SETTINGS } from "@shared/constants/storageLimits";
import { StorageSettingsPanel } from "../StorageSettingsPanel";
import { apiweave, storage } from "../../../utils/apiweaveClient";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../../utils/apiweaveClient", () => ({
  apiweave: { onboarding: { clearSavedSetting: vi.fn() } },
  storage: {
    isAvailable: () => true,
    getSettings: vi.fn(),
    saveSettings: vi.fn(),
    usage: vi.fn(),
    preview: vi.fn(),
    purge: vi.fn(),
    compact: vi.fn(),
  },
}));

const NOTHING = { runs: 0, screenshots: 0, footage: 0, backups: 0, logs: 0 };
const LOWERED = { ...DEFAULT_STORAGE_SETTINGS, runsPerWorkflow: 10 };

async function chooseTenRuns(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /^Runs kept per workflow:/ }));
  await user.click(screen.getByRole("option", { name: "10 runs" }));
}

describe("StorageSettingsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(storage.getSettings).mockResolvedValue(DEFAULT_STORAGE_SETTINGS);
    vi.mocked(storage.saveSettings).mockImplementation(async (settings) => settings);
    vi.mocked(storage.usage).mockResolvedValue({
      runs: { count: 214, bytes: 2048 },
      screenshots: { count: 0, bytes: 0 },
      footage: { count: 0, bytes: 0 },
      backups: { count: 0, bytes: 0 },
      logs: { count: 0, bytes: 0 },
      freeBytes: 0,
    });
    vi.mocked(storage.preview).mockResolvedValue(NOTHING);
    vi.mocked(storage.purge).mockResolvedValue({ deleted: 214 });
  });

  it("asks before a limit that deletes, and saves only on confirm", async () => {
    vi.mocked(storage.preview).mockResolvedValue({ ...NOTHING, runs: 214, screenshots: 1020 });
    const user = userEvent.setup();
    render(<StorageSettingsPanel />);

    await chooseTenRuns(user);
    expect(
      await screen.findByText("This deletes 214 runs and 1,020 screenshots now. This can't be undone."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(storage.saveSettings).not.toHaveBeenCalled();
    expect(apiweave.onboarding.clearSavedSetting).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Runs kept per workflow: 100 runs" })).toBeInTheDocument();

    await chooseTenRuns(user);
    await user.click(await screen.findByRole("button", { name: "Save and delete" }));
    expect(storage.saveSettings).toHaveBeenCalledWith(LOWERED);
    await waitFor(() =>
      expect(apiweave.onboarding.clearSavedSetting).toHaveBeenCalledWith("storage.retention"),
    );
  });

  it("saves directly when nothing would be deleted", async () => {
    const user = userEvent.setup();
    render(<StorageSettingsPanel />);

    await chooseTenRuns(user);

    await waitFor(() => expect(storage.saveSettings).toHaveBeenCalledWith(LOWERED));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("clears a kind only after confirmation", async () => {
    const user = userEvent.setup();
    render(<StorageSettingsPanel />);

    await user.click(await screen.findByRole("button", { name: "Clear runs" }));
    expect(storage.purge).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Clear runs" }));

    expect(storage.purge).toHaveBeenCalledWith("runs");
  });
});
