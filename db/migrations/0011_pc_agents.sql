-- 0011_pc_agents.sql
-- F19 pilot agent registry and command queue. The admin PC talks to each
-- gaming PC over the LAN through a separate listener, while this SQLite file
-- stays local and is shared with the admin API.
-- No seed row: an agent is registered explicitly with npm run agent:register.
-- NOTE: the migration runner naively splits on semicolons, so comments and
-- strings must not contain semicolons.

CREATE TABLE IF NOT EXISTS pc_agents (
  id TEXT PRIMARY KEY,
  hostname TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  last_seen TEXT,
  state TEXT NOT NULL DEFAULT 'idle' CHECK (state IN ('idle','locked','warning','rebooting')),
  agent_mode TEXT NOT NULL DEFAULT 'tray' CHECK (agent_mode IN ('tray','service')),
  version TEXT NOT NULL DEFAULT '',
  uptime_seconds INTEGER NOT NULL DEFAULT 0 CHECK (uptime_seconds >= 0),
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS pc_agents_last_seen_idx ON pc_agents (last_seen);

CREATE TABLE IF NOT EXISTS pc_commands (
  id TEXT PRIMARY KEY,
  pc_id TEXT NOT NULL REFERENCES pc_agents (id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('status','lock','unlock','warning','reboot','ping')),
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','acked','failed')),
  issued_at TEXT NOT NULL,
  delivered_at TEXT,
  acked_at TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  idempotency_key TEXT NOT NULL,
  UNIQUE (pc_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS pc_commands_queue_idx ON pc_commands (pc_id, status, issued_at);

CREATE INDEX IF NOT EXISTS pc_commands_status_idx ON pc_commands (status, issued_at);
