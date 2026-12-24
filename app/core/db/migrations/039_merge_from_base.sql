-- A waiting merge can be the main branch merged into the open one, not only the remote's copy of it.
ALTER TABLE workspace_merge ADD COLUMN from_base INTEGER NOT NULL DEFAULT 0 CHECK (from_base IN (0, 1));
