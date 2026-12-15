-- Only the owning account may resolve an issue created by its home server.
CREATE TABLE cloud_report_issue (
  account_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  report_id TEXT NOT NULL,
  issue INTEGER,
  marker TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  pending_until INTEGER NOT NULL,
  PRIMARY KEY(account_id, report_id)
);
