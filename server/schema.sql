CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,          -- hash of the join code (the code itself is never stored)
  name TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
  team TEXT NOT NULL,
  key TEXT NOT NULL,            -- e.g. laps/<car>/<track>/<driver> <when> L12.json.gz
  data BLOB NOT NULL,
  size INTEGER NOT NULL,
  mtime INTEGER NOT NULL,
  PRIMARY KEY (team, key)
);
