// @vitest-environment jsdom
import "../../__tests__/setup";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { TruncatedText } from "./TruncatedText";

const LONG = "POST /orders → 500, expected 201 but the gateway answered with a body that was far longer than the line it sits on";

/** jsdom lays nothing out: say how wide the text is and how much room it has. */
function measure(scrollWidth: number, clientWidth: number) {
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, get: () => scrollWidth });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => clientWidth });
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollWidth");
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

describe("TruncatedText", () => {
  it("shows all of its text on hover when it is clipped", async () => {
    measure(900, 200);
    render(<TruncatedText>{LONG}</TruncatedText>);
    await userEvent.setup().hover(screen.getByText(LONG));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(LONG);
  });

  it("shows what it was given instead of its own text when clipped", async () => {
    measure(900, 200);
    render(<TruncatedText content="Fetch user (node-1)">Fetch user</TruncatedText>);
    await userEvent.setup().hover(screen.getByText("Fetch user"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Fetch user (node-1)");
  });

  it("adds no tooltip when the text fits", async () => {
    measure(100, 200);
    render(<TruncatedText>Short</TruncatedText>);
    await userEvent.setup().hover(screen.getByText("Short"));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
