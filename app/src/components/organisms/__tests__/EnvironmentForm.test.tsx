import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EnvironmentForm } from "../EnvironmentForm";
import type { ScopedEnvironment } from "../../../types/ScopedEnvironment";
import { downloadTextFile } from "../../../utils/downloadFile";

/**
 * The base-environment picker's option set is computed by
 * `getValidBaseEnvironmentOptions`, which has its own unit tests. What those
 * can't catch is a wiring mistake between the util and the form — the wrong
 * argument order, a stale `form.baseEnvironmentId`, or a submit that drops the
 * field. These tests render the real form and assert the option menu.
 */

// The form always mounts SecretsPanel (closed unless asked for). It reaches
// IPC, and nothing under test here goes near secrets.
vi.mock("../../SecretsPanel", () => ({ default: () => null }));
vi.mock("../../../utils/downloadFile", () => ({ downloadTextFile: vi.fn() }));

function env(overrides: Partial<ScopedEnvironment> = {}): ScopedEnvironment {
  return {
    environmentId: "env-dev",
    name: "Development",
    variables: {},
    scopeType: "workspace",
    scopeId: "ws-1",
    isDefault: false,
    allowedWorkspaceIds: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const dev = env();
const staging = env({ environmentId: "env-staging", name: "Staging" });
const prod = env({ environmentId: "env-prod", name: "Production" });

function renderForm(props: {
  environment?: ScopedEnvironment;
  availableEnvironments: ScopedEnvironment[];
}) {
  const onSubmit = vi.fn();
  render(
    <EnvironmentForm
      {...(props.environment ? { environment: props.environment } : {})}
      availableEnvironments={props.availableEnvironments}
      onSubmit={onSubmit}
      onCancel={vi.fn()}
    />,
  );
  return { onSubmit };
}

/** The trigger is named "{label}: {selection}", like every ButtonSelect. */
function baseTrigger(): HTMLElement {
  return screen.getByRole("button", { name: /^Base environment:/ });
}

async function openOptions(): Promise<string[]> {
  await userEvent.click(baseTrigger());
  return screen.getAllByRole("option").map((option) => option.textContent ?? "");
}

async function pickBase(label: string): Promise<void> {
  await userEvent.click(baseTrigger());
  await userEvent.click(screen.getByRole("option", { name: label }));
}

describe("EnvironmentForm — base environment picker", () => {
  it("offers the workspace's other environments and never itself", async () => {
    renderForm({
      environment: staging,
      availableEnvironments: [dev, staging, prod],
    });

    expect(await openOptions()).toEqual(["None", "Development", "Production"]);
  });

  it("excludes an environment whose base chain already reaches this one", async () => {
    // Production extends Staging, so offering it to Staging would close a cycle.
    renderForm({
      environment: staging,
      availableEnvironments: [
        dev,
        staging,
        env({ ...prod, baseEnvironmentId: "env-staging" }),
      ],
    });

    expect(await openOptions()).toEqual(["None", "Development"]);
  });

  it("offers every environment in create mode, where there is no self to exclude", async () => {
    renderForm({ availableEnvironments: [dev, staging, prod] });

    expect(await openOptions()).toEqual([
      "None",
      "Development",
      "Staging",
      "Production",
    ]);
    expect(baseTrigger()).toHaveAccessibleName("Base environment: None");
  });

  it("preselects the saved base and submits the id the user picks", async () => {
    const { onSubmit } = renderForm({
      environment: env({ ...staging, baseEnvironmentId: "env-dev" }),
      availableEnvironments: [dev, staging, prod],
    });

    expect(baseTrigger()).toHaveAccessibleName("Base environment: Development");

    await pickBase("Production");
    await userEvent.click(screen.getByText("Save changes"));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ baseEnvironmentId: "env-prod" }),
    );
  });

  it("submits null when the base is cleared back to None", async () => {
    const { onSubmit } = renderForm({
      environment: env({ ...staging, baseEnvironmentId: "env-dev" }),
      availableEnvironments: [dev, staging, prod],
    });

    await pickBase("None");
    await userEvent.click(screen.getByText("Save changes"));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ baseEnvironmentId: null }),
    );
  });

  it("previews inherited variables by source, marking the ones overridden locally", () => {
    renderForm({
      environment: env({
        ...staging,
        baseEnvironmentId: "env-dev",
        variables: { host: "staging.local" },
      }),
      availableEnvironments: [
        env({ ...dev, variables: { host: "dev.local", region: "eu" } }),
        staging,
        prod,
      ],
    });

    expect(screen.getByText("Inherited variables")).toBeInTheDocument();
    expect(screen.getByText("from Development")).toBeInTheDocument();
    expect(screen.getByText("dev.local")).toBeInTheDocument();
    expect(screen.getByText("eu")).toBeInTheDocument();
    // `host` is set on this environment too, so the inherited row is marked.
    expect(screen.getByText("overridden below")).toBeInTheDocument();
  });

  it("shows no inherited section when there is no base", () => {
    renderForm({
      environment: staging,
      availableEnvironments: [dev, staging, prod],
    });

    expect(
      screen.queryByText("Inherited variables"),
    ).not.toBeInTheDocument();
  });
});

describe("EnvironmentForm — editing a variable", () => {
  it("double-clicking a variable row opens it for editing and Save applies the change", async () => {
    const { onSubmit } = renderForm({
      environment: env({ ...dev, variables: { EMAIL: "old@kyra.local" } }),
      availableEnvironments: [dev],
    });

    await userEvent.dblClick(screen.getByText("EMAIL"));
    const valueInput = screen.getByPlaceholderText("Edit value");
    await userEvent.clear(valueInput);
    await userEvent.type(valueInput, "new@kyra.local");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByText("new@kyra.local")).toBeInTheDocument();

    await userEvent.click(screen.getByText("Save changes"));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ variables: { EMAIL: "new@kyra.local" } }),
    );
  });

  it("the pencil button also opens edit mode, and renaming the key replaces it", async () => {
    renderForm({
      environment: env({ ...dev, variables: { EMAIL: "a@kyra.local" } }),
      availableEnvironments: [dev],
    });

    await userEvent.click(screen.getByRole("button", { name: "Edit variable" }));
    const keyInput = screen.getByPlaceholderText("Edit variable name");
    await userEvent.clear(keyInput);
    await userEvent.type(keyInput, "EMAIL_ADDRESS");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByText("EMAIL_ADDRESS")).toBeInTheDocument();
    expect(screen.queryByText("EMAIL")).not.toBeInTheDocument();
  });

  it("Escape cancels the edit without changing the variable", async () => {
    renderForm({
      environment: env({ ...dev, variables: { EMAIL: "a@kyra.local" } }),
      availableEnvironments: [dev],
    });

    await userEvent.dblClick(screen.getByText("EMAIL"));
    const valueInput = screen.getByPlaceholderText("Edit value");
    await userEvent.type(valueInput, "garbage");
    await userEvent.keyboard("{Escape}");

    expect(screen.getByText("a@kyra.local")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Edit value")).not.toBeInTheDocument();
  });
});

describe("EnvironmentForm .env export", () => {
  it("downloads the form's plain variables as dotenv text", async () => {
    const user = userEvent.setup();
    renderForm({
      environment: env({ variables: { BASE_URL: "https://dev.test", GREETING: "hello world" } }),
      availableEnvironments: [],
    });

    await user.click(screen.getByRole("button", { name: /Export \.env/ }));

    expect(downloadTextFile).toHaveBeenCalledWith(
      "Development.env",
      'BASE_URL=https://dev.test\nGREETING="hello world"\n',
      "text/plain",
    );
  });
});
