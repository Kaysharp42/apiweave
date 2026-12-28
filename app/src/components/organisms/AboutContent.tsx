import type { ReactNode } from "react";
import { BookOpen, Check, Copy, FolderOpen } from "lucide-react";
import type { AppInfo } from "@shared/types/AppInfo";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { apiweave } from "../../utils/apiweaveClient";
import { interfaceVersion, isBranded, isHostInfo, platformLabel } from "../../utils/aboutInfo";
import {
  ABOUT_DOCS_URL,
  ABOUT_LICENCE,
  ABOUT_LICENCE_URL,
  ABOUT_REPO_URL,
  builtOn,
} from "../../constants/AboutLinks";
import type { AboutContentProps } from "../../types";
import { offers } from "../../utils/offers";
import { appName } from "@shared/utils/appName";

const LINK_CLASS =
  "inline-flex items-center gap-1.5 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--aw-primary)";

const SECTION_LABEL_CLASS =
  "text-xs font-semibold text-text-secondary";

/** lucide dropped brand marks; this is the GitHub logo at the links' icon size. */
function GithubMark() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className="h-4 w-4"
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

function InfoRow({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex gap-4">
      <dt className="w-30 shrink-0 text-text-secondary">
        {label}
      </dt>
      <dd className="min-w-0 flex-1 break-words font-mono text-xs text-text-primary">
        {children}
      </dd>
    </div>
  );
}

function AboutHeader({
  version,
  showIdentity,
}: {
  readonly version: string | null;
  readonly showIdentity: boolean;
}) {
  return (
    <div className="flex items-center gap-4">
      {showIdentity && (
        <img
          src="/apiweave.svg"
          alt=""
          className="h-12 w-12 rounded-(--aw-radius-md) object-cover"
        />
      )}
      <div className="min-w-0">
        {showIdentity && (
          <p className="text-heading font-semibold tracking-[-0.01em] text-text-primary">
            {appName()}
          </p>
        )}
        <p className="text-xs text-text-secondary">
          {version === null ? "…" : `v${version}`} · local-first API workflows
        </p>
      </div>
    </div>
  );
}

/**
 * The version rows and the data folder with its two actions. The path is read
 * from `info`, so this only ever mounts once the read has succeeded.
 */
function AboutDetails({
  info,
  copied,
  onCopy,
}: {
  readonly info: AppInfo;
  readonly copied: AboutContentProps["copied"];
  readonly onCopy: AboutContentProps["onCopy"];
}) {
  return (
    <>
      <dl className="space-y-1.5">
        {isHostInfo(info) ? (
          !isBranded() && <InfoRow label="Host version">{info.version}</InfoRow>
        ) : (
          <>
            <InfoRow label="Electron">{info.electron}</InfoRow>
            <InfoRow label="Chromium">{info.chromium}</InfoRow>
          </>
        )}
        <InfoRow label="Node">{info.node}</InfoRow>
        <InfoRow label="Platform">{platformLabel(info)}</InfoRow>
        {!isBranded() && <InfoRow label="Licence">{ABOUT_LICENCE}</InfoRow>}
      </dl>

      <div>
        <p className={SECTION_LABEL_CLASS}>Data folder</p>
        <div className="mt-1 flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-(--aw-radius-md) bg-well px-2 py-1 font-mono text-xs text-text-primary shadow-inset">
            {info.dataFolder}
          </code>
          {offers("folder-window") && (
            <Button
              variant="secondary"
              size="xs"
              icon={<FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => {
                void apiweave.app.revealDataFolder().catch(() => undefined);
              }}
            >
              Reveal
            </Button>
          )}
          <Button
            variant="secondary"
            size="xs"
            icon={
              copied === "path" ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )
            }
            aria-label="Copy data folder path"
            onClick={() => onCopy(info.dataFolder, "path")}
          >
            {copied === "path" ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>
    </>
  );
}

/** What the body shows while the details are loading, failed, or ready. */
function AboutBody({
  info,
  loadError,
  copied,
  onCopy,
}: AboutContentProps) {
  if (loadError !== null) {
    return (
      <p role="alert" className="text-status-error">
        {loadError}
      </p>
    );
  }
  if (info === null) {
    return (
      <div className="flex items-center gap-2 text-text-secondary">
        <Spinner size="sm" />
        <span>Reading app details…</span>
      </div>
    );
  }
  return <AboutDetails info={info} copied={copied} onCopy={onCopy} />;
}

/** The links, which are APIWeave's: under a host's name they stand below what says what that is built on. */
function AboutLinks({ engineVersion }: { readonly engineVersion: string | null }) {
  return (
    <div className="space-y-2 border-t border-border pt-4">
      {isBranded() && engineVersion !== null ? (
        <p>
          {builtOn(engineVersion)},{" "}
          <a href={ABOUT_LICENCE_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
            {ABOUT_LICENCE} licence
          </a>
        </p>
      ) : (
        <p className={SECTION_LABEL_CLASS}>Links</p>
      )}
      <div className="flex flex-wrap gap-4">
        <a
          href={ABOUT_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK_CLASS}
        >
          <GithubMark />
          GitHub repository
        </a>
        <a
          href={ABOUT_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK_CLASS}
        >
          <BookOpen className="h-4 w-4" aria-hidden="true" />
          Documentation
        </a>
      </div>
    </div>
  );
}

function AboutCredits({ isHost }: { readonly isHost: boolean }) {
  return (
    <div className="border-t border-border pt-4 text-xs text-text-secondary">
      <p className="font-semibold">Acknowledgements</p>
      <p className="mt-1">
        Built with {isHost ? "" : "Electron, "}React and React Flow. React Flow is © its
        contributors and used under the MIT licence.
      </p>
    </div>
  );
}

/**
 * APIWeave's self-description: versions, platform, data folder and where its
 * source and docs live. The About dialog and Settings › About both render it,
 * so the two can never disagree.
 */
export function AboutContent({
  info,
  loadError,
  copied,
  onCopy,
  showHeader = true,
}: AboutContentProps) {
  const engineVersion = info === null ? null : interfaceVersion(info);
  return (
    <div className="space-y-5 text-body text-text-secondary">
      <AboutHeader
        version={info !== null && isBranded() ? info.version : engineVersion}
        showIdentity={showHeader}
      />
      <AboutBody
        info={info}
        loadError={loadError}
        copied={copied}
        onCopy={onCopy}
      />
      <AboutLinks engineVersion={engineVersion} />
      <AboutCredits isHost={info !== null && isHostInfo(info)} />
    </div>
  );
}
