import { expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { WorkflowJsonEditor } from "./WorkflowJsonEditor";

test("the AI prompt carries the current workflow, with its credentials hidden", () => {
  const workflow = {
    nodes: [{ nodeId: "login_node", config: { body: '{"password":"hunter2"}' } }],
    edges: [],
  };
  render(<WorkflowJsonEditor open workflowJson={workflow} onApply={vi.fn()} onClose={vi.fn()} />);

  fireEvent.click(screen.getByText("AI prompt"));

  const prompt = document.querySelector("pre")?.textContent;
  expect(prompt).toContain("login_node");
  expect(prompt).not.toContain("hunter2");
});

test("Apply refuses text that still holds the mark, and names the places", () => {
  const onApply = vi.fn();
  render(<WorkflowJsonEditor open workflowJson={{ nodes: [], edges: [] }} onApply={onApply} onClose={vi.fn()} />);

  const edited = { nodes: [{ config: { headers: [{ key: "Authorization", value: "<REDACTED>" }] } }], edges: [] };
  fireEvent.change(screen.getByLabelText("Workflow JSON editor"), { target: { value: JSON.stringify(edited) } });
  fireEvent.click(screen.getByText("Apply"));

  expect(onApply).not.toHaveBeenCalled();
  expect(screen.getByText(/nodes\[0\]\.config\.headers\[0\]\.value/)).toBeTruthy();
});
