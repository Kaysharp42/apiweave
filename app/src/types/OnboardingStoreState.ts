import type { OnboardingState } from "@shared/types/OnboardingState";

export interface OnboardingStoreState {
  /** Null until loaded, and in a renderer with no desktop bridge: show nothing. */
  readonly onboarding: OnboardingState | null;
  readonly load: () => Promise<void>;
  readonly finishSetup: () => Promise<void>;
  readonly dismissReleaseNotice: () => Promise<void>;
  readonly saveSettingForLater: (settingId: string) => Promise<void>;
  /** Dismissed or configured. A no-op for an id that is not saved. */
  readonly clearSavedSetting: (settingId: string) => Promise<void>;
}
