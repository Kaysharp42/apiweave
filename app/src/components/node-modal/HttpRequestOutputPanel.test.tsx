import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HttpRequestOutputPanel } from "./HttpRequestOutputPanel";

const output = {
  statusCode: 200,
  extractorOutcomes: [
    { producerNodeId: "http-1", variableName: "token", path: "response.body.t", matched: false, observedType: null, keptEarlierValue: false },
  ],
};

describe("HttpRequestOutputPanel extractor warning", () => {
  it("lists each miss above a passed step's response only", () => {
    const panel = (executionStatus: "success" | "error") => (
      <HttpRequestOutputPanel
        node={{ id: "http-1", type: "http-request", position: { x: 0, y: 0 }, data: { label: "Get", config: {}, executionStatus } }}
        initialConfig={{}}
        output={output}
      />
    );
    const view = render(panel("success"));
    expect(screen.getByText("No value for token at response.body.t. It had no earlier value.")).toBeInTheDocument();
    view.rerender(panel("error"));
    expect(screen.queryByText(/No value for token/)).toBeNull();
  });
});

describe("HttpRequestOutputPanel sent request", () => {
  it("shows what a request that got no answer had sent", () => {
    render(
      <HttpRequestOutputPanel
        node={{ id: "http-1", type: "http-request", position: { x: 0, y: 0 }, data: { label: "Get", config: {} } }}
        initialConfig={{}}
        output={{ error: "Network error: connection refused", request: { method: "GET", url: "http://api.test/", headers: { accept: "*/*" } } }}
      />,
    );
    expect(screen.getByText("Request headers (1)")).toBeInTheDocument();
  });
});