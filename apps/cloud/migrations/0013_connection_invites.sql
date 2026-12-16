CREATE TABLE cloud_connection_invite (
  household_id TEXT PRIMARY KEY NOT NULL REFERENCES cloud_household(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES cloud_device(id) ON DELETE CASCADE,
  server_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  qr_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX cloud_connection_invite_expiry ON cloud_connection_invite(expires_at);
