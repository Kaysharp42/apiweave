-- Large response bodies and ARIA snapshots leave `result_json`, which keeps `null`
-- in their place. Each distinct text is stored once, compressed, and dropped with
-- its last link, so no delete path has to know about blobs.
CREATE TABLE run_blobs (
  hash TEXT PRIMARY KEY,
  body BLOB NOT NULL
);

-- `field` is the path inside the result: 'response.body' or 'browser.ariaSnapshot'.
CREATE TABLE run_node_blobs (
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  field TEXT NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (run_id, node_id, field),
  FOREIGN KEY (run_id, node_id) REFERENCES run_node_results(run_id, node_id) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES run_blobs(hash)
);

CREATE INDEX idx_run_node_blobs_hash ON run_node_blobs(hash);

CREATE TRIGGER run_node_blobs_delete AFTER DELETE ON run_node_blobs
BEGIN
  DELETE FROM run_blobs WHERE hash = OLD.hash AND NOT EXISTS (SELECT 1 FROM run_node_blobs WHERE hash = OLD.hash);
END;

CREATE TRIGGER run_node_blobs_update AFTER UPDATE OF hash ON run_node_blobs
BEGIN
  DELETE FROM run_blobs WHERE hash = OLD.hash AND NOT EXISTS (SELECT 1 FROM run_node_blobs WHERE hash = OLD.hash);
END;

-- Convert existing rows: every body whose JSON text is 10 KB or more.
-- Scan results once, skip short rows by their stored byte length, and leave
-- JSON deeper than SQLite can parse inline for the JavaScript reader.
CREATE TEMP TABLE large_body AS
SELECT n.rowid AS result_rowid, n.run_id, n.node_id, f.field, blob_hash(n.result_json -> ('$.' || f.field)) AS hash
FROM run_node_results AS n CROSS JOIN (SELECT 'response.body' AS field UNION ALL SELECT 'browser.ariaSnapshot') AS f
WHERE CASE
  WHEN octet_length(n.result_json) < 10240 THEN 0
  WHEN json_valid(n.result_json) THEN octet_length(n.result_json -> ('$.' || f.field)) >= 10240
END;

-- One row per distinct text is read again and compressed.
INSERT INTO run_blobs (hash, body)
SELECT l.hash, blob_compress(n.result_json -> ('$.' || l.field))
FROM (SELECT hash, field, min(result_rowid) AS result_rowid FROM large_body GROUP BY hash) AS l
JOIN run_node_results AS n ON n.rowid = l.result_rowid;

INSERT INTO run_node_blobs (run_id, node_id, field, hash)
SELECT run_id, node_id, field, hash FROM large_body;

UPDATE run_node_results SET result_json = json_set(result_json, '$.response.body', json('null'))
WHERE rowid IN (SELECT result_rowid FROM large_body WHERE field = 'response.body');

UPDATE run_node_results SET result_json = json_set(result_json, '$.browser.ariaSnapshot', json('null'))
WHERE rowid IN (SELECT result_rowid FROM large_body WHERE field = 'browser.ariaSnapshot');

DROP TABLE temp.large_body;

-- Never written: large bodies were never spilled to it.
DROP TABLE run_responses;
