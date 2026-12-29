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
import { appName } from "@shared/utils/appName";

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

interface RunningDetailsProps {
  readonly signInRequired: boolean;
  readonly url: string;
}

/** The address, why it looks the way it does, and the way in. */
function RunningDetails({ url, signInRequired }: RunningDetailsProps) {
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
          {signInRequired && (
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
          )}
        </div>
        <p className="max-w-[64ch] text-xs text-text-secondary">
          The address is new at each start, so a bookmark of it stops working.
        </p>
        {signInRequired ? (
          <>
            <p className="max-w-[64ch] text-xs text-text-secondary">
              If your browser cannot open this address, use Copy sign-in link and
              open it in Chrome, Firefox or Edge.
            </p>
            <p className="max-w-[64ch] text-xs text-text-secondary">
              Paste the private sign-in link into another browser’s address bar
              on this computer. It works once and expires in 1 minute.
            </p>
            <p className="max-w-[64ch] text-xs text-text-secondary">
              A browser stays signed in until you quit {appName()} or turn the web
              interface off, at most 30 days. Anyone using that profile can do everything you can
              here, including starting agents and pushing to git.
            </p>
          </>
        ) : (
          <Notice tone="warning" title="Sign-in is off">
            Open the address directly in any browser on this computer. Local
            programs can also access {appName()} and run commands.
          </Notice>
        )}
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
  const [confirmingAccess, setConfirmingAccess] = useState(false);

  useEffect(() => {
    if (!available) return;
    webInterface
      .getStatus()
      .then(setStatus, (cause: unknown) => setError(message(cause)));
  }, [available]);

  const update = (change: Promise<WebInterfaceStatus>): void => {
    setBusy(true);
    setError(null);
    change
      .then(setStatus, (cause: unknown) => setError(message(cause)))
      .finally(() => setBusy(false));
  };

  /** Turning it off from a browser closes the connection the answer would come over. */
  const disconnect = (): void => {
    setBusy(true);
    webInterface
      .setEnabled(false)
      .catch(() => undefined)
      .finally(() => setStatus({ enabled: false, signInRequired: true, url: null }));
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
          `${appName()} must be running. Turning this off signs out every browser.`
        }
        checked={status?.url != null}
        disabled={status === null || busy}
        onChange={(enabled) => {
          if (!enabled && isWebInterface()) setConfirmingOff(true);
          else update(webInterface.setEnabled(enabled));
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
        <>
          {!isWebInterface() && (
            <SwitchRow
              title="Require sign-in"
              description={`Turning this back on disconnects browsers that skipped sign-in. Sign-in is required again when you quit ${appName()} or stop the web interface.`}
              checked={status.signInRequired}
              disabled={busy}
              onChange={(required) => {
                if (required) update(webInterface.setSignInRequired(true));
                else setConfirmingAccess(true);
              }}
            />
          )}
          <ConfirmDialog
            open={confirmingAccess}
            onClose={() => setConfirmingAccess(false)}
            onConfirm={() => update(webInterface.setSignInRequired(false))}
            intent="warning"
            title="Allow access without sign-in?"
            message="Browsers and programs on this computer, including those of other users on Windows and macOS, can run workflows with your secrets, push to Git and run commands as you. Only continue on a trusted computer."
            confirmLabel="Allow without sign-in"
          />
          <RunningDetails url={status.url} signInRequired={status.signInRequired} />
        </>
      )}
    </Card>
  );
}
