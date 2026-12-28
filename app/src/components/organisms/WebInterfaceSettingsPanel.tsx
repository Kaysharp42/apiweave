import { useEffect, useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import type { WebInterfaceStatus } from "@shared/types/WebInterfaceStatus";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { Card } from "../molecules/Card";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { KeyValueList } from "../molecules/KeyValueList";
import { Notice } from "../molecules/Notice";
import { SwitchRow } from "../molecules/SwitchRow";
import { webInterface } from "../../utils/apiweaveClient";
import { isWebInterface } from "../../utils/isWebInterface";

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

interface RunningDetailsProps {
  readonly url: string;
  readonly previousUrl: string | null;
}

/** The address, why it looks the way it does, and the way in. */
function RunningDetails({ url, previousUrl }: RunningDetailsProps) {
  const copyAddress = (): void => {
    void navigator.clipboard?.writeText(url).catch(() => undefined);
  };

  return (
    <div className="space-y-3 border-t border-border pt-1 pb-3">
      <KeyValueList
        items={[
          {
            label: "Address",
            value: url,
            mono: true,
            action: (
              <IconButton
                tooltip="Copy address"
                size="xs"
                variant="ghost"
                onClick={copyAddress}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              </IconButton>
            ),
          },
        ]}
      />
      <div className="space-y-3 px-4">
        {previousUrl !== null && (
          <Notice tone="warning" title="The address changed">
            It was {previousUrl}. Every browser was signed out. Sign in again below.
          </Notice>
        )}
        {new URL(url).port !== "" && (
          <p className="max-w-[64ch] text-xs text-text-secondary">
            The address includes a port because port 80 is not available on this
            computer.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            icon={<ExternalLink className="h-3.5 w-3.5" />}
            onClick={() => {
              webInterface.openInBrowser().catch((cause: unknown) => {
                toast.error(`Could not open the browser — ${message(cause)}`);
              });
            }}
          >
            Open in browser
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<Copy className="h-3.5 w-3.5" />}
            onClick={() => {
              webInterface.copySignInLink().then(
                () => toast.success("Sign-in link copied. Paste it within 1 minute."),
                (cause: unknown) => toast.error(`Could not copy the sign-in link — ${message(cause)}`),
              );
            }}
          >
            Copy sign-in link
          </Button>
        </div>
        <p className="max-w-[64ch] text-xs text-text-secondary">
          To sign in to another browser or profile on this computer, paste the
          link into its address bar. It works once and expires in 1 minute.
          Keep it private.
        </p>
        <p className="max-w-[64ch] text-xs text-text-secondary">
          Each browser stays signed in for 30 days. Anyone using that profile can
          do everything you can here, including starting agents and pushing to
          git. In Safari it needs macOS 26 or later.
        </p>
      </div>
    </div>
  );
}

/** Settings › Web interface: the switch, the address and sign-in options. */
export function WebInterfaceSettingsPanel() {
  const available = webInterface.isAvailable();
  const [status, setStatus] = useState<WebInterfaceStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingOff, setConfirmingOff] = useState(false);

  useEffect(() => {
    if (!available) return;
    webInterface
      .getStatus()
      .then(setStatus, (cause: unknown) => setError(message(cause)));
  }, [available]);

  const setEnabled = (enabled: boolean): void => {
    setBusy(true);
    setError(null);
    webInterface
      .setEnabled(enabled)
      .then(setStatus, (cause: unknown) => setError(message(cause)))
      .finally(() => setBusy(false));
  };

  /** Turning it off from a browser closes the connection the answer would come over. */
  const disconnect = (): void => {
    setBusy(true);
    webInterface
      .setEnabled(false)
      .catch(() => undefined)
      .finally(() => setStatus({ enabled: false, url: null, previousUrl: null }));
  };

  return (
    <Card title="Browser access" flush>
      <ConfirmDialog
        open={confirmingOff}
        onClose={() => setConfirmingOff(false)}
        onConfirm={disconnect}
        intent="warning"
        title="Turn off the web interface?"
        message="This page stops working and every browser is signed out. You can turn it on again only in the desktop app."
        confirmLabel="Turn off"
      />
      <SwitchRow
        title="Enable the web interface"
        description={
          "Opens this same app in your browser, from this computer only. " +
          "APIWeave must be running. Turning this off signs out every browser."
        }
        checked={status?.url != null}
        disabled={status === null || busy}
        onChange={(enabled) => {
          if (!enabled && isWebInterface()) setConfirmingOff(true);
          else setEnabled(enabled);
        }}
      />
      {!available && (
        <div className="px-4 pb-3">
          <Notice tone="warning">
            These settings are only available in the desktop app.
          </Notice>
        </div>
      )}
      {error !== null && (
        <div className="px-4 pb-3">
          <Notice tone="error" title="The web interface could not be changed">
            {error}
          </Notice>
        </div>
      )}
      {status?.enabled === true && status.url === null && (
        <div className="px-4 pb-3">
          <Notice tone="error">
            The web interface is on but could not start. Turn it on again to
            retry.
          </Notice>
        </div>
      )}
      {status !== null && status.url !== null && (
        <RunningDetails url={status.url} previousUrl={status.previousUrl} />
      )}
    </Card>
  );
}
