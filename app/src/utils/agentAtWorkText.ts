import type { AgentAtWork } from "@shared/types/AgentAtWork";

/** How long ago, to the second under a minute: it is what tells a busy agent from an idle one. */
export function secondsAgo(at: string, now: number = Date.now()): string {
  const seconds = Math.max(1, Math.round((now - Date.parse(at)) / 1000));
  const [count, unit] =
    seconds < 60 ? [seconds, "second"] : [Math.floor(seconds / 60), "minute"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/** What the agent last did, up to the branch it did it on. */
export function lastWorkText({ workflowName, at }: AgentAtWork): string {
  const where = workflowName === null ? "here" : `on ${workflowName}`;
  return `It last worked ${where} ${secondsAgo(at)}`;
}
