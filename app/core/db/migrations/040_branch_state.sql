-- How each branch that is not open was left, by name, as JSON: diverged from
-- its remote copy, or refused by the host. `state`, `last_error`, `read_only`
-- and `unrelated_merge` on the row are the open branch's; opening another
-- one moves them here, and opening it again moves them back.
ALTER TABLE workspace_git ADD COLUMN left_branches TEXT NOT NULL DEFAULT '{}';

-- The ids, as a JSON array, of set-aside records that a branch git can no
-- longer see may hold: the remote's once it is disconnected, or any of a lost
-- clone's. None is deleted on what the visible branches say. An id leaves the
-- list when the open branch has the record again, or a branch of the remote holds it.
ALTER TABLE workspace_git ADD COLUMN kept_records TEXT NOT NULL DEFAULT '[]';
