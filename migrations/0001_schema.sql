-- Egyptian Traveler ERP - schema v1  (Warehouses + Production, no accounting)

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);

-- ---------- reference data
CREATE TABLE warehouses (id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, kind TEXT, sort INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
CREATE TABLE units (name TEXT PRIMARY KEY, decimals INTEGER DEFAULT 0);
CREATE TABLE colors (name TEXT PRIMARY KEY, fg_code TEXT, sort INTEGER);
CREATE TABLE models (code TEXT PRIMARY KEY, name TEXT, fg_prefix TEXT, sort INTEGER);
CREATE TABLE sizes (code INTEGER PRIMARY KEY, sort INTEGER);
CREATE TABLE stages (code TEXT PRIMARY KEY, name TEXT NOT NULL, seq INTEGER NOT NULL);

CREATE TABLE item_groups (id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT, default_wh INTEGER REFERENCES warehouses(id));
-- a "family" = same item in several colours (used by recipes: resolved by the work-order colour)
CREATE TABLE families (id INTEGER PRIMARY KEY, name TEXT NOT NULL, model TEXT DEFAULT '', by_color INTEGER DEFAULT 0);

CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  group_id INTEGER REFERENCES item_groups(id),
  unit TEXT NOT NULL DEFAULT 'قطعة',
  role TEXT,                      -- raw, accessory, semi, body, fg_piece, fg_set, tool
  default_wh INTEGER REFERENCES warehouses(id),
  family_id INTEGER REFERENCES families(id),
  model TEXT DEFAULT '',
  size INTEGER,
  color TEXT,
  track_batch INTEGER DEFAULT 0,
  min_qty REAL DEFAULT 0,
  active INTEGER DEFAULT 1,
  notes TEXT,
  search TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_items_family ON items(family_id);
CREATE INDEX idx_items_group ON items(group_id);
CREATE INDEX idx_items_role ON items(role);

-- ---------- recipes
CREATE TABLE recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model TEXT NOT NULL,
  kind TEXT NOT NULL,             -- issue (semi-finished issue sheet) | full (complete standard recipe per set)
  name TEXT,
  version INTEGER DEFAULT 1,
  status TEXT DEFAULT 'active',
  notes TEXT,
  updated_by INTEGER, updated_at TEXT,
  UNIQUE(model, kind)
);
CREATE TABLE recipe_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL,
  item_id INTEGER REFERENCES items(id),
  family_id INTEGER REFERENCES families(id),
  qty_set REAL DEFAULT 0,          -- qty per SET (all sizes together)
  qty_sizes TEXT DEFAULT '{}',     -- {"21":x,"25":y,"29":z} extra per-size qty (summed with qty_set)
  notes TEXT
);
CREATE INDEX idx_rl_recipe ON recipe_lines(recipe_id);

-- ---------- users / security
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL,             -- admin | wh_supervisor | storekeeper | inv_controller | viewer
  phone TEXT,
  password_hash TEXT NOT NULL,
  must_change INTEGER DEFAULT 1,
  active INTEGER DEFAULT 1,
  wh_scope TEXT,                  -- JSON array of warehouse ids the user may operate on (NULL = all)
  last_login TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  ip TEXT, ua TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE TABLE login_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, ip TEXT, ok INTEGER, ts INTEGER);
CREATE INDEX idx_la ON login_attempts(username, ts);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT DEFAULT CURRENT_TIMESTAMP,
  user_id INTEGER, username TEXT,
  action TEXT NOT NULL, entity TEXT, entity_id TEXT,
  detail TEXT, ip TEXT
);
CREATE INDEX idx_audit_ts ON audit_log(ts);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);

-- ---------- inventory
CREATE TABLE batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id),
  batch_no TEXT NOT NULL,
  received_date TEXT,
  supplier TEXT,
  notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(item_id, batch_no)
);
CREATE TABLE stock (
  item_id INTEGER NOT NULL REFERENCES items(id),
  wh_id INTEGER NOT NULL REFERENCES warehouses(id),
  batch_id INTEGER NOT NULL DEFAULT 0,
  qty REAL NOT NULL DEFAULT 0 CHECK (qty >= -0.0005),   -- DB-level guard: stock can never go negative
  PRIMARY KEY (item_id, wh_id, batch_id)
);
CREATE INDEX idx_stock_wh ON stock(wh_id);

CREATE TABLE counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL);

