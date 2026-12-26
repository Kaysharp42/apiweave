import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ResponseInspector } from "./ResponseInspector";

const request = {
  method: "POST",
  url: "https://api.test/items",
  headers: { Authorization: "<SECRET>", "content-type": "application/json" },
  body: '{"name":"widget"}',
  bodySizeBytes: 17,
};

describe("ResponseInspector sent request", () => {
  test("opens on it when there was no answer, and copies the masked text", async () => {
    const user = userEvent.setup();
    render(
      <ResponseInspector
        response={{ status: 0, headers: {}, body: null, responseTime: 0 }}
        request={request}
      />,
    );

    expect(screen.getByText("Request headers (2)")).toBeInTheDocument();
    expect(screen.getByText('{"name":"widget"}')).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Copy request headers" }),
    );
    expect(await navigator.clipboard.readText()).toBe(
      "Authorization: <SECRET>\ncontent-type: application/json",
    );
  });

  test("is a tab beside the response, absent for a run that did not record it", async () => {
    const user = userEvent.setup();
    const response = { status: 200, headers: {}, body: { ok: true }, responseTime: 1 };
    const { unmount } = render(
      <ResponseInspector response={response} request={request} />,
    );
    expect(screen.queryByText("Request headers (2)")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Request" }));
    expect(screen.getByText("Request headers (2)")).toBeInTheDocument();
    unmount();

    render(<ResponseInspector response={response} />);
    expect(screen.getByRole("tab", { name: "Timing" })).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "Request" }),
    ).not.toBeInTheDocument();
  });
});
