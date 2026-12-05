-- Inventory Advisory Review schema (session-scoped cases, immutable snapshots, runs, chat)

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | triage (not closed by inventory alone)
  advisory_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

CREATE INDEX IF NOT EXISTS idx_cases_session ON cases(session_id);

CREATE TABLE IF NOT EXISTS inventory_snapshots (
  id TEXT PRIMARY KEY, -- durable row id
  case_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL, -- logical id from payload (e. and inventory-v1)
  as_of TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (case_id, snapshot_id),
  FOREIGN KEY (case_id) REFERENCES cases(id)
);

CREATE INDEX IF NOT EXISTS idx_snapshots_case ON inventory_snapshots(case_id);

CREATE TABLE IF NOT EXISTS analysis_runs (
  id TEXT PRIMARY KEY, -- stable run_id
  case_id TEXT NOT NULL,
  snapshot_row_id TEXT NOT NULL,
  status TEXT NOT NULL, -- pending | evaluating | briefing | completed | failed
  step TEXT NOT NULL DEFAULT 'validate',
  error TEXT,
  brief_status TEXT NOT NULL DEFAULT 'pending', -- pending | available | unavailable
  brief_text TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (case_id, snapshot_row_id),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (snapshot_row_id) REFERENCES inventory_snapshots(id)
);

CREATE INDEX IF NOT EXISTS idx_runs_case ON analysis_runs(case_id);

CREATE TABLE IF NOT EXISTS analysis_results (
  run_id TEXT PRIMARY KEY,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (run_id) REFERENCES analysis_runs(id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  run_id TEXT,
  role TEXT NOT NULL, -- user | assistant | system
  content TEXT NOT NULL,
  generation_key TEXT, -- idempotency key for assistant replies
  created_at TEXT NOT NULL,
  UNIQUE (generation_key),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (run_id) REFERENCES analysis_runs(id)
);

CREATE INDEX IF NOT EXISTS idx_chat_case ON chat_messages(case_id, created_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  session_id TEXT NOT NULL,
  bucket TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (session_id, bucket)
);
