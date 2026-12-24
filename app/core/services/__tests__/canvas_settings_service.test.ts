import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { initDatabase, type InitializedDatabase } from "../../db"
import { AppSettingsRepository } from "../../repositories"
import { ValidationError } from "../../ipc/errors"
import { CanvasSettingsService } from "../canvas_settings_service"

let database: InitializedDatabase
let settings: AppSettingsRepository
let service: CanvasSettingsService

beforeEach(() => {
  database = initDatabase({ databasePath: ":memory:" })
  settings = new AppSettingsRepository(database.kvStore)
  service = new CanvasSettingsService(settings)
})

afterEach(() => database.close())

describe("CanvasSettingsService", () => {
  it("saves the default layout and reads it back, falling back to rows", () => {
    expect(service.get()).toEqual({ defaultLayout: "rows" })
    service.save({ defaultLayout: "line" })
    expect(service.get()).toEqual({ defaultLayout: "line" })

    settings.set("canvas.settings", "defaultLayout=line")
    expect(service.get()).toEqual({ defaultLayout: "rows" })
  })

  it("refuses an unknown layout and stores nothing", () => {
    expect(() => service.save({ defaultLayout: "snake" })).toThrow(ValidationError)
    expect(settings.get("canvas.settings")).toBeUndefined()
  })
})
