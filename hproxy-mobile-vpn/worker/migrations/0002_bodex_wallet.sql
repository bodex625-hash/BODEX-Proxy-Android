CREATE TABLE IF NOT EXISTS wallet_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents <> 0),
  kind TEXT NOT NULL CHECK (kind IN ('credit','debit','refund','adjustment')),
  source TEXT NOT NULL,
  reference TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, reference)
);
CREATE INDEX IF NOT EXISTS wallet_transactions_user_created_idx
  ON wallet_transactions(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_intents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('topup','purchase')),
  provider TEXT NOT NULL CHECK (provider IN ('sham_cash','nowpayments')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  product_id TEXT,
  quantity INTEGER,
  customer_reference TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  admin_note TEXT,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER
);
CREATE INDEX IF NOT EXISTS payment_intents_status_created_idx
  ON payment_intents(status, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_intents_user_created_idx
  ON payment_intents(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS store_orders (
  request_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  cost_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reserved','processing','completed','failed','supplier_unknown')),
  supplier_order_json TEXT,
  plan_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS store_orders_user_created_idx
  ON store_orders(user_id, created_at DESC);
