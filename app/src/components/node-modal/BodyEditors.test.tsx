import { describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { GraphqlBodyEditor } from "./GraphqlBodyEditor";
import { JsonrpcBodyEditor } from "./JsonrpcBodyEditor";
import { SoapBodyEditor } from "./SoapBodyEditor";
import type { GraphqlBody, JsonrpcBody } from "../../types";

// Monaco does not run in jsdom: a textarea stands in for it, named by the editor's ariaLabel.
vi.mock("./lazyMonaco", () => ({
  loadMonaco: () => Promise.resolve(),
  MonacoEditor: ({
    value,
    language,
    onChange,
    options,
  }: {
    value: string;
    language: string;
    onChange: (value: string | undefined) => void;
    options: { ariaLabel: string };
  }) => (
    <textarea
      aria-label={options.ariaLabel}
      data-language={language}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

/**
 * §10.4: Monaco takes no id from its FormField, so each editor names itself
 * with the field's label through its `ariaLabel` option.
 */
describe("body editor names", () => {
  test("GraphQL: the query and variables editors and the operation field", () => {
    render(<GraphqlBodyEditor graphql={{ query: "" }} onChange={() => {}} />);

    expect(screen.getByRole("textbox", { name: "Query" })).toHaveAttribute(
      "data-language",
      "graphql",
    );
    expect(
      screen.getByRole("textbox", { name: "Variables" }),
    ).toHaveAttribute("data-language", "json");
    expect(
      screen.getByRole("textbox", { name: "Operation name" }),
    ).toBeInTheDocument();
  });

  test("GraphQL: editing the query writes it back", () => {
    let latest: GraphqlBody | undefined;
    render(
      <GraphqlBodyEditor
        graphql={{ query: "" }}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Query" }), {
      target: { value: "{ me { id } }" },
    });
    expect(latest?.query).toBe("{ me { id } }");
  });

  test("JSON-RPC: the method, params, notification and error switches", () => {
    render(
      <JsonrpcBodyEditor
        jsonrpc={{ method: "" }}
        allowRpcError={false}
        onChange={() => {}}
        onAllowRpcErrorChange={() => {}}
      />,
    );

    expect(screen.getByRole("textbox", { name: "Method" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Params" })).toHaveAttribute(
      "data-language",
      "json",
    );
    expect(
      screen.getByRole("switch", { name: "Send as a notification" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Allow error responses" }),
    ).toBeInTheDocument();
  });

  test("JSON-RPC: the notification switch writes the flag back", () => {
    let latest: JsonrpcBody | undefined;
    render(
      <JsonrpcBodyEditor
        jsonrpc={{ method: "log" }}
        allowRpcError={false}
        onChange={(next) => {
          latest = next;
        }}
        onAllowRpcErrorChange={() => {}}
      />,
    );

    fireEvent.click(
      screen.getByRole("switch", { name: "Send as a notification" }),
    );
    expect(latest?.notification).toBe(true);
  });

  test("SOAP: the version menu, the action field and the envelope editor", () => {
    render(<SoapBodyEditor soap={{ envelope: "" }} onChange={() => {}} />);

    expect(
      screen.getByRole("button", { name: "SOAP version: SOAP 1.1" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Action" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Envelope" })).toHaveAttribute(
      "data-language",
      "xml",
    );
  });
});
