-- One row per node of a run, instead of one `node_statuses_json` object on the run.
--
-- Every node.status transition carries the run's variables at that step. With the
-- statuses in one JSON column, transition k re-parsed and rewrote the k-1 earlier
-- entries: O(n^2) bytes per run. A row per node makes each transition one upsert.
-- Rows come back in insertion order (rowid); upserting a node that already
-- reported keeps its place, which is the key order json_set gave the object.
CREATE TABLE run_node_statuses (
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  entry_json TEXT NOT NULL,
  PRIMARY KEY (run_id, node_id),
  FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
);

-- json_each walks an object in stored key order = first-seen order. Insert in that
-- order so rowid preserves it. entry_json must be valid JSON text for every entry:
-- objects/arrays are already JSON text; booleans and null come out of json_each as
-- 1/0/NULL so they are rebuilt from `type`; strings and numbers go through json_quote.
-- A malformed or non-object column yields no rows (json_valid guard; arrays are
-- excluded by requiring a text key).
INSERT OR IGNORE INTO run_node_statuses (run_id, node_id, entry_json)
SELECT runs.id,
       status.key,
       CASE
         WHEN status.type IN ('object', 'array') THEN status.value
         WHEN status.type IN ('true', 'false', 'null') THEN status.type
         ELSE json_quote(status.value)
       END
FROM runs,
     json_each(CASE WHEN json_valid(runs.node_statuses_json) THEN runs.node_statuses_json ELSE '{}' END) AS status
WHERE typeof(status.key) = 'text'
ORDER BY runs.rowid, status.id;

-- Every status write bumped the run's rev/updatedAt (runs_touch fired on the json_set
-- UPDATE). Keep that: history snapshots and pollers key off it. The explicit rev bump
-- makes NEW.rev <> OLD.rev, so runs_touch does not fire a second time.
CREATE TRIGGER run_node_statuses_touch_insert AFTER INSERT ON run_node_statuses
BEGIN
  UPDATE runs SET rev = rev + 1,
    updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', julianday('now') + ((rev + 1) / 86400000.0))
  WHERE id = NEW.run_id;
END;

CREATE TRIGGER run_node_statuses_touch_update AFTER UPDATE ON run_node_statuses
BEGIN
  UPDATE runs SET rev = rev + 1,
    updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', julianday('now') + ((rev + 1) / 86400000.0))
  WHERE id = NEW.run_id;
END;

ALTER TABLE runs DROP COLUMN node_statuses_json;
