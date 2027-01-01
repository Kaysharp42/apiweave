-- One schedule for a project: when it runs by itself on this computer, and what
-- the person saw it send when they saved it. In no export and no git repository:
-- somebody's clone must not start runs by itself.
--
-- No foreign key on environment_id: a deleted environment must stop the run, and
-- never turn into a run with none.
CREATE TABLE project_schedules (
  project_id TEXT PRIMARY KEY,
  every TEXT NOT NULL CHECK (every IN ('hour', 'day', 'weekday', 'week')),
  minute INTEGER NOT NULL CHECK (minute BETWEEN 0 AND 59),
  hour INTEGER CHECK (hour BETWEEN 0 AND 23),
  weekday INTEGER CHECK (weekday BETWEEN 0 AND 6),
  environment_id TEXT,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  next_at TEXT,
  missed_at TEXT,
  missed_reason TEXT CHECK (missed_reason IN ('closed', 'running', 'refused')),
  consent_json TEXT NOT NULL DEFAULT '[]',
  CHECK ((every = 'hour') = (hour IS NULL)),
  CHECK ((every = 'week') = (weekday IS NOT NULL)),
  CHECK (enabled = (next_at IS NOT NULL)),
  CHECK ((missed_at IS NULL) = (missed_reason IS NULL)),
  FOREIGN KEY (project_id) REFERENCES collections(id) ON DELETE CASCADE
);

ALTER TABLE project_runs ADD COLUMN "trigger" TEXT NOT NULL DEFAULT 'manual' CHECK ("trigger" IN ('manual', 'schedule'));
