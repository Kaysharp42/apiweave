# Database size: stop the growth, reclaim the space, keep it small

Status: phases 1 to 5 done, 2026-12-23. Phase 6 (docs) was done along with each phase.

The whole upgrade was tested on a copy of the measured database: 5.85 GB → 1.07 GB,
then 0.56 GB once the default limits apply. All 2,337 runs read back identical to
the code before phase 5, and `integrity_check` is ok. Backup, migrations and
`VACUUM` took about 35 s, plus up to 24 s for `quick_check` on a cold disk.

## 1. Findings

Measured on a real data folder of 13 GB (app 1.6.2, schema 35), read-only. Fixes
were timed on a scratch copy.

| What | Size | Cause |
|---|---|---|
| `run_node_statuses` | 3.6 GB | F1: every node stores a copy of all the run's variables |
| `run_node_results` | 1.2 GB | F4: response bodies, uncompressed and mostly repeated |
| `run_artifacts` | 0.7 GB | F5: a screenshot for every browser step, passed ones included |
| `apiweave.db-wal` | 3.1 GB | F2: write log left at its largest size |
| `backups/` | 4.1 GB | F3: five full copies kept |
| Workflows, revisions, everything else | < 0.1 GB | |

**F1. Variables are copied onto every node (the main bug).** `handleProgress` in
`app/core/runner/scheduler.ts` stores `variables` in each node status, so a run
costs nodes × variables. One 242-node run with 633 KB of variables stores 124 MB.
Without `variables` the table's content goes from 3,588 MB to 1 MB. No reader was
found: the canvas, analyzer, reporters and MCP projections use only `status`,
`statusCode`, `error` and `message`. The final variables are already on the run.
The same copy is also masked and sent to the renderer on every transition, and a
full run read parses all of them.

**F2. The write log never shrinks while the app is open.** There is no
`journal_size_limit`. The log was created during the schema 34 → 35 upgrade and
only 104 of its 790,000 frames were in use. A clean close deletes it, but the PC
was shut down with the app in the tray, so no clean close happened. Since
`f6e6558f` (after 1.6.2) the startup worker's close clears it at the next launch.

**F3. Backups are full copies, and five are kept** (`KEPT_BACKUPS`).

**F4. Response bodies repeat.** Bodies of 10 KB or more total 805 MB. Unique ones
total 188 MB, or 19 MB with zlib. ARIA snapshots go from 162 MB to 24 MB the same way.

**F5. Screenshots.** 694 of 701 MB belong to passed steps. 11,719 images, 7,651
unique (737 → 470 million bytes).

**F6. Freed space is never returned.** `auto_vacuum` is off and nothing runs
`VACUUM`, so deleting runs leaves the file the same size.

**F7. Retention counts runs, not bytes.** 100 runs per workflow, whatever they weigh.

**F8. Results are written twice.** `upsertNodeResult` stores each result as it
completes, then `updateExecutionEvidence` deletes and reinserts all of them.
This costs writes, not final size.

**F9. Dead code.** `putNodeBody` and `getNodeBody` have no callers, so
`run_responses` is always empty, and the comment on `SIDE_TABLE_THRESHOLD_BYTES`
describes a spill that does not happen.

## 2. What OpenCode does

Checked in its source on 2026-12-23.

- **On quit it empties the write log** (`wal_checkpoint(TRUNCATE)`), in the desktop storage crate.
- **It limits the write log** with `journal_size_limit`.
- **It does not compact its database on every exit.** The desktop store runs `VACUUM`
  on close once, to change the page size, and only when the file is small. The core
  session database has no `VACUUM` outside tests.

We copy the first two and go further on the third, using SQLite's incremental mode.

## 3. Decisions

