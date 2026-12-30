import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ErrorBoundary } from "./ErrorBoundary";
import { confirmCloseAll } from "../../stores/PendingEditsStore";
import { connectionGivenUp } from "../../utils/webConnection";

vi.mock("../../stores/PendingEditsStore", () => ({
  confirmCloseAll: vi.fn(),
}));
vi.mock("../../utils/webConnection", { spy: true });

function Boom(): never {
  throw new Error("inspector exploded");
}

/** What Chromium says when `React.lazy` cannot fetch a part. */
function NotLoaded(): never {
  throw new Error("Failed to fetch dynamically imported module: http://localhost/Page.js");
}

describe("ErrorBoundary", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;
  beforeAll(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterAll(() => consoleError.mockRestore());

  it("renders the recovery UI instead of blanking, and logs the error", () => {
    render(
      <ErrorBoundary name="app">
        <Boom />
      </ErrorBoundary>,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Something went wrong");
    expect(alert).toHaveTextContent("inspector exploded");
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("[ErrorBoundary] app failed to render: inspector exploded"),
      expect.anything(),
      expect.anything(),
    );
  });

  it("offers Reload, and no Try again, for a part that could not be loaded", () => {
    render(
      <ErrorBoundary name="page">
        <NotLoaded />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("button", { name: "Reload" })).toHaveClass("bg-(--aw-primary)");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("keeps Try again for such a part while Reload is not offered, and it brings Reload", async () => {
    vi.mocked(connectionGivenUp).mockReturnValue(true);
    render(
      <ErrorBoundary name="page">
        <NotLoaded />
      </ErrorBoundary>,
    );
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();

    // Connected again.
    vi.mocked(connectionGivenUp).mockReturnValue(false);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  describe("Reload", () => {
    const reload = vi.fn();
    const original = window.location;
    beforeAll(() => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { ...original, reload },
      });
    });
    afterAll(() => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: original,
      });
    });
    beforeEach(() => reload.mockClear());

    async function clickReload(): Promise<void> {
      render(
        <ErrorBoundary name="page">
          <Boom />
        </ErrorBoundary>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    }

    it("reloads once unsaved work is settled", async () => {
      vi.mocked(confirmCloseAll).mockResolvedValue(true);
      await clickReload();
      expect(confirmCloseAll).toHaveBeenCalled();
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    });

    it("stays put when the unsaved-changes prompt is cancelled", async () => {
      vi.mocked(confirmCloseAll).mockResolvedValue(false);
      await clickReload();
      expect(confirmCloseAll).toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });
  });

  it("copies the error details", async () => {
    const user = userEvent.setup();
    render(
      <ErrorBoundary name="app">
        <Boom />
      </ErrorBoundary>,
    );
    await user.click(screen.getByRole("button", { name: "Copy error details" }));
    expect(await navigator.clipboard.readText()).toContain("inspector exploded");
  });
});
