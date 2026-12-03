// Behavior-focused tests for molecule components.
//
// These tests verify what components DO (events, accessibility, state, side
// effects) — not how they look. They use @testing-library/react to interact
// with components the way a user would, and they assert on semantics
// (roles, labels, attributes, behavior) rather than CSS class names.
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Card } from "./Card";
import { ConfirmDialog } from "./ConfirmDialog";
import { EmptyState } from "./EmptyState";
import { FormField } from "./FormField";
import { KeyValueEditor } from "./KeyValueEditor";
import { Modal } from "./Modal";
import { Panel } from "./Panel";
import { PanelTabs } from "./PanelTabs";
import { PanelTipsButton, PanelTipsSheet } from "./PanelTips";
import { PromptDialog } from "./PromptDialog";
import { SearchInput } from "./SearchInput";
import { SlidePanel } from "./SlidePanel";
import { StatusBadge } from "./StatusBadge";
import { WorkspaceEmptyState } from "./WorkspaceEmptyState";
import { SettingRow } from "./SettingRow";
import { SwitchRow } from "./SwitchRow";
import { RowList } from "./RowList";
import { ListRow } from "./ListRow";
import { KeyValueList } from "./KeyValueList";
import { Notice } from "./Notice";
import { FigureStrip } from "./FigureStrip";
import { ActionMenu } from "./ActionMenu";
import { Input } from "../atoms/Input";
import { Select } from "../atoms/Select";
import { TextArea } from "../atoms/TextArea";
import { Toggle } from "../atoms/Toggle";
import type { RecentWorkflow } from "../../types/RecentWorkflow";

describe("Panel", () => {
  it("renders the title and children", () => {
    render(<Panel title="Variables">content</Panel>);
    expect(
      screen.getByRole("heading", { name: "Variables" }),
    ).toBeInTheDocument();
    expect(screen.getByText("content")).toBeInTheDocument();
  });

  it("renders headerActions in the header", () => {
    render(
      <Panel title="P" headerActions={<button>Action</button>}>
        body
      </Panel>,
    );
    const heading = screen.getByRole("heading", { name: "P" });
    const header = heading.closest("div")?.parentElement;
    expect(
      within(header as HTMLElement).getByRole("button", { name: "Action" }),
    ).toBeInTheDocument();
  });

  it("renders footer when provided", () => {
    render(
      <Panel title="P" footer={<span>footer content</span>}>
        body
      </Panel>,
    );
    expect(screen.getByText("footer content")).toBeInTheDocument();
  });

  it("toggles collapse state when collapsible is true", async () => {
    const user = userEvent.setup();
    render(
      <Panel title="P" collapsible defaultExpanded>
        body
      </Panel>,
    );
    expect(screen.getByText("body")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /collapse panel/i }));
    // Body is removed when collapsed
    expect(screen.queryByText("body")).toBeNull();
  });

  it("respects defaultExpanded={false}", () => {
    render(
      <Panel title="P" collapsible defaultExpanded={false}>
        body
      </Panel>,
    );
    expect(screen.queryByText("body")).toBeNull();
    expect(
      screen.getByRole("button", { name: /expand panel/i }),
    ).toBeInTheDocument();
  });

  it("does not render a collapse button when not collapsible", () => {
    render(<Panel title="P">body</Panel>);
    expect(
      screen.queryByRole("button", { name: /collapse|expand/i }),
    ).toBeNull();
  });
});

