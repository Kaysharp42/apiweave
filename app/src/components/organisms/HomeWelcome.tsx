import type { ReactNode } from "react";
import { Button } from "../atoms/Button";
import { PageTitle } from "../layout/PageTitle";
import { SetupChecklist } from "./SetupChecklist";
import { appName } from "@shared/utils/appName";

interface HomeWelcomeProps {
  /** The ways to a first workflow, the primary one last. */
  readonly actions: ReactNode;
  readonly onSkip: () => void;
}

/** Home on a new profile with no workflows yet: how to start, then the optional setup. */
export function HomeWelcome({ actions, onSkip }: HomeWelcomeProps) {
  return (
    <>
      <PageTitle title={`Welcome to ${appName()}`} subtitle="Build and run API tests locally. No account required." />
      <div className="mb-8 mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-heading font-semibold text-text-primary">Your first workflow</h2>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-heading font-semibold text-text-primary">Optional setup</h2>
        <Button variant="ghost" size="sm" onClick={onSkip}>
          Skip setup
        </Button>
      </div>
      <SetupChecklist headingLevel={3} />
      <p className="mt-4 text-body text-text-secondary">Reopen this list from Settings → Getting started.</p>
    </>
  );
}