CREATE TABLE documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_no TEXT UNIQUE NOT NULL,
  type TEXT NOT NULL,             -- receipt | issue | transfer | adjust | convert
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',   -- draft | submitted | approved | rejected | cancelled
  doc_date TEXT NOT NULL,
  wh_from INTEGER REFERENCES warehouses(id),
  wh_to INTEGER REFERENCES warehouses(id),
  party TEXT,                     -- supplier / receiver name
  ref_no TEXT,                    -- supplier invoice / external reference
  wo_id INTEGER,
  reversal_of INTEGER,
  reversed_by INTEGER,
  auto_set INTEGER DEFAULT 0,
  sensitive INTEGER DEFAULT 0,
  notes TEXT,
  reject_reason TEXT,
  created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  submitted_at TEXT,
  decided_by INTEGER, decided_at TEXT
);
CREATE INDEX idx_doc_status ON documents(status);
CREATE INDEX idx_doc_type ON documents(type, doc_date);
CREATE INDEX idx_doc_wo ON documents(wo_id);
CREATE TABLE doc_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL,
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty REAL NOT NULL CHECK (qty > 0),
  dir INTEGER NOT NULL DEFAULT 1,         -- +1 in / -1 out (used by adjust & convert; fixed by type otherwise)
  batch_no TEXT,
  batch_id INTEGER,
  notes TEXT
);
CREATE INDEX idx_dl_doc ON doc_lines(doc_id);
CREATE INDEX idx_dl_item ON doc_lines(item_id);

-- immutable ledger (one row per physical movement)
CREATE TABLE stock_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id INTEGER NOT NULL REFERENCES documents(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  wh_id INTEGER NOT NULL REFERENCES warehouses(id),
  batch_id INTEGER NOT NULL DEFAULT 0,
  qty REAL NOT NULL,                       -- signed
  move_date TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_sm_item ON stock_moves(item_id, wh_id);
CREATE INDEX idx_sm_doc ON stock_moves(doc_id);
CREATE INDEX idx_sm_date ON stock_moves(move_date);

-- ---------- production
CREATE TABLE work_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wo_no TEXT UNIQUE NOT NULL,
  model TEXT NOT NULL,
  color TEXT NOT NULL,
  qty_sets INTEGER NOT NULL CHECK (qty_sets > 0),
  line_name TEXT,
  status TEXT NOT NULL DEFAULT 'draft',    -- draft | released | in_progress | completed | cancelled
  planned_date TEXT,
  notes TEXT,
  created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  released_by INTEGER, released_at TEXT,
  closed_at TEXT
);
CREATE TABLE wo_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wo_id INTEGER NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  line_no INTEGER,
  item_id INTEGER NOT NULL REFERENCES items(id),
  wh_id INTEGER NOT NULL REFERENCES warehouses(id),
  qty_req REAL NOT NULL,
  qty_reserved REAL NOT NULL DEFAULT 0,    -- outstanding reservation (not yet issued)
  qty_issued REAL NOT NULL DEFAULT 0,
  src TEXT,                                -- issue | full
  UNIQUE(wo_id, item_id)
);
CREATE INDEX idx_wom_item ON wo_materials(item_id, wh_id);
CREATE TABLE wo_stage_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wo_id INTEGER NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  stage_code TEXT NOT NULL REFERENCES stages(code),
  qty_done REAL NOT NULL DEFAULT 0,
  qty_scrap REAL NOT NULL DEFAULT 0,
  notes TEXT,
  user_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_wsl ON wo_stage_log(wo_id, stage_code);

-- ---------- stock counts
CREATE TABLE counts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  count_no TEXT UNIQUE NOT NULL,
  wh_id INTEGER NOT NULL REFERENCES warehouses(id),
  status TEXT NOT NULL DEFAULT 'counting',  -- counting | submitted | approved | rejected | cancelled
  scope TEXT, notes TEXT,
  created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  submitted_at TEXT, decided_by INTEGER, decided_at TEXT, adj_doc_id INTEGER, reject_reason TEXT
);
CREATE TABLE count_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  count_id INTEGER NOT NULL REFERENCES counts(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  batch_id INTEGER NOT NULL DEFAULT 0,
  system_qty REAL NOT NULL DEFAULT 0,
  counted_qty REAL,
  notes TEXT,
  UNIQUE(count_id, item_id, batch_id)
);
