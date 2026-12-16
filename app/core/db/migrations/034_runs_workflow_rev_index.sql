-- Whether a workflow version was ever run is asked on every canvas autosave
-- (`WorkflowRevisionRepository.capture`). Most often the answer is no, and
-- without this index SQLite has to read every run of the workflow to learn it.
CREATE INDEX idx_runs_workflow_rev ON runs(workflow_id, workflow_rev);
