import { useEffect, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { Input } from "../atoms/Input";
import { Card } from "../molecules/Card";
import { SettingsLoadingCard } from "./SettingsLoadingCard";
import { FormField } from "../molecules/FormField";
import { ListRow } from "../molecules/ListRow";
import { Notice } from "../molecules/Notice";
import { RowList } from "../molecules/RowList";
import { SwitchRow } from "../molecules/SwitchRow";
import { network } from "../../utils/apiweaveClient";
import type { ClientCertificateSetting } from "@shared/types/ClientCertificateSetting";
import type { NetworkSettings } from "@shared/types/NetworkSettings";
import type { NetworkSettingsState } from "@shared/types/NetworkSettingsState";
import { offers } from "../../utils/offers";

const MUTUAL_TLS_SENTENCE =
  "Presented to servers that ask for one (mutual TLS). The first entry whose host matches the request is used.";

const TYPED_PATH_HINT = "The full path of the file on this computer.";

/** The CA file list's field where no picker can fill it. */
function TypedCaFile({ onAdd }: { readonly onAdd: (path: string) => void }) {
  const [value, setValue] = useState("");
  if (!offers("certificates") || offers("file-choice")) return null;
  return (
    <div className="py-4">
      <FormField label="CA certificate file (PEM)" hint={TYPED_PATH_HINT}>
        <div className="flex items-center gap-2">
          <Input value={value} onChange={(event) => setValue(event.target.value)} className="font-mono" />
          <Button
            size="sm"
            variant="secondary"
            disabled={value.trim() === ""}
            onClick={() => {
              onAdd(value.trim());
              setValue("");
            }}
          >
            Add
          </Button>
        </div>
      </FormField>
    </div>
  );
}

interface FileChooserProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (path: string) => void;
}

/**
 * A file path chosen in the native picker: main reads it, the renderer only ever
 * holds the path. Without a picker it is typed, on the computer that reads it.
 */
function FileChooser({ label, value, onChange }: FileChooserProps) {
  const choose = (): void => {
    void network.chooseFile().then((path) => {
      if (path !== null) onChange(path);
    });
  };
  if (!offers("file-choice")) {
    return (
      <FormField label={label} hint={TYPED_PATH_HINT}>
        <Input value={value} onChange={(event) => onChange(event.target.value)} className="font-mono" />
      </FormField>
    );
  }
  return (
    <FormField label={label}>
      <div className="flex items-center gap-2">
        <span
          className="min-w-0 flex-1 truncate font-mono text-xs text-text-secondary"
          title={value}
        >
          {value || "None"}
        </span>
        <Button size="sm" variant="secondary" onClick={choose}>
          Choose…
        </Button>
        {value && (
          <IconButton
            size="sm"
            tooltip={`Clear ${label.toLowerCase()}`}
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => onChange("")}
          >
            <X className="h-3.5 w-3.5" />
          </IconButton>
        )}
      </div>
    </FormField>
  );
}

/**
 * Settings > Network: the proxy, trusted CAs and client certificates every
 * request uses. Saved through a privileged bridge main validates against the
 * files themselves; credentials are write-only — the state only says whether
 * one is stored.
 */
