PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS rooms (
  room_id TEXT PRIMARY KEY,
  capability_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS rooms_expires_at ON rooms (expires_at);

CREATE TABLE IF NOT EXISTS participants (
  participant_id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  name TEXT NOT NULL,
  capability_hash TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  FOREIGN KEY (room_id) REFERENCES rooms (room_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS participants_room_id ON participants (room_id);

CREATE TABLE IF NOT EXISTS peer_public_keys (
  room_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  public_jwk TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, participant_id),
  FOREIGN KEY (participant_id) REFERENCES participants (participant_id) ON DELETE CASCADE
);
