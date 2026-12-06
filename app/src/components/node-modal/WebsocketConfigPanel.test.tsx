import { useRef } from "react";
import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { WebsocketConfigPanel } from "./WebsocketConfigPanel";
import type { NodeModalWebsocketTabKey } from "../../types";

function Harness({ activeTab }: { activeTab: NodeModalWebsocketTabKey }) {
  const workingDataRef = useRef<Record<string, unknown>>({});
  return (
    <WebsocketConfigPanel
      initialConfig={{
        messages: [{ data: '{"action":"ping"}', type: "text" }],
      }}
      workingDataRef={workingDataRef}
      activeTab={activeTab}
    />
  );
}

describe("WebsocketConfigPanel names its controls", () => {
  test("a message's type menu is named by its field", () => {
    render(<Harness activeTab="messages" />);
    expect(screen.getByRole("button", { name: "Type: text" })).toBeInTheDocument();
  });

  test("the stream switches are named by their titles", () => {
    render(<Harness activeTab="settings" />);
    expect(
      screen.getByRole("switch", { name: "Verify TLS certificates" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Continue if socket test fails" }),
    ).toBeInTheDocument();
  });
});