describe("Card", () => {
  it("renders children directly (no header) when no title is provided", () => {
    render(<Card>content</Card>);
    expect(screen.getByText("content")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("renders the title as a heading when provided", () => {
    render(<Card title="Settings">content</Card>);
    expect(
      screen.getByRole("heading", { name: "Settings" }),
    ).toBeInTheDocument();
    expect(screen.getByText("content")).toBeInTheDocument();
  });

  it("toggles collapse state when collapsible is true", async () => {
    const user = userEvent.setup();
    render(
      <Card title="S" collapsible defaultExpanded>
        body
      </Card>,
    );
    await user.click(screen.getByRole("button", { name: /collapse section/i }));
    expect(screen.queryByText("body")).toBeNull();
  });

  it("does not render a header when no title or actions provided", () => {
    const { container } = render(<Card>body</Card>);
    // No h4 element when there's no header
    expect(container.querySelector("h4")).toBeNull();
  });
});

describe("PanelTabs", () => {
  const tabs = [
    { key: "config", label: "Config" },
    { key: "output", label: "Output" },
  ];

  it("renders each tab as a button with role=tab", () => {
    render(<PanelTabs tabs={tabs} activeTab="config" onTabChange={() => {}} />);
    expect(screen.getByRole("tab", { name: "Config" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Output" })).toBeInTheDocument();
  });

  it("marks the active tab with aria-selected=true", () => {
    render(<PanelTabs tabs={tabs} activeTab="output" onTabChange={() => {}} />);
    expect(screen.getByRole("tab", { name: "Output" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Config" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("invokes onTabChange with the new tab key when clicked", async () => {
    const onTabChange = vi.fn();
    const user = userEvent.setup();
    render(
      <PanelTabs tabs={tabs} activeTab="config" onTabChange={onTabChange} />,
    );
    await user.click(screen.getByRole("tab", { name: "Output" }));
    expect(onTabChange).toHaveBeenCalledWith("output");
  });

  it("exposes a tablist role for the container", () => {
    render(<PanelTabs tabs={tabs} activeTab="config" onTabChange={() => {}} />);
    expect(screen.getByRole("tablist")).toBeInTheDocument();
  });

  it("drops the icons in a text-only strip, and keeps them otherwise", () => {
    const Icon = () => <svg data-testid="tab-icon" aria-hidden="true" />;
    const withIcon = [{ key: "variables", label: "Variables", icon: Icon }];

    const { rerender } = render(
      <PanelTabs tabs={withIcon} activeTab="variables" onTabChange={() => {}} />,
    );
    expect(screen.getByTestId("tab-icon")).toBeInTheDocument();

    rerender(
      <PanelTabs
        textOnly
        tabs={withIcon}
        activeTab="variables"
        onTabChange={() => {}}
      />,
    );
    expect(screen.queryByTestId("tab-icon")).toBeNull();
    expect(screen.getByRole("tab", { name: "Variables" })).toBeInTheDocument();
  });
});

describe("FormField", () => {
  it("renders the label", () => {
    render(
      <FormField label="URL">
        <input type="text" />
      </FormField>,
    );
    expect(screen.getByText("URL")).toBeInTheDocument();
  });

  it("shows a required indicator when required is true", () => {
    render(
      <FormField label="Email" required>
        <input type="email" />
      </FormField>,
    );
    // Required indicator is an asterisk in a span
    expect(screen.getByText("*")).toBeInTheDocument();
  });

  it("renders the error message when error is provided", () => {
    render(
      <FormField label="URL" error="Invalid URL">
        <input id="url-input" type="text" />
      </FormField>,
    );
    expect(screen.getByText("Invalid URL")).toBeInTheDocument();
  });

  it("renders the hint when no error is provided", () => {
    render(
      <FormField label="URL" hint="Use https://">
        <input type="text" />
      </FormField>,
    );
    expect(screen.getByText("Use https://")).toBeInTheDocument();
  });

  it("prefers error over hint when both are provided", () => {
    render(
      <FormField label="URL" hint="Some hint" error="Some error">
        <input type="text" />
      </FormField>,
    );
    expect(screen.getByText("Some error")).toBeInTheDocument();
    expect(screen.queryByText("Some hint")).toBeNull();
  });
});

describe("Modal", () => {
  it("renders nothing when isOpen=false", () => {
    render(
      <Modal isOpen={false} onClose={() => {}} title="T">
        content
      </Modal>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders a dialog with content when isOpen=true", () => {
    render(
      <Modal isOpen onClose={() => {}} title="T">
        modal content
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText("modal content")).toBeInTheDocument();
  });

  it("renders the title as a heading in the dialog", () => {
    render(
      <Modal isOpen onClose={() => {}} title="Confirm action">
        content
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "Confirm action" }),
    ).toBeInTheDocument();
  });

  it("invokes onClose when the close button is clicked", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Modal isOpen onClose={onClose} title="T">
        content
      </Modal>,
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not render the close button when showClose is false", () => {
    render(
      <Modal isOpen onClose={() => {}} title="T" showClose={false}>
        content
      </Modal>,
    );
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("renders the footer when provided", () => {
    render(
      <Modal isOpen onClose={() => {}} title="T" footer={<button>OK</button>}>
        content
      </Modal>,
    );
    expect(screen.getByRole("button", { name: "OK" })).toBeInTheDocument();
  });
});

describe("ConfirmDialog", () => {
  it("renders nothing when open=false", () => {
    render(
      <ConfirmDialog
        open={false}
        onClose={() => {}}
        onConfirm={() => {}}
        message="Are you sure?"
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders the title and message when open", () => {
    render(
      <ConfirmDialog
        open
        onClose={() => {}}
        onConfirm={() => {}}
        title="Delete item"
        message="This cannot be undone."
      />,
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Delete item")).toBeInTheDocument();
    expect(
      within(dialog).getByText("This cannot be undone."),
    ).toBeInTheDocument();
  });

  it("renders the default title when not provided", () => {
    render(
      <ConfirmDialog
        open
        onClose={() => {}}
        onConfirm={() => {}}
        message="msg"
      />,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Are you sure?");
  });

  it("invokes onConfirm when the confirm button is clicked", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmDialog
        open
        onClose={() => {}}
        onConfirm={onConfirm}
        message="msg"
        confirmLabel="Yes, do it"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Yes, do it" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("invokes onClose when the cancel button is clicked", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmDialog
        open
        onClose={onClose}
        onConfirm={() => {}}
        message="msg"
        cancelLabel="No, go back"
      />,
    );
    await user.click(screen.getByRole("button", { name: "No, go back" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses custom confirm and cancel labels", () => {
    render(
      <ConfirmDialog
        open
        onClose={() => {}}
        onConfirm={() => {}}
        message="msg"
        confirmLabel="Delete forever"
        cancelLabel="Keep it"
      />,
    );
    expect(
      screen.getByRole("button", { name: "Delete forever" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep it" })).toBeInTheDocument();
  });
});

describe("PromptDialog", () => {
  it("renders nothing when open=false", () => {
    render(
      <PromptDialog open={false} onClose={() => {}} onSubmit={() => {}} />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders a dialog with a text input when open", () => {
    render(<PromptDialog open onClose={() => {}} onSubmit={() => {}} />);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("textbox")).toBeInTheDocument();
  });

  it("uses defaultValue as the initial input value", () => {
    render(
      <PromptDialog
        open
        onClose={() => {}}
        onSubmit={() => {}}
        defaultValue="preset"
      />,
    );
    expect(screen.getByRole("textbox")).toHaveValue("preset");
  });

  it("disables the submit button when the input is empty or whitespace", () => {
    render(<PromptDialog open onClose={() => {}} onSubmit={() => {}} />);
    const submit = screen.getByRole("button", { name: "Create" });
    expect(submit).toBeDisabled();
  });

  it("invokes onSubmit with the trimmed value and onClose when the form is submitted", async () => {
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<PromptDialog open onClose={onClose} onSubmit={onSubmit} />);
    await user.type(screen.getByRole("textbox"), "  hello  ");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(onSubmit).toHaveBeenCalledWith("hello");
    expect(onClose).toHaveBeenCalled();
  });

  it("invokes onClose when the cancel button is clicked", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <PromptDialog
        open
        onClose={onClose}
        onSubmit={() => {}}
        cancelLabel="Back"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("SlidePanel", () => {
  it("renders nothing when open=false", () => {
    render(
      <SlidePanel open={false} onClose={() => {}} title="P">
        body
      </SlidePanel>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders the title and body when open", () => {
    render(
      <SlidePanel open onClose={() => {}} title="Settings">
        body content
      </SlidePanel>,
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Settings")).toBeInTheDocument();
    expect(within(dialog).getByText("body content")).toBeInTheDocument();
  });

  it("invokes onClose when the close button is clicked", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <SlidePanel open onClose={onClose} title="Settings">
        body
      </SlidePanel>,
    );
    await user.click(screen.getByRole("button", { name: "Close panel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("SearchInput", () => {
  it("renders a textbox with the placeholder", () => {
    render(
      <SearchInput
        value=""
        onChange={() => {}}
        placeholder="Search workflows"
      />,
    );
    expect(screen.getByPlaceholderText("Search workflows")).toBeInTheDocument();
  });

  it("invokes onChange with the new value when typing", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<SearchInput value="" onChange={onChange} />);
    await user.type(screen.getByRole("textbox"), "a");
    expect(onChange).toHaveBeenCalled();
  });

  it("shows a clear button when value is non-empty and invokes onChange with empty string", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<SearchInput value="auth" onChange={onChange} />);
    const clearButton = screen.getByRole("button", { name: "Clear search" });
    expect(clearButton).toBeInTheDocument();
    await user.click(clearButton);
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("does not show a clear button when value is empty", () => {
    render(<SearchInput value="" onChange={() => {}} />);
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
  });
});

describe("KeyValueEditor", () => {
  it("renders an input for each pair", () => {
    const pairs = [
      { key: "Content-Type", value: "application/json" },
      { key: "Authorization", value: "Bearer xyz" },
    ];
    render(<KeyValueEditor pairs={pairs} onChange={() => {}} />);
    const keyInputs = screen.getAllByLabelText(/^Key \d+$/);
    const valueInputs = screen.getAllByLabelText(/^Value \d+$/);
    expect(keyInputs).toHaveLength(2);
    expect(valueInputs).toHaveLength(2);
  });

  it("invokes onChange with the updated key when a key input changes", () => {
    const onChange = vi.fn();
    const pairs = [{ key: "foo", value: "bar" }];
    render(<KeyValueEditor pairs={pairs} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Key 1"), {
      target: { value: "baz" },
    });
    expect(onChange).toHaveBeenCalledWith([{ key: "baz", value: "bar" }]);
  });

  it("invokes onChange with the updated value when a value input changes", () => {
    const onChange = vi.fn();
    const pairs = [{ key: "foo", value: "bar" }];
    render(<KeyValueEditor pairs={pairs} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Value 1"), {
      target: { value: "qux" },
    });
    expect(onChange).toHaveBeenCalledWith([{ key: "foo", value: "qux" }]);
  });

  it("invokes onChange with a new pair when the add button is clicked", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<KeyValueEditor pairs={[]} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Add row" }));
    expect(onChange).toHaveBeenCalledWith([{ key: "", value: "" }]);
  });

  it("invokes onChange without the removed pair when a row remove button is clicked", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const pairs = [
      { key: "a", value: "1" },
      { key: "b", value: "2" },
    ];
    render(<KeyValueEditor pairs={pairs} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Remove row 1" }));
    expect(onChange).toHaveBeenCalledWith([{ key: "b", value: "2" }]);
  });

  it("hides the add and remove buttons when readOnly is true", () => {
    const pairs = [{ key: "a", value: "1" }];
    render(<KeyValueEditor pairs={pairs} onChange={() => {}} readOnly />);
    expect(screen.queryByRole("button", { name: "Add row" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove row/i })).toBeNull();
  });
});

describe("EmptyState", () => {
  it("renders the title and description", () => {
    render(
      <EmptyState
        title="No pending invites"
        description="Invite people to your organization."
      />,
    );
    expect(
      screen.getByRole("heading", { name: "No pending invites" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Invite people to your organization."),
    ).toBeInTheDocument();
  });

  it("renders the action when provided", () => {
    render(
      <EmptyState
        title="Empty"
        description="desc"
        action={<button>Take action</button>}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Take action" }),
    ).toBeInTheDocument();
  });
});

describe("WorkspaceEmptyState", () => {
  it("renders the welcome heading and description", () => {
    render(<WorkspaceEmptyState />);
    expect(
      screen.getByRole("heading", { name: /Welcome to APIWeave/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Build visual API test flows/i),
    ).toBeInTheDocument();
  });

  it("does not claim CI/CD webhooks, which the desktop app does not have", () => {
    render(<WorkspaceEmptyState />);
    expect(screen.queryByText(/webhook/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/run them against the environment you choose/i),
    ).toBeInTheDocument();
  });

  it("invokes onOpenTutorials with the provided label", async () => {
    const onOpenTutorials = vi.fn();
    const user = userEvent.setup();
    render(
      <WorkspaceEmptyState
        onOpenTutorials={onOpenTutorials}
        tutorialsLabel="Continue tutorial"
      />,
    );
    await user.click(
      screen.getByRole("button", { name: /Continue tutorial/i }),
    );
    expect(onOpenTutorials).toHaveBeenCalledTimes(1);
  });

  it("hides the tutorial action when no handler is given", () => {
    render(<WorkspaceEmptyState />);
    expect(
      screen.queryByRole("button", { name: /tutorial/i }),
    ).not.toBeInTheDocument();
  });

  it("invokes onNewWorkflow when the New workflow button is clicked", async () => {
    const onNewWorkflow = vi.fn();
    const user = userEvent.setup();
    render(<WorkspaceEmptyState onNewWorkflow={onNewWorkflow} />);
    await user.click(screen.getByRole("button", { name: /New workflow/i }));
    expect(onNewWorkflow).toHaveBeenCalledTimes(1);
  });

  it("invokes onImport when the Import workflow button is clicked", async () => {
    const onImport = vi.fn();
    const user = userEvent.setup();
    render(<WorkspaceEmptyState onImport={onImport} />);
    await user.click(screen.getByRole("button", { name: /Import workflow/i }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it("invokes onOpenCollection when the Open project button is clicked", async () => {
    const onOpenCollection = vi.fn();
    const user = userEvent.setup();
    render(<WorkspaceEmptyState onOpenCollection={onOpenCollection} />);
    await user.click(screen.getByRole("button", { name: /Open project/i }));
    expect(onOpenCollection).toHaveBeenCalledTimes(1);
  });

  it("invokes onOpenFromGit when the Open from git button is clicked", async () => {
    const onOpenFromGit = vi.fn();
    const user = userEvent.setup();
    render(<WorkspaceEmptyState onOpenFromGit={onOpenFromGit} />);
    await user.click(screen.getByRole("button", { name: /Open from git/i }));
    expect(onOpenFromGit).toHaveBeenCalledTimes(1);
  });

  it("hides buttons whose handler is not provided", () => {
    render(<WorkspaceEmptyState onNewWorkflow={() => {}} />);
    expect(
      screen.queryByRole("button", { name: /Import workflow/i }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Open project/i }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Open from git/i }),
    ).toBeNull();
  });

  const recentWorkflows: RecentWorkflow[] = [
    {
      workflowId: "wf-checkout",
      name: "Checkout API",
      updatedAt: "2026-11-03T10:00:00.000Z",
    },
    {
      workflowId: "wf-orders",
      name: "Orders",
      updatedAt: "2026-11-02T10:00:00.000Z",
    },
  ];

  it("lists recent workflows and opens the one clicked", async () => {
    const onOpenWorkflow = vi.fn();
    const user = userEvent.setup();
    render(
      <WorkspaceEmptyState
        recentWorkflows={recentWorkflows}
        onOpenWorkflow={onOpenWorkflow}
      />,
    );

    const list = screen.getByRole("list", { name: "Recent workflows" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);

    await user.click(within(list).getByRole("button", { name: "Orders" }));
    expect(onOpenWorkflow).toHaveBeenCalledWith(recentWorkflows[1]);
  });

  it("hides the recent list when the workspace has no workflows", () => {
    render(<WorkspaceEmptyState />);
    expect(
      screen.queryByRole("list", { name: "Recent workflows" }),
    ).not.toBeInTheDocument();
  });

  it("scrolls instead of clipping when the window is short", () => {
    // At 800x560 the welcome screen is taller than the pane. Centring a
    // scroll container clips its top, so the safe variant is the one that
    // falls back to start alignment once the content overflows.
    const { container } = render(<WorkspaceEmptyState />);
    const root = container.firstElementChild as HTMLElement;

    expect(root).toHaveClass("overflow-y-auto");
    expect(root).toHaveClass("justify-center-safe");
    expect(root).toHaveClass("py-8");
  });
});

describe("StatusBadge", () => {
  it("shows the status label as plain text, not a live region", () => {
    render(<StatusBadge status="success" />);
    expect(screen.getByText("Success")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Success").closest("[role]")).toBeNull();
  });

  it("uses the explicit label prop when provided", () => {
    render(<StatusBadge status="running" label="Executing" />);
    expect(screen.getByText("Executing")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("uses the default label for each status", () => {
    const cases: Array<
      ["idle" | "running" | "success" | "error" | "warning" | "info", string]
    > = [
      ["idle", "Idle"],
      ["running", "Running"],
      ["success", "Success"],
      ["error", "Failed"],
      ["warning", "Warning"],
      ["info", "Info"],
    ];
    for (const [status, label] of cases) {
      const { unmount } = render(<StatusBadge status={status} />);
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.queryByRole("status")).toBeNull();
      unmount();
    }
  });
});

describe("PanelTipsButton", () => {
  it("exposes its open state and fires onClick", async () => {
    const onClick = vi.fn();
    render(
      <PanelTipsButton
        isOpen={false}
        onClick={onClick}
        label="Variable tips"
      />,
    );

    const button = screen.getByRole("button", { name: "Variable tips" });
    expect(button).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("marks itself expanded while the sheet is open", () => {
    render(<PanelTipsButton isOpen onClick={() => {}} />);
    expect(
      screen.getByRole("button", { name: "Tips & syntax" }),
    ).toHaveAttribute("aria-expanded", "true");
  });
});

describe("PanelTipsSheet", () => {
  it("renders nothing when closed", () => {
    render(
      <PanelTipsSheet isOpen={false} onClose={() => {}}>
        tip body
      </PanelTipsSheet>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders its tips in a labelled dialog when open", () => {
    render(
      <PanelTipsSheet isOpen onClose={() => {}} title="Variables & syntax">
        tip body
      </PanelTipsSheet>,
    );

    const dialog = screen.getByRole("dialog", { name: "Variables & syntax" });
    expect(within(dialog).getByText("tip body")).toBeInTheDocument();
  });

  it("closes from the close button", async () => {
    const onClose = vi.fn();
    render(
      <PanelTipsSheet isOpen onClose={onClose}>
        tip body
      </PanelTipsSheet>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Close tips" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("FormField control naming", () => {
  it("gives the input it wraps the label's name", () => {
    render(
      <FormField label="Username">
        <Input />
      </FormField>,
    );
    expect(screen.getByLabelText("Username").tagName).toBe("INPUT");
  });

  it("gives the switch it wraps the label's name", () => {
    render(
      <FormField label="Follow redirects">
        <Toggle checked={false} onChange={() => {}} />
      </FormField>,
    );
    const control = screen.getByLabelText("Follow redirects");
    expect(control).toHaveAttribute("role", "switch");
  });

  it("links the field's hint to the control it wraps", () => {
    render(
      <FormField label="Timeout" hint="In seconds">
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText("Timeout");
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy as string)).toHaveTextContent(
      "In seconds",
    );
  });

  it("links the field's error to the control, which it marks invalid", () => {
    render(
      <FormField label="Port" error="Must be a number">
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText("Port");
    expect(
      document.getElementById(input.getAttribute("aria-describedby") ?? ""),
    ).toHaveTextContent("Must be a number");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("marks the textarea it names invalid when the field has an error", () => {
    render(
      <FormField label="Body" error="Invalid JSON">
        <TextArea />
      </FormField>,
    );
    expect(screen.getByLabelText("Body")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("marks the select it names invalid when the field has an error", () => {
    render(
      <FormField label="Mode" error="Choose one">
        <Select>
          <option value="a">A</option>
        </Select>
      </FormField>,
    );
    expect(screen.getByLabelText("Mode")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("lets an explicit aria-invalid win over the field's", () => {
    render(
      <FormField label="Port" error="Must be a number">
        <Input aria-invalid={false} />
      </FormField>,
    );
    expect(screen.getByLabelText("Port")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
  });

  it("draws the error edge exactly when the control announces invalid", () => {
    const { rerender } = render(
      <FormField label="Port" error="Must be a number">
        <Input aria-invalid={false} />
      </FormField>,
    );
    expect(screen.getByLabelText("Port")).not.toHaveClass(
      "inset-ring-status-error",
    );

    rerender(
      <FormField label="Port">
        <Input aria-invalid />
      </FormField>,
    );
    expect(screen.getByLabelText("Port")).toHaveClass("inset-ring-status-error");

    rerender(
      <FormField label="Port">
        <Input />
      </FormField>,
    );
    const cleared = screen.getByLabelText("Port");
    expect(cleared).not.toHaveAttribute("aria-invalid");
    expect(cleared).not.toHaveClass("inset-ring-status-error");
  });

  it("gives an errored field a visible error edge, whichever side reports it", () => {
    const { rerender } = render(
      <FormField label="Port" error="Must be a number">
        <Input />
      </FormField>,
    );
    // A material edge, so this is the one place a class name is the contract.
    expect(screen.getByLabelText("Port")).toHaveClass(
      "inset-ring-status-error",
    );

    rerender(
      <FormField label="Port">
        <Input error="Must be a number" />
      </FormField>,
    );
    expect(screen.getByLabelText("Port")).toHaveClass(
      "inset-ring-status-error",
    );
  });

  it("hands its id to the first control only, so ids stay unique", () => {
    const { container } = render(
      <FormField label="Headers">
        <Input aria-label="Name 1" />
        <Input aria-label="Value 1" />
        <Select aria-label="Kind 1" />
      </FormField>,
    );
    const ids = Array.from(container.querySelectorAll("[id]"), (el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    const label = screen.getByText("Headers");
    expect(label).toHaveAttribute("for", screen.getByLabelText("Name 1").id);
  });

  it("passes the id to the next control when the first one unmounts", () => {
    const fields = (showFirst: boolean) => (
      <FormField label="Token">
        {showFirst && <Input aria-label="First" />}
        <Input aria-label="Second" />
      </FormField>
    );
    const { rerender } = render(fields(true));
    const label = screen.getByText("Token");
    expect(label).toHaveAttribute("for", screen.getByLabelText("First").id);

    rerender(fields(false));
    expect(label).toHaveAttribute("for", screen.getByLabelText("Second").id);
  });

  it("lets an explicit id win over the field's", () => {
    render(
      <FormField label="Host">
        <Input id="explicit-host" />
      </FormField>,
    );
    expect(screen.getByRole("textbox")).toHaveAttribute("id", "explicit-host");
    expect(screen.getByText("Host")).not.toHaveAttribute(
      "for",
      "explicit-host",
    );
  });

  it("drops the label's `for` when no control took the id", () => {
    render(
      <FormField label="Mode">
        <button type="button">Pick</button>
      </FormField>,
    );
    expect(screen.getByText("Mode")).not.toHaveAttribute("for");
  });

  it("nests: an inner field names its own control", () => {
    render(
      <FormField label="Outer">
        <FormField label="Inner">
          <Input />
        </FormField>
      </FormField>,
    );
    expect(screen.getByLabelText("Inner").tagName).toBe("INPUT");
    expect(screen.queryByLabelText("Outer")).toBeNull();
  });
});

describe("SettingRow", () => {
  it("shows the title, description and the caller-named control", () => {
    render(
      <SettingRow
        title="Grid size"
        description="Spacing between grid dots."
        control={<Input aria-label="Grid size" />}
      />,
    );

    expect(screen.getByText("Grid size")).toBeInTheDocument();
    expect(screen.getByText("Spacing between grid dots.")).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Grid size" }),
    ).toBeInTheDocument();
  });

  it("keeps its text at full contrast when disabled", () => {
    const { container } = render(
      <SettingRow
        title="Grid size"
        description="Spacing between grid dots."
        control={<Input aria-label="Grid size" disabled />}
        disabled
      />,
    );

    // Dimming the text failed axe contrast (2.5:1); only the control dims.
    expect(screen.getByText("Grid size").closest(".opacity-50")).toBeNull();
    expect(
      screen.getByText("Spacing between grid dots.").closest(".opacity-50"),
    ).toBeNull();
    expect(container.firstElementChild).toHaveClass("cursor-not-allowed");
    expect(
      screen.getByRole("textbox", { name: "Grid size" }),
    ).toBeDisabled();
  });
});

describe("SwitchRow", () => {
  it("names its switch after the title", () => {
    render(
      <SwitchRow
        title="Wheel zooms"
        checked={false}
        onChange={() => {}}
        bare
      />,
    );
    expect(
      screen.getByRole("switch", { name: "Wheel zooms" }),
    ).toBeInTheDocument();
  });

  it("toggles when the row text is clicked", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <SwitchRow
        title="Auto-save"
        description="Save automatically."
        checked={false}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByText("Auto-save"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("does not toggle when a control nested in the row is clicked", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <SwitchRow
        title="Auto-save"
        description={<button type="button">Learn more</button>}
        checked={false}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Learn more" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("toggles once when the switch itself is clicked", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <SwitchRow
        title="Auto-save"
        description="Save automatically."
        checked={false}
        onChange={onChange}
      />,
    );

    const control = screen.getByRole("switch", { name: "Auto-save" });
    expect(control).toHaveAccessibleDescription("Save automatically.");
    await user.click(control);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("toggles from the keyboard through the switch, its only tab stop", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<SwitchRow title="Auto-save" checked={false} onChange={onChange} />);

    await user.tab();
    expect(screen.getByRole("switch", { name: "Auto-save" })).toHaveFocus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenCalledTimes(1);
    await user.tab();
    expect(document.body).toHaveFocus();
  });

  it("does not toggle on a row click in bare mode", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <SwitchRow
        title="Commit automatically"
        checked={false}
        onChange={onChange}
        bare
      />,
    );

    await user.click(screen.getByText("Commit automatically"));
    expect(onChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("switch"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("is inert when disabled", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(
      <SwitchRow
        title="Open at login"
        description="Start APIWeave with your computer."
        checked={false}
        onChange={onChange}
        disabled
      />,
    );

    // The row keeps a not-allowed cursor, has no hover and no click target.
    const row = container.firstElementChild;
    expect(row).toHaveClass("cursor-not-allowed");
    expect(row).not.toHaveClass("cursor-pointer");
    await user.click(screen.getByText("Open at login"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps its text at full contrast when disabled, bare or not", () => {
    const { container } = render(
      <SwitchRow
        title="Open at login"
        description="Start APIWeave with your computer."
        checked={false}
        onChange={() => {}}
        disabled
        bare
      />,
    );

    expect(screen.getByText("Open at login").closest(".opacity-50")).toBeNull();
    expect(
      screen.getByText("Start APIWeave with your computer.").closest(
        ".opacity-50",
      ),
    ).toBeNull();
    expect(container.firstElementChild).toHaveClass("cursor-not-allowed");
    // The switch itself is the only thing that reads as disabled.
    expect(screen.getByRole("switch")).toBeDisabled();
  });
});

describe("RowList and ListRow", () => {
  it("renders rows as a named list", () => {
    render(
      <RowList ariaLabel="Environments">
        <ListRow title="Staging" />
        <ListRow title="Production" />
      </RowList>,
    );

    const list = screen.getByRole("list", { name: "Environments" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  });

  it("renders the empty slot instead of the list when it has no rows", () => {
    render(<RowList empty={<p>No environments yet</p>} />);
    expect(screen.getByText("No environments yet")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("makes the row's main area a button and keeps actions outside it", async () => {
    const onSelect = vi.fn();
    const onDelete = vi.fn();
    const user = userEvent.setup();
    render(
      <RowList>
        <ListRow
          title="Staging"
          meta="3 variables"
          onSelect={onSelect}
          actions={<button type="button" onClick={onDelete}>Delete</button>}
        />
      </RowList>,
    );

    const rowButton = screen.getByRole("button", { name: /Staging/ });
    const deleteButton = screen.getByRole("button", { name: "Delete" });
    expect(rowButton.contains(deleteButton)).toBe(false);

    await user.click(rowButton);
    expect(onSelect).toHaveBeenCalledTimes(1);
    await user.click(deleteButton);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("marks the selected row with aria-current", () => {
    render(
      <RowList>
        <ListRow title="Staging" selected onSelect={() => {}} />
        <ListRow title="Production" onSelect={() => {}} />
      </RowList>,
    );

    expect(
      screen.getByRole("button", { name: /Staging/ }),
    ).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByRole("button", { name: /Production/ }),
    ).not.toHaveAttribute("aria-current");
  });

  it("keeps a static row's actions always visible", () => {
    render(
      <RowList>
        <ListRow
          title="API_KEY"
          actions={<button type="button">Toggle</button>}
        />
      </RowList>,
    );

    const toggle = screen.getByRole("button", { name: "Toggle" });
    expect(toggle.parentElement).not.toHaveClass("opacity-0");
  });

  it("keeps its actions visible while a menu inside them is open", async () => {
    const user = userEvent.setup();
    render(
      <RowList>
        <ListRow
          title="Run 2026-12-01"
          onSelect={() => {}}
          actions={
            <ActionMenu
              label="More actions for run 4f2a1c33"
              items={[
                { label: "Delete run…", onSelect: () => {}, intent: "error" },
              ]}
            />
          }
        />
      </RowList>,
    );

    const trigger = screen.getByRole("button", {
      name: "More actions for run 4f2a1c33",
    });
    await user.click(trigger);

    // The list is portalled to the body, so the row no longer has focus
    // within; the open trigger is what keeps the actions drawn.
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(trigger).toHaveAttribute("data-open");
    expect(trigger.parentElement).toHaveClass("has-[[data-open]]:opacity-100");
  });
});

describe("KeyValueList", () => {
  it("renders each label with its value", () => {
    render(
      <KeyValueList
        items={[
          { label: "Workspace", value: "Shop API" },
          { label: "Branch", value: "main", mono: true },
        ]}
      />,
    );

    expect(screen.getByText("Workspace")).toBeInTheDocument();
    expect(screen.getByText("Shop API")).toBeInTheDocument();
    expect(screen.getByText("Branch")).toBeInTheDocument();
  });

  it("renders an en dash for a value it does not have", () => {
    render(<KeyValueList items={[{ label: "Base environment", value: null }]} />);
    expect(screen.getByText("–")).toBeInTheDocument();
  });
});

describe("Notice", () => {
  it("is an alert for an error", () => {
    render(
      <Notice tone="error" title="Could not save">
        Try again.
      </Notice>,
    );

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Could not save")).toBeInTheDocument();
    expect(within(alert).getByText("Try again.")).toBeInTheDocument();
  });

  it("is silent for a warning unless it answers an action", () => {
    const { rerender } = render(
      <Notice tone="warning">Only in the desktop app.</Notice>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    rerender(
      <Notice tone="warning" live>
        The repository was not tagged.
      </Notice>,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("announces a success only when it answers an action", () => {
    const { rerender } = render(
      <Notice tone="success" title="Import successful">
        Two workflows imported.
      </Notice>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    rerender(
      <Notice tone="success" title="Import successful" live>
        Two workflows imported.
      </Notice>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Import successful");
  });

  it("dismisses from its close button", async () => {
    const onDismiss = vi.fn();
    render(
      <Notice tone="info" onDismiss={onDismiss}>
        Signed in.
      </Notice>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("FigureStrip", () => {
  it("renders labels, figures, units and meta", () => {
    render(
      <FigureStrip
        items={[
          { label: "Duration", value: "457", unit: "ms" },
          { label: "Failed", value: "1", tone: "error", meta: "of 2 nodes" },
        ]}
      />,
    );

    expect(screen.getByText("Duration")).toBeInTheDocument();
    expect(screen.getByText("457")).toBeInTheDocument();
    expect(screen.getByText("ms")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("of 2 nodes")).toBeInTheDocument();
  });
});

describe("ActionMenu", () => {
  it("closes on Escape and returns focus to its trigger", async () => {
    const user = userEvent.setup();
    render(
      <ActionMenu
        label="Report"
        text="Report"
        items={[{ label: "Export JUnit XML", onSelect: () => {} }]}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Report" });
    await user.click(trigger);
    expect(screen.getByRole("menu", { name: "Report" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("opens on click with its actions as menu items", async () => {
    const user = userEvent.setup();
    render(
      <ActionMenu
        label="More actions for run abc123"
        items={[
          { label: "Export JUnit XML", onSelect: () => {} },
          { label: "Export HTML report", onSelect: () => {} },
        ]}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "More actions for run abc123" }),
    );
    expect(
      screen.getByRole("menuitem", { name: "Export JUnit XML" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "Export HTML report" }),
    ).toBeInTheDocument();
  });

  it("calls onSelect, and leaves a disabled action inert", async () => {
    const onExport = vi.fn();
    const onDelete = vi.fn();
    const onUnavailable = vi.fn();
    const user = userEvent.setup();
    render(
      <ActionMenu
        label="More actions for run abc123"
        text="Report"
        variant="ghost"
        items={[
          { label: "Export JUnit XML", onSelect: onExport },
          {
            label: "Delete run…",
            intent: "error",
            separatorBefore: true,
            onSelect: onDelete,
          },
          { label: "Unavailable", onSelect: onUnavailable, disabled: true },
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "More actions for run abc123" }));
    await user.click(screen.getByRole("menuitem", { name: "Export JUnit XML" }));
    expect(onExport).toHaveBeenCalledTimes(1);

    await user.click(
      screen.getByRole("button", { name: "More actions for run abc123" }),
    );
    const unavailable = screen.getByRole("menuitem", { name: "Unavailable" });
    expect(unavailable).toHaveAttribute("aria-disabled", "true");
    await user.click(unavailable);
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it("marks a destructive action in the error colour", async () => {
    const user = userEvent.setup();
    render(
      <ActionMenu
        label="More actions for run abc123"
        items={[{ label: "Delete run…", intent: "error", onSelect: () => {} }]}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "More actions for run abc123" }),
    );
    expect(screen.getByRole("menuitem", { name: "Delete run…" })).toHaveClass(
      "text-status-error",
    );
  });
});
