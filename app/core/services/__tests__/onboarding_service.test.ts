import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase, type InitializedDatabase } from "../../db"
import { AppSettingsRepository } from "../../repositories"
import { OnboardingService } from "../onboarding_service"

let database: InitializedDatabase
let settings: AppSettingsRepository

beforeEach(() => {
  database = initDatabase({ databasePath: ":memory:" })
  settings = new AppSettingsRepository(database.kvStore)
})

afterEach(() => {
  database.close()
})

/** One launch of the app over the same profile. */
function launch(installedVersion: string, isNewProfile = false): OnboardingService {
  const service = new OnboardingService(settings)
  service.start({ installedVersion, isNewProfile })
  return service
}

describe("OnboardingService at startup", () => {
  it("offers setup to a new profile once, and no release notice", () => {
    expect(launch("1.7.0", true).state()).toEqual({ setupPending: true, release: null, savedSettings: [] })
    expect(launch("1.7.0").state()).toEqual({ setupPending: true, release: null, savedSettings: [] })
  })

  it("announces only the installed release to an existing profile with no record, even an empty one", () => {
    expect(launch("1.7.0").state()).toEqual({
      setupPending: false,
      release: { from: null, to: "1.7.0", noticeVisible: true },
      savedSettings: [],
    })
  })

  it("keeps a dismissed notice dismissed through a restart and a downgrade, without replaying the re-upgrade", () => {
    launch("1.6.0", true)
    launch("1.7.0").dismissReleaseNotice()
    const dismissed = { from: "1.6.0", to: "1.7.0", noticeVisible: false }

    for (const version of ["1.7.0", "1.6.0", "1.7.0", "0.0.0", "1.8.0-beta.1"]) {
      expect(launch(version).state().release).toEqual(dismissed)
    }
  })

  it("extends a pending notice across upgrades, ordering 1.10.0 above 1.9.0", () => {
    launch("1.9.0", true)
    launch("1.10.0")

    expect(launch("1.11.0").state().release).toEqual({ from: "1.9.0", to: "1.11.0", noticeVisible: true })
  })

  it("keeps an unknown starting version unknown while the notice is pending", () => {
    launch("1.7.0")

    expect(launch("1.8.0").state().release).toEqual({ from: null, to: "1.8.0", noticeVisible: true })
  })

  it("stays quiet on an unreadable record and never overwrites it", () => {
    settings.set("onboarding.state", "{not json")

    const service = launch("1.7.0")
    expect(service.state()).toEqual({ setupPending: false, release: null, savedSettings: [] })
    service.saveSettingForLater("storage.retention")
    expect(settings.get("onboarding.state")).toBe("{not json")
  })
})

describe("OnboardingService saved settings", () => {
  it("keeps one entry per setting, in order, across restarts and upgrades", () => {
    const service = launch("1.7.0", true)
    service.saveSettingForLater("storage.retention")
    service.saveSettingForLater("other")
    service.saveSettingForLater("storage.retention")

    expect(launch("1.8.0").state().savedSettings).toEqual(["storage.retention", "other"])

    launch("1.8.0").clearSavedSetting("storage.retention")
    expect(launch("1.8.0").state().savedSettings).toEqual(["other"])
  })
})