| # | Decision |
|---|---|
| D1 | **Keep one backup**, replaced at each schema upgrade. (User) |
| D2 | **Clean up on exit.** (User) |
| D3 | **Exit uses `incremental_vacuum`, not `VACUUM`.** A full `VACUUM` of the cleaned 2 GB file took 12–25 s; incremental returned 120 MB in 0.6 s. |
| D4 | **Full `VACUUM` runs once**, in the startup worker, behind the existing progress window. |
| D5 | **"Compress" means compressing and deduplicating large bodies** (phase 5). SQLite has no built-in file compression. |
| D6 | **The write log is emptied at startup too**, not only on exit. (User) |
| D7 | **A backup is deleted after 14 days**, the only one included. (User) |
| D8 | **Passed-step screenshots are kept for the newest 10 runs** of each workflow. Failed-step screenshots stay as long as their run. (User) |
| D9 | **A Storage settings page** shows what uses space, changes these limits and purges each kind of data. (User) |
| D10 | **Storage operations stay off the router**, so an MCP agent can neither purge history nor shorten its retention. |

## 4. Phases

Each phase ships on its own.

### Phase 1: stop the bug and reclaim the space

1. Remove `variables` from the `node.status` event: `updateNodeStatus` in the
   executor, `RunProgressEvent`, `handleProgress`, and the tests that expect it.
2. Migration `036`: remove `$.variables` from existing `run_node_statuses` rows.
   Drop `run_node_statuses_touch_update` first and recreate it after, so old runs
   do not get a new `rev` and `updatedAt`.
3. `KEPT_BACKUPS = 1`. Write the new backup before deleting the old one.
4. Set `auto_vacuum = INCREMENTAL` on a new file before anything is written to it.
   For an existing file, the startup worker checks the mode after migrations. If
   it is not incremental: `wal_checkpoint(TRUNCATE)`, set it, then `VACUUM`. This
   cannot be in the migration, because `VACUUM` cannot run inside a transaction.
5. A failed `VACUUM` (a full disk, for example) is logged and startup continues.
   The next launch tries again.

Measured on the copy: strip 35–45 s, `VACUUM` 12–25 s, 5.85 GB → 2.05 GB,
`quick_check` ok. The strip's write log peaked at 3.8 GB, so with the backup this
upgrade needs about 10 GB free. Check free space first and say so if it is short.

Tests: a stored node status has no `variables`; the migration strips them and
leaves `rev` alone; one backup remains; an old file becomes incremental.

### Phase 2: clean up at startup and on exit

One function in `app/core/db/maintenance.ts` does the cleanup:
`incremental_vacuum(65536)` (at most 256 MB, about 1–2 s), then
`wal_checkpoint(TRUNCATE)`. What is left waits for the next time. An error is
logged and never blocks starting or quitting.

1. **Startup:** the startup worker runs it after migrations, before the app opens
   the file. This is what clears a log left by a shutdown, a crash or a kill.
2. **Exit:** `before-quit` runs it before closing. Skip the vacuum part when an
   update is installing, since the installer is waiting.
3. **During use:** `journal_size_limit = 64 MB` in `openDatabase`, so the log
   shrinks after a large write instead of staying at its peak.
4. Check whether `before-quit` completes when the PC shuts down with the app in
   the tray, on Linux and Windows. If it does not, startup covers it.

Tests: a database left with a large `-wal` by a killed process starts with an
empty one; deleting runs then closing makes the file smaller.

### Phase 3: Storage settings

A new section, Settings › Storage (`appSettingsSections.ts`), built from the
existing `Card`, `SettingRow`, `Select` and `ConfirmDialog`.

**Limits card.** The defaults keep today's behaviour, except for D7 and D8.

| Setting | Choices | Default | Key in `app_settings` |
|---|---|---|---|
| Runs kept per workflow | 10, 25, 50, 100, 250, 500 | 100 | `storage.runsPerWorkflow` |
| Delete runs older than | 7, 14, 30, 90 days, Never | Never | `storage.runMaxAgeDays` |
| Screenshots of passed steps | None, last 5, 10, 25 runs, All kept runs | Last 10 | `storage.passedScreenshotRuns` |
| Delete backups after | 7, 14, 30 days, Never | 14 days | `storage.backupMaxAgeDays` |
| Delete logs after | 3, 7, 14, 30 days | 14 days | `storage.logMaxAgeDays` |

A run is deleted when it passes either run limit. Before a lower limit is saved,
the page says how many runs it would delete now and asks to confirm.

**Space used card.** One row for each kind of data, with its size and a button:

