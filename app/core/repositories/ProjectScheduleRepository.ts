import type { ProjectSchedule } from "@shared/types/ProjectSchedule"
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse"
import type { ScheduleTiming } from "@shared/types/ScheduleTiming"
import type { KVStore, SqliteRow } from "../db"
import { getMapped, parseJson, queryMapped, toJson } from "./helpers"

/** A schedule as stored: with what saving it allowed each workflow to send. */
export interface StoredSchedule extends Omit<ProjectSchedule, "allowed" | "changed"> {
  readonly consent: readonly Omit<ScheduleSecretUse, "workflowName">[]
}

interface ScheduleRow extends SqliteRow {
  readonly project_id: string
  readonly every: ScheduleTiming["every"]
  readonly minute: number
  readonly hour: number | null
  readonly weekday: number | null
  readonly environment_id: string | null
  readonly enabled: number
  readonly next_at: string | null
  readonly missed_at: string | null
  readonly missed_reason: NonNullable<ProjectSchedule["missed"]>["reason"] | null
  readonly consent_json: string
}

const SELECT = "SELECT * FROM project_schedules"

export class ProjectScheduleRepository {
  public constructor(private readonly store: KVStore) {}

  public get(projectId: string): StoredSchedule | undefined {
    return getMapped(this.store, `${SELECT} WHERE project_id = ?`, [projectId], rowToSchedule)
  }

  /** Replaces the project's schedule. */
  public save(schedule: StoredSchedule): void {
    const { timing } = schedule
    this.store.set(
      "INSERT OR REPLACE INTO project_schedules (project_id, every, minute, hour, weekday, environment_id, enabled, next_at, missed_at, missed_reason, consent_json) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        schedule.projectId,
        timing.every,
        timing.minute,
        timing.every === "hour" ? null : timing.hour,
        timing.every === "week" ? timing.weekday : null,
        schedule.environmentId,
        schedule.enabled ? 1 : 0,
        schedule.nextAt,
        schedule.missed?.at ?? null,
        schedule.missed?.reason ?? null,
        toJson(schedule.consent),
      ],
    )
  }

  public delete(projectId: string): void {
    this.store.delete("DELETE FROM project_schedules WHERE project_id = ?", [projectId])
  }

  public hasEnabled(): boolean {
    return this.store.get("SELECT 1 FROM project_schedules WHERE enabled = 1 LIMIT 1") !== undefined
  }

  /** The enabled schedules whose time has come. `now` is an ISO time, as `next_at` is. */
  public due(now: string): readonly StoredSchedule[] {
    return queryMapped(this.store, `${SELECT} WHERE enabled = 1 AND next_at <= ?`, [now], rowToSchedule)
  }

  public markNext(projectId: string, nextAt: string): void {
    this.store.set("UPDATE project_schedules SET next_at = ? WHERE project_id = ? AND enabled = 1", [nextAt, projectId])
  }

  /** Null: a run started, so nothing stands as missed. */
  public markMissed(projectId: string, missed: ProjectSchedule["missed"]): void {
    this.store.set("UPDATE project_schedules SET missed_at = ?, missed_reason = ? WHERE project_id = ?", [
      missed?.at ?? null,
      missed?.reason ?? null,
      projectId,
    ])
  }
}

function rowToSchedule(row: ScheduleRow): StoredSchedule {
  const { every, minute } = row
  // The table's checks hold `hour` and `weekday` to what `every` needs.
  const timing = (
    every === "hour"
      ? { every, minute }
      : every === "week"
        ? { every, minute, hour: row.hour, weekday: row.weekday }
        : { every, minute, hour: row.hour }
  ) as ScheduleTiming
  return {
    projectId: row.project_id,
    timing,
    environmentId: row.environment_id,
    enabled: row.enabled === 1,
    nextAt: row.next_at,
    missed: row.missed_at === null || row.missed_reason === null ? null : { at: row.missed_at, reason: row.missed_reason },
    consent: parseJson<StoredSchedule["consent"]>(row.consent_json),
  }
}
