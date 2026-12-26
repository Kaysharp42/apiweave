import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HttpRequestOutputPanel } from "./HttpRequestOutputPanel";

const output = {
  statusCode: 200,
  extractorOutcomes: [
    { producerNodeId: "http-1", variableName: "token", path: "response.body.t", matched: false, observedType: null, keptEarlierValue: false },
  ],
};

describe("HttpRequestOutputPanel redirect warning", () => {
  it("shows above a refused step's response what a redirect did not take along", () => {
    const redirectWarning = "Not sent to http://other.test after a redirect to another origin: x-api-key.";
    render(
      <HttpRequestOutputPanel
        node={{ id: "http-1", type: "http-request", position: { x: 0, y: 0 }, data: { label: "Get", config: {}, executionStatus: "error" } }}
        initialConfig={{}}
        output={{ statusCode: 401, redirectWarning }}
      />,
    );
    expect(screen.getByText(redirectWarning)).toBeInTheDocument();
  });
});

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

  it("offers no request tab for a run recorded before the request was kept", () => {
    render(
      <HttpRequestOutputPanel
        node={{ id: "http-1", type: "http-request", position: { x: 0, y: 0 }, data: { label: "Get", config: {} } }}
        initialConfig={{}}
        output={{ statusCode: 200, request: { method: "GET", url: "http://api.test/" } }}
      />,
    );
    expect(screen.getByRole("tab", { name: "Timing" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Request" })).toBeNull();
  });
});
