/**
 * The Home page's opening sentence about a workspace's runs.
 *
 * - `failing`: at least one workflow's last run failed.
 * - `passing`: every workflow that ran passed its last run (or is running now).
 * - `settled`: nothing is failing, but some last run was cancelled or interrupted.
 * - `empty`: nothing has run (in the selected environment).
 */
export interface RunOverviewHeadline {
  readonly tone: "failing" | "passing" | "settled" | "empty";
  readonly title: string;
  readonly detail: string;
}
