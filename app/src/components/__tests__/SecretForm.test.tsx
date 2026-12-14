import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SecretForm } from "../SecretForm";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockPublicKey = vi.fn();
const mockStoreSecret = vi.fn();
const sealed = new Uint8Array([1, 2, 3]);

vi.mock("../../hooks/useSecretValues", () => ({
  fetchScopedPublicKey: (...args: unknown[]) => mockPublicKey(...args),
  postScopedEncryptedSecret: (...args: unknown[]) => mockStoreSecret(...args),
}));

vi.mock("../../utils/encryptSecretValue", () => ({
  encryptSecretValue: vi.fn(() => Promise.resolve(sealed)),
}));

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("SecretForm", () => {
  const mockOnCreated = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockPublicKey.mockResolvedValue({
      keyId: "key-1",
      publicKey: "dGVzdC1wdWJsaWMta2V5",
      algorithm: "libsodium-sealed-box",
    });
    mockStoreSecret.mockResolvedValue({ secretId: "sec-1" });
  });

  function renderForm(
    props: Partial<React.ComponentProps<typeof SecretForm>> = {},
  ) {
    return render(
      <SecretForm
        scopeType="workspace"
        scopeId="ws-1"
        onCreated={mockOnCreated}
        {...props}
      />,
    );
  }

  it("renders secret name and value fields", () => {
    renderForm();
    expect(screen.getByText("Secret name")).toBeInTheDocument();
    expect(screen.getByText("Secret value")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("API_TOKEN")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText("Enter secret value"),
    ).toBeInTheDocument();
  });

  it('renders "Add secret" button in create mode', () => {
    renderForm();
    expect(screen.getByText("Add secret")).toBeInTheDocument();
  });

  it('renders "Update secret" button in update mode', () => {
    renderForm({ existingSecretId: "secret-1" });
    expect(screen.getByText("Update secret")).toBeInTheDocument();
  });

  it("shows validation error when name is empty", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByText("Add secret"));

    await waitFor(() => {
      expect(screen.getByText("Secret name is required")).toBeInTheDocument();
    });
  });

  it("shows validation error when name has invalid characters", async () => {
    const user = userEvent.setup();
    renderForm();

    const nameInput = screen.getByPlaceholderText("API_TOKEN");
    await user.type(nameInput, "invalid-name");

    const valueInput = screen.getByPlaceholderText("Enter secret value");
    await user.type(valueInput, "some-value");

    await user.click(screen.getByText("Add secret"));

    await waitFor(() => {
      expect(screen.getByText(/cannot contain/i)).toBeInTheDocument();
    });
  });

  it("shows validation error when value is empty", async () => {
    const user = userEvent.setup();
    renderForm();

    const nameInput = screen.getByPlaceholderText("API_TOKEN");
    await user.type(nameInput, "MY_SECRET");

    await user.click(screen.getByText("Add secret"));

    await waitFor(() => {
      expect(screen.getByText("Secret value is required")).toBeInTheDocument();
    });
  });

  it("fetches public key, encrypts, and stores only the sealed bytes on valid submit", async () => {
    const user = userEvent.setup();

    renderForm();

    await user.type(screen.getByPlaceholderText("API_TOKEN"), "MY_SECRET");
    await user.type(
      screen.getByPlaceholderText("Enter secret value"),
      "super-secret-value",
    );
    await user.click(screen.getByText("Add secret"));

    await waitFor(() => {
      expect(mockOnCreated).toHaveBeenCalled();
    });
    expect(mockPublicKey).toHaveBeenCalledWith("workspace", "ws-1", undefined);
    expect(mockStoreSecret).toHaveBeenCalledWith({
      scopeType: "workspace",
      scopeId: "ws-1",
      name: "MY_SECRET",
      sealed,
      keyId: "key-1",
    });
  });

  it("authorizes an environment scope against its workspace", async () => {
    const user = userEvent.setup();

    renderForm({ scopeType: "environment", scopeId: "env-1", workspaceId: "ws-1" });

    await user.type(screen.getByPlaceholderText("API_TOKEN"), "MY_SECRET");
    await user.type(screen.getByPlaceholderText("Enter secret value"), "v");
    await user.click(screen.getByText("Add secret"));

    await waitFor(() => expect(mockOnCreated).toHaveBeenCalled());
    expect(mockPublicKey).toHaveBeenCalledWith("environment", "env-1", "ws-1");
    expect(mockStoreSecret).toHaveBeenCalledWith(
      expect.objectContaining({ scopeType: "environment", scopeId: "env-1", workspaceId: "ws-1" }),
    );
  });

  it("refuses a name the scope already holds", async () => {
    const user = userEvent.setup();

    renderForm({ existingNames: ["MY_SECRET"] });

    await user.type(screen.getByPlaceholderText("API_TOKEN"), "MY_SECRET");
    await user.type(screen.getByPlaceholderText("Enter secret value"), "v");
    await user.click(screen.getByText("Add secret"));

    expect(await screen.findByText(/already exists here/)).toBeInTheDocument();
    expect(mockStoreSecret).not.toHaveBeenCalled();
  });

  it("CRITICAL: secret value is NOT in DOM after successful save", async () => {
    const user = userEvent.setup();
    const secretPlaintext = "ultra-secret-value-xyz-789";

    renderForm();

    await user.type(screen.getByPlaceholderText("API_TOKEN"), "MY_SECRET");
    await user.type(
      screen.getByPlaceholderText("Enter secret value"),
      secretPlaintext,
    );
    await user.click(screen.getByText("Add secret"));

    await waitFor(() => {
      expect(mockOnCreated).toHaveBeenCalled();
    });

    // The plaintext must NOT appear anywhere in the DOM
    expect(document.body.innerHTML).not.toContain(secretPlaintext);

    // The password input value should be cleared
    const valueInput = screen.getByPlaceholderText(
      "Enter secret value",
    ) as HTMLInputElement;
    expect(valueInput.value).toBe("");
  });

  it("shows error message when API call fails", async () => {
    const user = userEvent.setup();
    mockPublicKey.mockRejectedValueOnce(new Error("Network error"));

    renderForm();

    await user.type(screen.getByPlaceholderText("API_TOKEN"), "MY_SECRET");
    await user.type(
      screen.getByPlaceholderText("Enter secret value"),
      "some-value",
    );
    await user.click(screen.getByText("Add secret"));

    await waitFor(() => {
      expect(screen.getByText(/Network error/)).toBeInTheDocument();
    });
  });

  it("disables inputs while submitting", async () => {
    const user = userEvent.setup();
    // Make the API call hang
    mockPublicKey.mockReturnValue(new Promise(() => {}));

    renderForm();

    await user.type(screen.getByPlaceholderText("API_TOKEN"), "MY_SECRET");
    await user.type(
      screen.getByPlaceholderText("Enter secret value"),
      "some-value",
    );
    await user.click(screen.getByText("Add secret"));

    await waitFor(() => {
      expect(screen.getByPlaceholderText("API_TOKEN")).toBeDisabled();
      expect(screen.getByPlaceholderText("Enter secret value")).toBeDisabled();
    });
  });
});
