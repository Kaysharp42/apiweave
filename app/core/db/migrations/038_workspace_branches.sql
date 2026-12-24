-- A workspace can hold several branches, one open at a time. A record the open
-- branch does not have is set aside (`parked = 1`) rather than deleted: its
-- runs, versions and secrets hang off its row, and go when the row does.
-- Every read of these tables skips the parked rows.
ALTER TABLE workflows ADD COLUMN parked INTEGER NOT NULL DEFAULT 0 CHECK (parked IN (0, 1));
ALTER TABLE collections ADD COLUMN parked INTEGER NOT NULL DEFAULT 0 CHECK (parked IN (0, 1));
ALTER TABLE environments ADD COLUMN parked INTEGER NOT NULL DEFAULT 0 CHECK (parked IN (0, 1));
ALTER TABLE node_presets ADD COLUMN parked INTEGER NOT NULL DEFAULT 0 CHECK (parked IN (0, 1));

-- Setting a record aside, or bringing it back, is not an edit: its revision stays.
DROP TRIGGER workflows_touch;
CREATE TRIGGER workflows_touch AFTER UPDATE ON workflows
FOR EACH ROW WHEN NEW.rev = OLD.rev AND NEW.updatedAt = OLD.updatedAt AND NEW.parked = OLD.parked
BEGIN
  UPDATE workflows SET rev = OLD.rev + 1, updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', julianday('now') + ((OLD.rev + 1) / 86400000.0)) WHERE id = NEW.id;
END;
DROP TRIGGER collections_touch;
CREATE TRIGGER collections_touch AFTER UPDATE ON collections
FOR EACH ROW WHEN NEW.rev = OLD.rev AND NEW.updatedAt = OLD.updatedAt AND NEW.parked = OLD.parked
BEGIN
  UPDATE collections SET rev = OLD.rev + 1, updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', julianday('now') + ((OLD.rev + 1) / 86400000.0)) WHERE id = NEW.id;
END;
DROP TRIGGER environments_touch;
CREATE TRIGGER environments_touch AFTER UPDATE ON environments
FOR EACH ROW WHEN NEW.rev = OLD.rev AND NEW.updatedAt = OLD.updatedAt AND NEW.parked = OLD.parked
BEGIN
  UPDATE environments SET rev = OLD.rev + 1, updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', julianday('now') + ((OLD.rev + 1) / 86400000.0)) WHERE id = NEW.id;
END;
DROP TRIGGER node_presets_touch;
CREATE TRIGGER node_presets_touch AFTER UPDATE ON node_presets
FOR EACH ROW WHEN NEW.rev = OLD.rev AND NEW.updatedAt = OLD.updatedAt AND NEW.parked = OLD.parked
BEGIN
  UPDATE node_presets SET rev = OLD.rev + 1, updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', julianday('now') + ((OLD.rev + 1) / 86400000.0)) WHERE id = NEW.id;
END;
-- Run lists leave out the runs of parked workflows; there are few or none, so this keeps that check free.
CREATE INDEX idx_workflows_parked ON workflows(id) WHERE parked = 1;

-- The branch that was open when a run or a project run started; null for an untracked workspace and for older ones.
ALTER TABLE runs ADD COLUMN branch TEXT;
ALTER TABLE project_runs ADD COLUMN branch TEXT;

-- The branch the others start from and merge into. Null on the workspaces
-- tracked before this: the branch one has open need not be its main one, and
-- only its repository can say which is. The sync service asks it, once.
ALTER TABLE workspace_git ADD COLUMN base_branch TEXT;
