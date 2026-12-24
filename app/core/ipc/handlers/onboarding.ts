import { z } from "zod"
import type { OnboardingState } from "@shared/types/OnboardingState"
import { OnboardingStateSchema } from "@shared/zod-schemas"
import type { OnboardingService } from "../../services/onboarding_service"
import type { IpcRouter } from "../router"
import { NoInput } from "./common"

const SettingInput = z.object({ settingId: z.string().min(1) }).strict()

/** A copy, since the schema's arrays are mutable and the service's are not. */
const output = (state: OnboardingState) => ({ ...state, savedSettings: [...state.savedSettings] })

/** The person's own first-run and what's-new state. Deliberately not an MCP tool. */
export function registerOnboardingHandlers(router: IpcRouter, onboarding: OnboardingService): void {
  router.register("onboarding", "state", {
    input: NoInput,
    output: OnboardingStateSchema,
    handle: () => output(onboarding.state()),
  })

  router.register("onboarding", "finishSetup", {
    input: NoInput,
    output: OnboardingStateSchema,
    handle: () => output(onboarding.finishSetup()),
  })

  router.register("onboarding", "dismissReleaseNotice", {
    input: NoInput,
    output: OnboardingStateSchema,
    handle: () => output(onboarding.dismissReleaseNotice()),
  })

  router.register("onboarding", "saveSettingForLater", {
    input: SettingInput,
    output: OnboardingStateSchema,
    handle: ({ settingId }) => output(onboarding.saveSettingForLater(settingId)),
  })

  router.register("onboarding", "clearSavedSetting", {
    input: SettingInput,
    output: OnboardingStateSchema,
    handle: ({ settingId }) => output(onboarding.clearSavedSetting(settingId)),
  })
}
