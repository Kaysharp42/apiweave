import { useRef } from "react";
import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { GrpcConfigPanel } from "./GrpcConfigPanel";
import type { NodeModalGrpcTabKey } from "../../types";

function Harness({ activeTab }: { activeTab: NodeModalGrpcTabKey }) {
  const workingDataRef = useRef<Record<string, unknown>>({});
  return (
    <GrpcConfigPanel
      initialConfig={{}}
      workingDataRef={workingDataRef}
      activeTab={activeTab}
    />
  );
}

describe("GrpcConfigPanel names its controls", () => {
  test("the call-type and schema-source option menus are reachable by name", () => {
    render(<Harness activeTab="endpoint" />);

    expect(
      screen.getByRole("button", { name: "Schema source: Server reflection" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Call type: Unary" }),
    ).toBeInTheDocument();
  });

  test("the auth option menu is named by its field, and the switches by their titles", () => {
    render(<Harness activeTab="metadata" />);
    expect(screen.getByRole("button", { name: "Type: None" })).toBeInTheDocument();

    render(<Harness activeTab="settings" />);
    expect(
      screen.getByRole("switch", { name: "Verify TLS certificates" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Continue if the call fails" }),
    ).toBeInTheDocument();
  });
});
