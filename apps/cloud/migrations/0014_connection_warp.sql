ALTER TABLE cloud_connection_invite
  ADD COLUMN requires_warp INTEGER NOT NULL DEFAULT 0 CHECK (requires_warp IN (0, 1));
