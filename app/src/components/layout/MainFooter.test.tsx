import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MainFooter } from "./MainFooter";
import useAboutStore from "../../stores/AboutStore";

beforeEach(() => {
  useAboutStore.setState({ isOpen: false });
});

describe("MainFooter", () => {
  it("keeps the version and opens About from it", async () => {
    const user = userEvent.setup();
    render(<MainFooter />);

    expect(screen.getByText(/^v\d/)).toBeInTheDocument();
    // The project's GitHub link moved into About.
    expect(
      screen.queryByRole("link", { name: "View on GitHub" }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /^v\d.*, About APIWeave$/ }),
    );

    expect(useAboutStore.getState().isOpen).toBe(true);
  });

  it("no longer repeats the run status the floating bar owns", () => {
    render(<MainFooter />);

    expect(screen.queryByText("Running…")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Last run/)).not.toBeInTheDocument();
  });
});