| Row | Button | What it deletes |
|---|---|---|
| Run history | Clear runs | Every finished run in every workspace, with its results and screenshots |
| Screenshots | Clear screenshots | All screenshots; the runs stay |
| Backups | Delete backups | Every file matching the backup name in `backups/` |
| Logs | Clear logs | Every log file except today's |
| Free space in the database | Compact now | Nothing; it returns unused space to the disk |

Each purge confirms first with the count and size and says it cannot be undone.
Pending and running runs are never touched. Clearing one workflow's runs already
exists (`runs.clearHistory`) and stays where it is.

**How it works**

1. `StorageSettings` and `StorageUsage` in `app/shared/types/`. Values are
   checked in main against the lists above; anything else falls back to the default.
2. `StorageService` in `app/core/services/` owns the limits, the sizes and the
   purges, using the repositories. The existing constants become the defaults.
   `RunRepository` is given the limits instead of importing the constant, so the
   CLI keeps the defaults.
3. Direct `ipcMain.handle` calls behind `requireTrustedSender`, in a new
   `__APIWEAVE_STORAGE__` preload world: get, set, usage, preview, purge, compact.
   Add it to the table in `app/electron/AGENTS.md`.
4. Run-count and screenshot limits apply when a run finishes, as pruning does
   today. Age limits for runs and backups are checked at startup and once a day,
   because the app can stay in the tray for weeks. Logs keep their hourly check.
   Logging starts before the database opens, so the saved log limit is applied
   once it is open.
5. Large purges and the space return that follows run in small batches, so the
   window stays responsive. `Compact now` uses `incremental_vacuum` the same way,
   not a full `VACUUM`.
6. Sizes come from `dbstat`, which took about 1 s on a 5.5 GB file. Read them when
   the page opens and after a purge, off the main thread.
7. A removed screenshot leaves its id on the step result. The run view shows
   "Screenshot no longer kept" instead of an error, and `hasScreenshot` checks
   that the file still exists.

Not included: version history (3 MB, and it is the user's undo) and agent
sessions (already limited to 200).

Tests: each limit deletes what it should and never a live run; failed-step
screenshots survive the passed-step limit; an old backup goes and a recent one
stays; each purge deletes only its own kind; no storage operation is reachable
through MCP.

### Phase 4: write less during a run

`updateExecutionEvidence` writes only results that differ from the stored row and
deletes rows no longer present, instead of replacing all of them (F8).

### Phase 5: compress and deduplicate large bodies

Response bodies (`$.response.body`) and ARIA snapshots (`$.browser.ariaSnapshot`)
whose JSON text is 10 KB or more leave `result_json`, which keeps `null` in their
place.

1. `run_blobs (hash PRIMARY KEY, body BLOB)` holds each distinct text once,
   compressed with Node's zlib. The hash is SHA-256 of the text as stored, so
   after masking, never before.
2. `run_node_blobs (run_id, node_id, field, hash)` links a result to its blobs. It
   cascades from `run_node_results`, and a trigger deletes a blob when its last
   link goes. Every path that deletes runs or results is covered without knowing
   about blobs.
3. `RunRepository` splits on write and puts the text back on read, so its callers
   do not change. Status, duration and status-code queries still read
   `result_json`.
4. Migration `037` creates the tables and converts existing rows. It calls SQL
   functions for the hash and the compression, registered on the connection
   before migrations run, so the conversion is one transaction like any other.
5. Remove `run_responses`, `putNodeBody`, `getNodeBody` and the threshold (F9).

Screenshots are not deduplicated: the limit from phase 3 already removes most of
them, and JPEG does not compress further.

### Phase 6: docs

Update each of these with the phase that changes the behaviour:

- `docs/getting-started/installation.md`: five backups, "the file may stay the
  same size", logs kept 14 days.
- `docs/features/runs.md`, `docs/reference/architecture.md` and
  `docs/reference/known-limitations.md`: 100 runs is now a default, and
  screenshots have their own limit.
- `docs/reference/release-and-updates.md`: log retention.
- A new page section for Settings › Storage.

## 5. Later

**A size limit on history** (for example "keep at most 2 GB of runs"). Decide
after phase 5, when the real size is known. The settings above may be enough.