export function NetworkSettingsPanel() {
  const [state, setState] = useState<NetworkSettingsState | null>(null);
  const [draft, setDraft] = useState<NetworkSettings | null>(null);
  const [proxyPassword, setProxyPassword] = useState("");
  const [passphrases, setPassphrases] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = (next: NetworkSettingsState): void => {
    setState(next);
    setDraft(next.settings);
    setProxyPassword("");
    setPassphrases({});
  };

  useEffect(() => {
    void network
      .get()
      .then(load, (cause: unknown) =>
        setError(cause instanceof Error ? cause.message : String(cause)),
      );
  }, []);

  if (draft === null || state === null) {
    return (
      <SettingsLoadingCard
        title="Proxy"
        label="Reading network settings…"
        error={error}
      />
    );
  }

  const update = (patch: Partial<NetworkSettings>): void =>
    setDraft({ ...draft, ...patch });
  const addCaFile = (path: string): void => {
    if (!draft.caCertificateFiles.includes(path)) {
      update({ caCertificateFiles: [...draft.caCertificateFiles, path] });
    }
  };
  const updateCertificate = (
    id: string,
    patch: Partial<ClientCertificateSetting>,
  ): void =>
    update({
      clientCertificates: draft.clientCertificates.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry,
      ),
    });

  const save = (): void => {
    setSaving(true);
    setError(null);
    void network
      .save({
        settings: draft,
        ...(proxyPassword ? { proxyPassword } : {}),
        passphrases: Object.fromEntries(
          Object.entries(passphrases).filter(([, value]) => value !== ""),
        ),
      })
      .then((next) => {
        load(next);
        toast.success("Network settings saved");
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setSaving(false));
  };

  const problem = error ?? state.problem;

  return (
    <div className="space-y-4">
      <Card title="Proxy">
        <div className="grid gap-4 md:grid-cols-2">
          <FormField
            label="Proxy URL"
            hint="Every request goes through it. Leave empty to connect directly."
            className="md:col-span-2"
          >
            <Input
              value={draft.proxyUrl}
              onChange={(event) => update({ proxyUrl: event.target.value })}
              placeholder="http://proxy.example.com:8080"
              className="font-mono"
            />
          </FormField>
          <FormField
            label="Bypass the proxy for"
            hint="Comma-separated hosts, NO_PROXY syntax: .example.com covers its subdomains."
            className="md:col-span-2"
          >
            <Input
              value={draft.proxyBypass}
              onChange={(event) => update({ proxyBypass: event.target.value })}
              className="font-mono"
            />
          </FormField>
          <FormField label="Username">
            <Input
              value={draft.proxyUsername}
              onChange={(event) =>
                update({ proxyUsername: event.target.value })
              }
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="Password"
            hint="Stored encrypted; removed with the username."
          >
            <Input
              type="password"
              value={proxyPassword}
              onChange={(event) => setProxyPassword(event.target.value)}
              placeholder={
                state.proxyPasswordSet ? "Saved — type to replace" : ""
              }
              autoComplete="new-password"
            />
          </FormField>
        </div>
      </Card>

      <Card
        title="Certificate authorities"
        flush
        footer={
          offers("file-choice") && <Button
            size="sm"
            variant="secondary"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => {
              void network.chooseFile().then((path) => {
                if (path !== null) addCaFile(path);
              });
            }}
          >
            Add CA certificate (PEM)…
          </Button>
        }
      >
        <div className="divide-y divide-border">
          <SwitchRow
            title="Trust the operating system's certificates"
            description="Accept servers signed by a CA installed in the system store, such as a corporate root, in addition to the CAs APIWeave ships with."
            checked={draft.useSystemCa}
            onChange={(next) => update({ useSystemCa: next })}
          />

          <TypedCaFile onAdd={addCaFile} />

          {draft.caCertificateFiles.length > 0 && (
            <RowList>
              {draft.caCertificateFiles.map((file) => (
                <ListRow
                  key={file}
                  mono
                  title={<span title={file}>{file}</span>}
                  actions={
                    <IconButton
                      size="sm"
                      tooltip={`Remove ${file}`}
                      onClick={() =>
                        update({
                          caCertificateFiles: draft.caCertificateFiles.filter(
                            (other) => other !== file,
                          ),
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </IconButton>
                  }
                />
              ))}
            </RowList>
          )}
        </div>
      </Card>

      {/* A certificate is named by its file, so where none can be named there is none to set. */}
      {offers("certificates") && <Card
        title="Client certificates"
        description={MUTUAL_TLS_SENTENCE}
        footer={
          <Button
            size="sm"
            variant="secondary"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={() =>
              update({
                clientCertificates: [
                  ...draft.clientCertificates,
                  {
                    id: crypto.randomUUID(),
                    host: "",
                    certFile: "",
                    keyFile: "",
                    pfxFile: "",
                  },
                ],
              })
            }
          >
            Add client certificate
          </Button>
        }
      >
        <div className="divide-y divide-border">
          {draft.clientCertificates.map((entry) => (
            <div
              key={entry.id}
              className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-2"
            >
              <FormField
                label="Host"
                hint="api.example.com, *.example.com, optionally with :port."
              >
                <Input
                  value={entry.host}
                  onChange={(event) =>
                    updateCertificate(entry.id, { host: event.target.value })
                  }
                  className="font-mono"
                />
              </FormField>
              <FormField
                label="Passphrase"
                hint="For an encrypted key or a PFX. Stored encrypted."
              >
                <Input
                  type="password"
                  value={passphrases[entry.id] ?? ""}
                  onChange={(event) =>
                    setPassphrases({
                      ...passphrases,
                      [entry.id]: event.target.value,
                    })
                  }
                  placeholder={
                    state.passphraseSet.includes(entry.id)
                      ? "Saved — type to replace"
                      : ""
                  }
                  autoComplete="new-password"
                />
              </FormField>
              <FileChooser
                label="Certificate (PEM)"
                value={entry.certFile}
                onChange={(certFile) =>
                  updateCertificate(entry.id, { certFile })
                }
              />
              <FileChooser
                label="Key (PEM)"
                value={entry.keyFile}
                onChange={(keyFile) => updateCertificate(entry.id, { keyFile })}
              />
              <FileChooser
                label="Or PFX / PKCS#12"
                value={entry.pfxFile}
                onChange={(pfxFile) => updateCertificate(entry.id, { pfxFile })}
              />
              <div className="flex items-end justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  intent="error"
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() =>
                    update({
                      clientCertificates: draft.clientCertificates.filter(
                        (other) => other.id !== entry.id,
                      ),
                    })
                  }
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>}

      {problem && <Notice tone="error">{problem}</Notice>}

      <div className="flex justify-end">
        <Button variant="primary" loading={saving} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
}
