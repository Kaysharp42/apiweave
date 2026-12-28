import type { HostFeature } from "@shared/constants/webInterface"
import { AGENT_CHANNELS, BROWSER_CHANNELS, GIT_CHANNELS, NETWORK_CHANNELS, WEB_INTERFACE_CHANNELS } from "../ipc/channels"
import type { PrivilegedCalls } from "./privileged_calls"

/** For each feature, one call that a host with it registers. */
const CALL_OF: Readonly<Record<HostFeature, string>> = {
  agents: AGENT_CHANNELS.listRoster,
  updates: "updates:getStatus",
  accounts: GIT_CHANNELS.listAccounts,
  background: "background:get",
  "web-interface": WEB_INTERFACE_CHANNELS.getStatus,
  "browser-install": BROWSER_CHANNELS.installFirefox,
  "file-choice": NETWORK_CHANNELS.chooseFile,
}

/** Read from what is registered, so the page cannot be told of a call that is not there. */
export function offeredBy(calls: PrivilegedCalls): HostFeature[] {
  return (Object.keys(CALL_OF) as HostFeature[]).filter((feature) => calls.has(CALL_OF[feature]))
}
