import { create } from "zustand";
import type { OnboardingState } from "@shared/types/OnboardingState";
import type { OnboardingStoreState } from "../types/OnboardingStoreState";
import { apiweave } from "../utils/apiweaveClient";

const useOnboardingStore = create<OnboardingStoreState>()((set) => {
  // None of this is worth interrupting anyone for: with no desktop bridge, or a
  // refused call, the state stays as it was.
  const apply = async (call: () => Promise<OnboardingState>): Promise<void> => {
    try {
      set({ onboarding: await call() });
    } catch (error) {
      console.warn("Onboarding state unavailable", error);
    }
  };

  return {
    onboarding: null,
    load: () => apply(() => apiweave.onboarding.state()),
    finishSetup: () => apply(() => apiweave.onboarding.finishSetup()),
    dismissReleaseNotice: () =>
      apply(() => apiweave.onboarding.dismissReleaseNotice()),
    saveSettingForLater: (settingId) =>
      apply(() => apiweave.onboarding.saveSettingForLater(settingId)),
    clearSavedSetting: (settingId) =>
      apply(() => apiweave.onboarding.clearSavedSetting(settingId)),
  };
});

export default useOnboardingStore;
