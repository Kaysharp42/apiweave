import { useState } from "react";
import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { StreamFinishConditionsEditor } from "./StreamFinishConditionsEditor";
import type { StreamFinishCondition } from "@shared/types/StreamFinishCondition";

function Harness({ initial }: { initial: StreamFinishCondition[] }) {
  const [conditions, setConditions] = useState(initial);
  return (
    <StreamFinishConditionsEditor
      conditions={conditions}
      onChange={setConditions}
      hint="Rules close the stream."
    />
  );
}

describe("StreamFinishConditionsEditor names its controls", () => {
  test("each rule's operator menu is named by its field", () => {
    render(
      <Harness
        initial={[
          { path: "data.status", operator: "equals", expectedValue: "done" },
        ]}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Operator: equals" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Event path")).toHaveValue("data.status");
  });
});
