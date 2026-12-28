import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Modal } from "../molecules/Modal";
import { Button } from "../atoms/Button";
import { useAppInfo } from "../../hooks/useAppInfo";
import { diagnosticsText } from "../../utils/aboutInfo";
import useAboutStore from "../../stores/AboutStore";
import { AboutContent } from "./AboutContent";
import { appName } from "@shared/utils/appName";

type Copied = "diagnostics" | "path" | null;

/**
 * About APIWeave — the one place the app describes itself: versions, platform,
 * data folder and where its source and docs live. Opened by the sidebar
 * footer's version entry or the command palette, mounted once by the shell.
 * The content itself lives in `AboutContent`, which Settings › About shares.
 */
export function AboutDialog() {
  const { isOpen, close } = useAboutStore(
    useShallow((state) => ({ isOpen: state.isOpen, close: state.close })),
  );
  const { info, loadError } = useAppInfo(isOpen);
  const [copied, setCopied] = useState<Copied>(null);

  // A reopened dialog starts with no stale tick on either copy button.
  useEffect(() => {
    if (isOpen) setCopied(null);
  }, [isOpen]);

  const copy = (text: string, kind: Exclude<Copied, null>) => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => setCopied(kind))
      .catch(() => undefined);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title={`About ${appName()}`}
      size="md"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={close}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={info === null}
            onClick={() => {
              if (info !== null) copy(diagnosticsText(info), "diagnostics");
            }}
          >
            {copied === "diagnostics" ? "Copied" : "Copy diagnostics"}
          </Button>
        </>
      }
    >
      <div className="p-5">
        <AboutContent
          info={info}
          loadError={loadError}
          copied={copied}
          onCopy={copy}
        />
      </div>
    </Modal>
  );
}
