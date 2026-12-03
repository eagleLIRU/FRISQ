-- WebDoc schema v1. Rows are written sparingly to respect D1 Free (100k writes/day).
CREATE TABLE scans (
  id               TEXT PRIMARY KEY,
  owner_hash       TEXT NOT NULL,
  url              TEXT NOT NULL,
  host             TEXT NOT NULL,
  mode             TEXT NOT NULL CHECK (mode IN ('quick','deep','ai')),
  status           TEXT NOT NULL CHECK (status IN ('queued','running','completed','partial','failed','cancelled','interrupted')),
  config_json      TEXT NOT NULL,
  checkpoint_json  TEXT,
  result_json      TEXT,
  scoring_version  TEXT NOT NULL,
  overall_score    INTEGER,
  baseline_scan_id TEXT,
  version          INTEGER NOT NULL DEFAULT 0,
  lease_until      INTEGER NOT NULL DEFAULT 0,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  event_seq        INTEGER NOT NULL DEFAULT 0,
  progress_done    INTEGER NOT NULL DEFAULT 0,
  progress_total   INTEGER NOT NULL DEFAULT 0,
  error            TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  started_at       INTEGER,
  completed_at     INTEGER
);
CREATE INDEX idx_scans_owner_created ON scans (owner_hash, created_at DESC);
CREATE INDEX idx_scans_status_updated ON scans (status, updated_at);

CREATE TABLE scan_events (
  scan_id       TEXT    NOT NULL,
  seq           INTEGER NOT NULL,
  ts            INTEGER NOT NULL,
  stage         TEXT    NOT NULL,
  status        TEXT    NOT NULL,
  message       TEXT    NOT NULL,
  evidence_json TEXT,
  progress      REAL,
  PRIMARY KEY (scan_id, seq)
) WITHOUT ROWID;

CREATE TABLE usage_counters (
  day   TEXT    NOT NULL,
  scope TEXT    NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scope)
) WITHOUT ROWID;
