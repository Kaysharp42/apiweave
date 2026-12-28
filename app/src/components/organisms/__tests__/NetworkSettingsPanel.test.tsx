import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NetworkSettingsPanel } from "../NetworkSettingsPanel";
import { network } from "../../../utils/apiweaveClient";
import type { NetworkSettingsState } from "@shared/types/NetworkSettingsState";

vi.mock("../../../utils/apiweaveClient", () => ({
  network: { get: vi.fn(), save: vi.fn(), chooseFile: vi.fn() },
}));

const stored: NetworkSettingsState = {
  settings: {
    proxyUrl: "http://proxy.corp:3128",
    proxyBypass: "localhost",
    proxyUsername: "alice",
    useSystemCa: true,
    caCertificateFiles: [],
    clientCertificates: [],
  },
  proxyPasswordSet: true,
  passphraseSet: [],
  problem: null,
};

describe("NetworkSettingsPanel", () => {
  beforeEach(() => {
    vi.mocked(network.get).mockResolvedValue(stored);
    vi.mocked(network.save).mockImplementation(async (update) => ({
      ...stored,
      settings: update.settings,
    }));
    vi.mocked(network.chooseFile).mockResolvedValue("/etc/corp-ca.pem");
  });

  it("keeps a stored password unless one is typed, and adds a CA chosen in the native picker", async () => {
    const user = userEvent.setup();
    render(<NetworkSettingsPanel />);

    expect(
      await screen.findByPlaceholderText("Saved — type to replace"),
    ).toHaveValue("");
    await user.click(
      screen.getByRole("button", { name: /Add CA certificate/ }),
    );
    expect(await screen.findByText("/etc/corp-ca.pem")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(network.save).toHaveBeenCalledWith({
      settings: { ...stored.settings, caCertificateFiles: ["/etc/corp-ca.pem"] },
      passphrases: {},
    });
  });

  it("sends a typed password and shows why a save was refused", async () => {
    vi.mocked(network.save).mockRejectedValueOnce(
      new Error("CA certificate /x.pem: cannot read /x.pem (ENOENT)"),
    );
    const user = userEvent.setup();
    render(<NetworkSettingsPanel />);

    await user.type(
      await screen.findByPlaceholderText("Saved — type to replace"),
      "hunter2",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(network.save).toHaveBeenCalledWith(
      expect.objectContaining({ proxyPassword: "hunter2" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "cannot read /x.pem",
    );
  });

  it("shows the proxy card with a spinner while the settings load", () => {
    vi.mocked(network.get).mockReturnValue(new Promise(() => undefined));
    render(<NetworkSettingsPanel />);

    expect(screen.getByRole("heading", { name: "Proxy" })).toBeInTheDocument();
    expect(screen.getByText("Reading network settings…")).toBeInTheDocument();
  });

  const offered = (features: string): void => {
    document.head.innerHTML = `<meta name="apiweave-offers" content="${features}">`;
  };
  afterEach(() => {
    document.head.innerHTML = "";
  });

  it.each([
    ["a browser elsewhere", "", { typed: false, picker: false, client: false }],
    ["a browser on the host's computer", "local-paths", { typed: true, picker: false, client: true }],
    ["the desktop app", "local-paths file-choice", { typed: false, picker: true, client: true }],
  ])("offers %s the ways to name a certificate that it has", async (_who, features, ways) => {
    offered(features);
    render(<NetworkSettingsPanel />);
    await screen.findByRole("button", { name: "Save" });

    expect(screen.queryByLabelText("CA certificate file (PEM)") !== null).toBe(ways.typed);
    expect(screen.queryByRole("button", { name: /Add CA certificate/ }) !== null).toBe(ways.picker);
    expect(screen.queryByRole("button", { name: "Add client certificate" }) !== null).toBe(ways.client);
  });

  it("takes typed paths, by Add, by Enter and still in the field on Save", async () => {
    offered("local-paths");
    const user = userEvent.setup();
    render(<NetworkSettingsPanel />);
    const field = await screen.findByLabelText("CA certificate file (PEM)");

    await user.type(field, "/etc/added.pem");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.type(field, "/etc/entered.pem{Enter}");
    expect(field).toHaveValue("");
    await user.type(field, "/etc/left.pem");
    await user.click(screen.getByRole("button", { name: "Add client certificate" }));
    await user.type(screen.getByLabelText("Certificate (PEM)"), "/etc/client.pem");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByRole("button", { name: /Choose/ })).not.toBeInTheDocument();
    expect(network.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          caCertificateFiles: ["/etc/added.pem", "/etc/entered.pem", "/etc/left.pem"],
          clientCertificates: [expect.objectContaining({ certFile: "/etc/client.pem" })],
        }),
      }),
    );
    expect(field).toHaveValue("");
  });
});
