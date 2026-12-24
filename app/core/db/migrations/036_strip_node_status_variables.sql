-- Node statuses no longer carry variables: each row held a copy of all the run's
-- variables, so a run cost nodes x variables. The final set is already on the run.
--
-- This is not a new run transition, so drop the touch trigger for the strip: old runs
-- keep their rev and updatedAt.
DROP TRIGGER run_node_statuses_touch_update;

-- Entries may be strings or other non-objects; only objects holding the key are rewritten.
-- Leave entries beyond SQLite's JSON depth limit intact for the JavaScript reader.
UPDATE run_node_statuses
SET entry_json = json_remove(entry_json, '$.variables')
WHERE CASE WHEN json_valid(entry_json)
  THEN json_type(entry_json) = 'object' AND json_type(entry_json, '$.variables') IS NOT NULL END;

CREATE TRIGGER run_node_statuses_touch_update AFTER UPDATE ON run_node_statuses
BEGIN
  UPDATE runs SET rev = rev + 1,
    updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', julianday('now') + ((rev + 1) / 86400000.0))
  WHERE id = NEW.run_id;
END;
