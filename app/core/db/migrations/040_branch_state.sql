-- How each branch that is not open was left, by name, as JSON: diverged from
-- its remote copy, or refused by the host. `state`, `last_error`, `read_only`
-- and `unrelated_merge` on the row are the open branch's; opening another
-- one moves them here, and opening it again moves them back.
ALTER TABLE workspace_git ADD COLUMN left_branches TEXT NOT NULL DEFAULT '{}';
