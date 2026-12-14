import { describe, expect, test } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SentCookie } from "@shared/types/SentCookie";
import { ResponseInspector } from "./ResponseInspector";
import type { ApiResponse } from "../../types";

const response: ApiResponse = {
  status: 200,
  headers: { "content-type": "application/json" },
  body: { ok: true },
  responseTime: 12,
  cookies: [{ name: "issued", value: "received-value-1", attributes: {} }],
};

async function openCookies(sentCookies?: readonly SentCookie[]) {
  const user = userEvent.setup();
  render(
    <ResponseInspector
      response={response}
      {...(sentCookies ? { sentCookies } : {})}
    />,
  );
  await user.click(screen.getByRole("tab", { name: "Cookies" }));
}

describe("ResponseInspector sent cookies", () => {
  test("lists each cookie sent with a badge for where it came from", async () => {
    await openCookies([
      { name: "sid", source: "jar" },
      { name: "lang", source: "node" },
    ]);

    expect(
      screen.getByRole("heading", { name: "Sent cookies (2)" }),
    ).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "sidJar",
      "langNode",
    ]);
    expect(within(items[0]!).getByText("Jar")).toHaveAttribute(
      "title",
      "Sent from this run's cookie jar",
    );
    expect(within(items[1]!).getByText("Node")).toHaveAttribute(
      "title",
      "Set on this request, so it replaced any jar cookie of the same name",
    );
  });

  test("shows names only: the received cookies' values stay in their own table", async () => {
    await openCookies([{ name: "sid", source: "jar" }]);

    expect(screen.getByRole("list").textContent).toBe("sidJar");
    expect(screen.getByText("received-value-1")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Received cookies (1)" }),
    ).toBeInTheDocument();
  });

  test("says so when none were sent", async () => {
    await openCookies([]);

    expect(
      screen.getByRole("heading", { name: "Sent cookies (0)" }),
    ).toBeInTheDocument();
    expect(screen.getByText("No cookies were sent")).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  test("shows no sent-cookies card for a run that did not record them", async () => {
    await openCookies();

    expect(screen.queryByText(/Sent cookies/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Received cookies (1)" }),
    ).toBeInTheDocument();
  });
});
