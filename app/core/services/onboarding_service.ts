import { z } from "zod"
import type { OnboardingState } from "@shared/types/OnboardingState"
import { compareVersions } from "@shared/utils/compareVersions"
import { OnboardingStateSchema } from "@shared/zod-schemas"
import { getLogger } from "../logging/logger"
import type { AppSettingsRepository } from "../repositories"

const log = getLogger("onboarding")

/** One row, so the version and the pending interval are written together. */
const SETTING = "onboarding.state"

/** A published release: no prerelease, and not the "0.0.0" of an unversioned build. */
const ReleaseVersion = z
  .string()
  .regex(/^\d+\.\d+\.\d+$/)
  .refine((version) => version !== "0.0.0")

/** `baseline` is the highest version that has launched. */
const RecordSchema = OnboardingStateSchema.extend({ baseline: ReleaseVersion })

const QUIET: OnboardingState = { setupPending: false, release: null, savedSettings: [] }

/**
 * First setup, the last upgrade's changes and the settings put off for later,
 * for this app profile. `start` runs once, before anything reads it.
 */
export class OnboardingService {
  private current: OnboardingState = QUIET
  /** Null while nothing may be written: an unreadable record, or none and no release version to start one. */
  private baseline: string | null = null

  public constructor(private readonly settings: AppSettingsRepository) {}

  public start({ installedVersion, isNewProfile }: { readonly installedVersion: string; readonly isNewProfile: boolean }): void {
    try {
      const stored = this.settings.get(SETTING)
      if (stored !== undefined) {
        const { baseline, ...state } = RecordSchema.parse(JSON.parse(stored))
        this.current = state
        this.baseline = baseline
      }
    } catch (error) {
      log.warn("saved onboarding state could not be read; leaving it untouched", error)
      return
    }
    if (!ReleaseVersion.safeParse(installedVersion).success) return
    const upgrade = (from: string | null) => ({ from, to: installedVersion, noticeVisible: true })
    try {
      if (this.baseline === null) {
        this.commit(
          isNewProfile ? { ...QUIET, setupPending: true } : { ...QUIET, release: upgrade(null) },
          installedVersion,
        )
      } else if (compareVersions(installedVersion, this.baseline) > 0) {
        // A notice nobody acted on still covers everything since it first appeared.
        const { release } = this.current
        const from = release?.noticeVisible ? release.from : this.baseline
        this.commit({ ...this.current, release: upgrade(from) }, installedVersion)
      }
    } catch (error) {
      // A failed write (a full disk) must not stop the app from starting; the next launch tries again.
      log.warn("onboarding state could not be saved", error)
    }
  }

  public state(): OnboardingState {
    return this.current
  }

  public finishSetup(): OnboardingState {
    if (!this.current.setupPending) return this.current
    return this.commit({ ...this.current, setupPending: false })
  }

  public dismissReleaseNotice(): OnboardingState {
    const { release } = this.current
    if (!release?.noticeVisible) return this.current
    return this.commit({ ...this.current, release: { ...release, noticeVisible: false } })
  }

  public saveSettingForLater(settingId: string): OnboardingState {
    const { savedSettings } = this.current
    if (savedSettings.includes(settingId)) return this.current
    return this.commit({ ...this.current, savedSettings: [...savedSettings, settingId] })
  }

  public clearSavedSetting(settingId: string): OnboardingState {
    const { savedSettings } = this.current
    if (!savedSettings.includes(settingId)) return this.current
    return this.commit({ ...this.current, savedSettings: savedSettings.filter((id) => id !== settingId) })
  }

  private commit(next: OnboardingState, baseline = this.baseline): OnboardingState {
    if (baseline !== null) this.settings.set(SETTING, JSON.stringify({ ...next, baseline }))
    this.current = next
    this.baseline = baseline
    return next
  }
}
