import { useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HTTPRequestConfigPanel } from "./HTTPRequestConfigPanel";
import type {
  FormDataEntry,
  NodeModalHTTPRequestConfig,
  NodeModalHttpTabKey,
} from "../../types";

// Monaco does not run in jsdom: a textarea stands in for it, named by the editor's ariaLabel.
vi.mock("./lazyMonaco", () => ({
  loadMonaco: () => Promise.resolve(),
  MonacoEditor: ({
    value,
    onChange,
    options,
  }: {
    value: string;
    onChange: (value: string | undefined) => void;
    options: { ariaLabel: string };
  }) => (
    <textarea
      aria-label={options.ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const config: NodeModalHTTPRequestConfig = {
  url: "https://api.example.com/dogs",
  method: "GET",
  extractors: { dogId: "response.body.id" },
};

function Harness({
  lastResult,
  initialConfig = config,
  onConfigChange,
  activeTab = "settings",
}: {
  lastResult?: Record<string, unknown> | null;
  initialConfig?: NodeModalHTTPRequestConfig;
  onConfigChange?: (config: NodeModalHTTPRequestConfig) => void;
  activeTab?: NodeModalHttpTabKey;
}) {
  const workingDataRef = useRef<Record<string, unknown>>({});
  return (
    <HTTPRequestConfigPanel
      initialConfig={initialConfig}
      config={initialConfig}
      workingDataRef={workingDataRef}
      activeTab={activeTab}
      {...(lastResult !== undefined ? { lastResult } : {})}
      {...(onConfigChange ? { onConfigChange } : {})}
    />
  );
}

describe("HTTPRequestConfigPanel extractor rows", () => {
  // NodeModal casts node.data?.executionResult blindly, so lastResult can be
  // any shape at runtime even though the prop type promises an object.
  test("does not throw when lastResult is not an object", () => {
    expect(() =>
      render(<Harness lastResult={"not-an-object" as unknown as null} />),
    ).not.toThrow();
    expect(screen.getByText("dogId")).toBeInTheDocument();
  });

  test("still resolves a preview when lastResult is a real result object", () => {
    render(<Harness lastResult={{ response: { body: { id: "abc123" } } }} />);
    expect(screen.getByText(/Last response:/)).toBeInTheDocument();
  });
});

describe("HTTPRequestConfigPanel expected status", () => {
  test("shows a blank field by default", () => {
    render(<Harness />);
    expect(screen.getByPlaceholderText("e.g. 409 or 409, 422")).toHaveValue("");
  });

  test("pre-fills an existing expectedStatus value", () => {
    render(<Harness initialConfig={{ ...config, expectedStatus: 409 }} />);
    expect(screen.getByPlaceholderText("e.g. 409 or 409, 422")).toHaveValue(
      "409",
    );
  });

  test("typing a valid single status code updates the config", () => {
    let latest: NodeModalHTTPRequestConfig | undefined;
    render(
      <Harness
        onConfigChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("e.g. 409 or 409, 422"), {
      target: { value: "409" },
    });
    expect(latest?.expectedStatus).toBe(409);
    expect(screen.queryByText(/between 100 and 599/)).not.toBeInTheDocument();
  });

  test("typing a comma-separated list updates the config with an array", () => {
    let latest: NodeModalHTTPRequestConfig | undefined;
    render(
      <Harness
        onConfigChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("e.g. 409 or 409, 422"), {
      target: { value: "409, 422" },
    });
    expect(latest?.expectedStatus).toEqual([409, 422]);
  });

  test("an out-of-range code shows an error and leaves the config unchanged", () => {
    let calls = 0;
    render(
      <Harness
        onConfigChange={() => {
          calls += 1;
        }}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("e.g. 409 or 409, 422"), {
      target: { value: "42" },
    });
    expect(screen.getByText(/between 100 and 599/)).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  test("clearing the field drops expectedStatus from the config", () => {
    let latest: NodeModalHTTPRequestConfig | undefined;
    render(
      <Harness
        initialConfig={{ ...config, expectedStatus: 409 }}
        onConfigChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("e.g. 409 or 409, 422"), {
      target: { value: "" },
    });
    expect(latest?.expectedStatus).toBeUndefined();
  });
});

describe("HTTPRequestConfigPanel retry", () => {
  test("turning retry on writes a default policy, and Quick add writes an until rule", () => {
    let latest: NodeModalHTTPRequestConfig | undefined;
    render(
      <Harness
        onConfigChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.click(screen.getByLabelText("Retry this request"));
    expect(latest?.retry).toEqual({ maxAttempts: 5, intervalMs: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "Add assertion" }));
    expect(latest?.retry?.until).toEqual([
      {
        source: "prev",
        path: "response.body.",
        operator: "equals",
        expectedValue: "",
      },
    ]);
  });

  test("turning retry off removes it from the config", () => {
    let latest: NodeModalHTTPRequestConfig | undefined;
    render(
      <Harness
        initialConfig={{
          ...config,
          retry: { maxAttempts: 3, intervalMs: 100 },
        }}
        onConfigChange={(next) => {
          latest = next;
        }}
      />,
    );
    fireEvent.click(screen.getByLabelText("Retry this request"));
    expect(latest?.retry).toBeUndefined();
  });
});

describe("HTTPRequestConfigPanel response schemas", () => {
  test("lists the statuses an OpenAPI import attached, and Remove stops checking one", () => {
    let latest: NodeModalHTTPRequestConfig | undefined;
    render(
      <Harness
        initialConfig={{
          ...config,
          responseSchemas: {
            "200": { type: "object" },
            "4XX": { type: "object" },
          },
        }}
        onConfigChange={(next) => {
          latest = next;
        }}
      />,
    );
    expect(screen.getByText("Status 200")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Remove status 4XX schema"));
    expect(latest?.responseSchemas).toEqual({ "200": { type: "object" } });
    fireEvent.click(screen.getByLabelText("Remove status 200 schema"));
    expect(latest?.responseSchemas).toBeUndefined();
  });

  test("shows nothing for a request without schemas", () => {
    render(<Harness />);
    expect(screen.queryByText("Response schemas")).not.toBeInTheDocument();
  });
});

describe("HTTPRequestConfigPanel named controls", () => {
  // §10.4: a control a FormField cannot name carries its own name, set to the
  // field's label, so a reader hears where it lives.
  test("names the settings switches and fields", () => {
    render(<Harness />);

    expect(
      screen.getByRole("switch", { name: "Follow redirects" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "SSL verify" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Use cookie jar" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Continue on failure" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Retry this request" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("spinbutton", { name: "Timeout" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Expected status" }),
    ).toBeInTheDocument();
  });

  test("a click on a switch row's title toggles that setting", () => {
    let latest: NodeModalHTTPRequestConfig | undefined;
    render(
      <Harness
        onConfigChange={(next) => {
          latest = next;
        }}
      />,
    );

    fireEvent.click(screen.getByText("SSL verify"));
    expect(latest?.sslVerify).toBe(false);
  });

  test("names the auth type menu and shows the chosen value in its name", () => {
    render(<Harness activeTab="auth" />);
    expect(
      screen.getByRole("button", { name: "Auth type: None" }),
    ).toBeInTheDocument();
  });

  test("names the body type menu", () => {
    render(
      <Harness
        activeTab="body"
        initialConfig={{ ...config, bodyType: "none" }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Body type: None" }),
    ).toBeInTheDocument();
  });

  test("an invalid JSON body is an alert under the named editor", () => {
    render(
      <Harness
        activeTab="body"
        initialConfig={{ ...config, bodyType: "json", body: "{oops" }}
      />,
    );

    expect(
      screen.getByRole("textbox", { name: "JSON body" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  test("names the retry backoff group", () => {
    render(<Harness onConfigChange={() => {}} />);
    fireEvent.click(screen.getByLabelText("Retry this request"));
    expect(screen.getByRole("group", { name: "Backoff" })).toBeInTheDocument();
  });
});

describe("HTTPRequestConfigPanel form-data rows", () => {
  const entries: FormDataEntry[] = [
    { key: "title", value: "hello", type: "text", active: true },
    { key: "file", value: "{{variables.path}}", type: "file", active: false },
  ];

  test("names each row's inputs, include toggle and remove button", () => {
    render(
      <Harness
        activeTab="body"
        initialConfig={{
          ...config,
          bodyType: "form-data",
          formDataEntries: entries,
        }}
      />,
    );

    expect(screen.getByRole("textbox", { name: "Field name 1" })).toHaveValue(
      "title",
    );
    expect(screen.getByRole("textbox", { name: "Field value 1" })).toHaveValue(
      "hello",
    );
    expect(screen.getByRole("switch", { name: "Include row 1" })).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Include row 2" }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Value type, row 1" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Value type, row 2" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove row 2" }),
    ).toBeInTheDocument();
  });

  test("editing a row and toggling it writes the entry back", () => {
    let latest: NodeModalHTTPRequestConfig | undefined;
    render(
      <Harness
        activeTab="body"
        initialConfig={{
          ...config,
          bodyType: "form-data",
          formDataEntries: entries,
        }}
        onConfigChange={(next) => {
          latest = next;
        }}
      />,
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Field value 1" }), {
      target: { value: "hello world" },
    });
    expect(latest?.formDataEntries?.[0]?.value).toBe("hello world");

    fireEvent.click(screen.getByRole("switch", { name: "Include row 2" }));
    expect(latest?.formDataEntries?.[1]?.active).toBe(true);
  });

  test("removing a row drops it from the entries", () => {
    let latest: NodeModalHTTPRequestConfig | undefined;
    render(
      <Harness
        activeTab="body"
        initialConfig={{
          ...config,
          bodyType: "form-data",
          formDataEntries: entries,
        }}
        onConfigChange={(next) => {
          latest = next;
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
    expect(latest?.formDataEntries).toHaveLength(1);
    expect(latest?.formDataEntries?.[0]?.key).toBe("file");
  });

  test("an empty list says what fills it", () => {
    render(
      <Harness
        activeTab="body"
        initialConfig={{
          ...config,
          bodyType: "form-data",
          formDataEntries: [],
        }}
      />,
    );
    expect(screen.getByText("No form-data rows")).toBeInTheDocument();
  });

  test("an empty binary body is an empty state, not a dashed box", () => {
    render(
      <Harness
        activeTab="body"
        initialConfig={{ ...config, bodyType: "binary" }}
      />,
    );

    const empty = screen.getByText("No binary file").closest("div");
    expect(empty).not.toBeNull();
    expect(empty?.className).toContain("py-6");
    expect(empty?.className).not.toContain("border-dashed");
  });
});

describe("HTTPRequestConfigPanel missing values", () => {
  test("offers warn or fail only with extractors, and keeps warn out of the config", async () => {
    const user = userEvent.setup();
    const changes: NodeModalHTTPRequestConfig[] = [];
    const view = render(<Harness onConfigChange={(next) => changes.push(next)} />);
    const pick = async (from: string, to: string) => {
      await user.click(screen.getByRole("button", { name: new RegExp(`When a value is missing.*${from}`) }));
      await user.click(screen.getByRole("option", { name: to }));
    };
    await pick("Warn", "Fail the step");
    expect(changes.at(-1)?.extractorMiss).toBe("fail");
    await pick("Fail the step", "Warn");
    expect(changes.at(-1)).not.toHaveProperty("extractorMiss", expect.anything());
    view.unmount();

    render(<Harness initialConfig={{ url: "https://api.example.com" }} />);
    expect(screen.queryByText("When a value is missing")).toBeNull();
  });
});

describe("HTTPRequestConfigPanel on a host that sends no file by path", () => {
  const row = (type: "text" | "file") => ({ key: "f", value: "v", type, active: true });

  test.each([
    ["offers no path or File switch for a step without a file", "text", false],
    ["keeps both for a step that already sends one", "file", true],
  ] as const)("%s", async (_what, type, there) => {
    document.head.innerHTML = '<meta name="apiweave-offers" content="">';
    const form = render(<Harness activeTab="body" initialConfig={{ ...config, bodyType: "form-data", formDataEntries: [row(type)] }} />);
    expect(screen.queryByRole("switch", { name: "Value type, row 1" }) !== null).toBe(there);
    form.unmount();

    const uploads = type === "file" ? [{ name: "f", type: "path" as const, value: "/tmp/f", fieldName: "f", mimeType: "text/plain", description: "" }] : [];
    render(<Harness activeTab="body" initialConfig={{ ...config, bodyType: "binary", fileUploads: uploads }} />);
    await userEvent.click(screen.getByRole("button", { name: /Add( another)? file/ }));
    expect(screen.queryByRole("option", { name: "Local file path" }) !== null).toBe(there);
    document.head.innerHTML = "";
  });
});
