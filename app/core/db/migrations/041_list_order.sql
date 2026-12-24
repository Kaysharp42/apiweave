-- The order the sidebar lists a workspace's projects, and its workflows
-- outside a project, in: JSON arrays of ids. One not named is listed first.
ALTER TABLE workspaces ADD COLUMN project_order TEXT NOT NULL DEFAULT '[]';
ALTER TABLE workspaces ADD COLUMN workflow_order TEXT NOT NULL DEFAULT '[]';
